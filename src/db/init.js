const path = require('path');
const { getPool, closePool, runSqlBatches } = require('./connection');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

async function dropAllTables(pool) {
  const tables = [
    'backup_records',
    'audit_logs',
    'impact_alerts',
    'bookings',
    'customers',
    'calendar_closures',
    'working_hours',
    'halls',
    'system_settings',
    'users',
  ];
  for (const tbl of tables) {
    await pool.request().batch(`IF OBJECT_ID(N'dbo.${tbl}', N'U') IS NOT NULL DROP TABLE dbo.${tbl};`);
  }
}

async function initSchema({ reset = false } = {}) {
  const pool = await getPool();
  if (reset) {
    console.log('[DB] Dropping existing tables for clean reset...');
    await dropAllTables(pool);
  }
  await runSqlBatches(pool, SCHEMA_PATH);
  console.log('[DB] Schema verified / initialized successfully.');
}

if (require.main === module) {
  const reset = process.argv.includes('--reset');
  initSchema({ reset })
    .then(async () => {
      if (reset) {
        const { seedDatabase } = require('./seed');
        await seedDatabase();
      }
      await closePool();
    })
    .catch(async (err) => {
      console.error('[DB INIT FAILED]', err);
      await closePool();
      process.exit(1);
    });
}

module.exports = { initSchema };
