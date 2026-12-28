const fs = require('fs');
const sql = require('mssql/msnodesqlv8');
const config = require('../config');

let poolPromise = null;

function buildConnectionString(databaseName) {
  const { server, odbcDriver, trustedConnection, user, password, trustServerCertificate } = config.db;
  const parts = [
    `Driver={${odbcDriver}}`,
    `Server=${server}`,
    `Database=${databaseName}`,
  ];
  if (trustedConnection && !user) {
    parts.push('Trusted_Connection=Yes');
  } else {
    parts.push(`Uid=${user}`, `Pwd=${password}`);
  }
  if (trustServerCertificate) {
    parts.push('TrustServerCertificate=Yes');
  }
  return parts.join(';') + ';';
}

function buildConfig(databaseName) {
  return {
    connectionString: buildConnectionString(databaseName),
    driver: 'msnodesqlv8',
    pool: {
      max: 20,
      min: 0,
      idleTimeoutMillis: 30000,
    },
    options: {
      enableArithAbort: true,
    },
  };
}

async function ensureDatabaseExists() {
  const masterPool = await new sql.ConnectionPool(buildConfig('master')).connect();
  try {
    const dbName = config.db.database.replace(/[^a-zA-Z0-9_]/g, '');
    const check = await masterPool.request()
      .input('name', sql.NVarChar(128), dbName)
      .query('SELECT DB_ID(@name) AS id');
    if (!check.recordset[0]?.id) {
      await masterPool.request().query(`CREATE DATABASE [${dbName}]`);
    }
  } finally {
    await masterPool.close();
  }
}

async function getPool() {
  if (!poolPromise) {
    poolPromise = (async () => {
      await ensureDatabaseExists();
      const pool = new sql.ConnectionPool(buildConfig(config.db.database));
      pool.on('error', (err) => {
        console.error('[SQL POOL ERROR]', err);
        poolPromise = null;
      });
      await pool.connect();
      return pool;
    })().catch((err) => {
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

async function closePool() {
  if (poolPromise) {
    const pool = await poolPromise.catch(() => null);
    poolPromise = null;
    if (pool) await pool.close();
  }
}

async function runSqlBatches(pool, filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const batches = raw
    .split(/^\s*GO\s*$/gim)
    .map((b) => b.trim())
    .filter(Boolean);

  for (const batch of batches) {
    // Skip CREATE DATABASE / USE batches when already connected to target DB
    if (/^IF\s+DB_ID\(/i.test(batch) || /^USE\s+\[/i.test(batch)) continue;
    await pool.request().batch(batch);
  }
}

module.exports = {
  sql,
  getPool,
  closePool,
  ensureDatabaseExists,
  runSqlBatches,
  buildConnectionString,
};
