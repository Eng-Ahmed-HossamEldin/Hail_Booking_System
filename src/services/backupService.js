const fs = require('fs');
const path = require('path');
const config = require('../config');
const { sql, getPool } = require('../db/connection');
const { nowSqlInRiyadh, formatSqlDate, formatSqlTime, formatSqlDateTime } = require('./timeService');
const { logAudit } = require('./auditService');
const { ValidationError, NotFoundError } = require('../utils/http');

const EXPORT_TABLES = [
  'users',
  'system_settings',
  'halls',
  'working_hours',
  'calendar_closures',
  'customers',
  'bookings',
  'impact_alerts',
  'audit_logs',
];

function ensureBackupDir() {
  if (!fs.existsSync(config.backupDir)) {
    fs.mkdirSync(config.backupDir, { recursive: true });
  }
}

function safeFileStamp() {
  return nowSqlInRiyadh().replace(/[-:\s]/g, '');
}

// Create BOTH a portable JSON snapshot (always succeeds regardless of SQL service OS permissions)
// AND attempt a native SQL Server BACKUP DATABASE (.bak) file!
async function createBackup(actor = null, mode = 'json_snapshot') {
  ensureBackupDir();
  const pool = await getPool();
  const stamp = safeFileStamp();

  if (mode === 'sql_bak') {
    const fileName = `${config.db.database}_${stamp}.bak`;
    const filePath = path.join(config.backupDir, fileName);
    const dbName = config.db.database.replace(/[^a-zA-Z0-9_]/g, '');
    const safePath = filePath.replace(/'/g, "''");

    try {
      await pool.request().query(`BACKUP DATABASE [${dbName}] TO DISK = N'${safePath}' WITH INIT, FORMAT, NAME = N'HailBooking Full Backup'`);
      const stats = fs.existsSync(filePath) ? fs.statSync(filePath) : { size: 0 };
      const rec = (await pool.request()
        .input('backup_type', sql.VarChar(25), 'sql_bak')
        .input('file_name', sql.NVarChar(260), fileName)
        .input('file_path', sql.NVarChar(500), filePath)
        .input('size_bytes', sql.BigInt, stats.size)
        .input('status', sql.VarChar(20), 'success')
        .input('notes', sql.NVarChar(400), 'نسخة SQL Server كاملة (.bak)')
        .input('created_by', sql.Int, actor?.id ?? null)
        .query(`
          INSERT INTO dbo.backup_records (backup_type, file_name, file_path, size_bytes, status, notes, created_by)
          OUTPUT INSERTED.*
          VALUES (@backup_type, @file_name, @file_path, @size_bytes, @status, @notes, @created_by)
        `)).recordset[0];

      await logAudit({
        actor,
        action: 'BACKUP_SQL_CREATED',
        entityType: 'backup',
        entityId: rec.id,
        summaryAr: `إنشاء نسخة احتياطية SQL Server (.bak): ${fileName}`,
      });
      return rec;
    } catch (err) {
      // Fallback automatically to JSON snapshot with clear note if SQL Server service lacks write access to folder
      const fallback = await createBackup(actor, 'json_snapshot');
      return {
        ...fallback,
        warning: `تعذر حفظ ملف .bak مباشرة في مسار الخدمة (${err.message}). تم إنشاء نسخة JSON كاملة بنجاح بدلاً منه.`,
      };
    }
  }

  // Portable JSON snapshot
  const snapshot = {
    meta: {
      database: config.db.database,
      created_at: nowSqlInRiyadh(),
      timezone: config.timezone,
      version: '1.0',
    },
    tables: {},
  };

  for (const tbl of EXPORT_TABLES) {
    const rows = (await pool.request().query(`SELECT * FROM dbo.${tbl}`)).recordset;
    snapshot.tables[tbl] = rows.map((row) => normalizeRowForJson(row));
  }

  const fileName = `${config.db.database}_snapshot_${stamp}.json`;
  const filePath = path.join(config.backupDir, fileName);
  const content = JSON.stringify(snapshot, null, 2);
  fs.writeFileSync(filePath, content, 'utf8');
  const sizeBytes = Buffer.byteLength(content, 'utf8');

  const rec = (await pool.request()
    .input('backup_type', sql.VarChar(25), 'json_snapshot')
    .input('file_name', sql.NVarChar(260), fileName)
    .input('file_path', sql.NVarChar(500), filePath)
    .input('size_bytes', sql.BigInt, sizeBytes)
    .input('status', sql.VarChar(20), 'success')
    .input('notes', sql.NVarChar(400), 'نسخة احتياطية كاملة قابلة للاستعادة الفورية (JSON)')
    .input('created_by', sql.Int, actor?.id ?? null)
    .query(`
      INSERT INTO dbo.backup_records (backup_type, file_name, file_path, size_bytes, status, notes, created_by)
      OUTPUT INSERTED.*
      VALUES (@backup_type, @file_name, @file_path, @size_bytes, @status, @notes, @created_by)
    `)).recordset[0];

  await logAudit({
    actor,
    action: 'BACKUP_JSON_CREATED',
    entityType: 'backup',
    entityId: rec.id,
    summaryAr: `إنشاء نسخة احتياطية كاملة: ${fileName} (${Math.round(sizeBytes / 1024)} KB)`,
  });

  return rec;
}

function normalizeRowForJson(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      if (k.endsWith('_date')) out[k] = formatSqlDate(v);
      else if (k.endsWith('_time')) out[k] = `${formatSqlTime(v)}:00`;
      else out[k] = formatSqlDateTime(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function listBackups() {
  ensureBackupDir();
  const pool = await getPool();
  const rows = (await pool.request().query(`
    SELECT br.*, u.full_name AS created_by_name
    FROM dbo.backup_records br
    LEFT JOIN dbo.users u ON u.id = br.created_by
    ORDER BY br.created_at DESC, br.id DESC
  `)).recordset;

  return rows.map((r) => ({
    ...r,
    created_at: formatSqlDateTime(r.created_at),
    file_exists: fs.existsSync(r.file_path),
  }));
}

async function restoreFromJsonSnapshot(fileName, actor = null) {
  ensureBackupDir();
  const baseName = path.basename(String(fileName || ''));
  if (!baseName.endsWith('.json')) {
    throw new ValidationError('يمكن الاستعادة من ملفات النسخة الاحتياطية JSON فقط من داخل الواجهة. لملفات .bak يرجى استخدام SQL Server Management Studio.');
  }
  const fullPath = path.join(config.backupDir, baseName);
  if (!fs.existsSync(fullPath)) {
    throw new NotFoundError('ملف النسخة الاحتياطية غير موجود.');
  }

  const snapshot = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  if (!snapshot || !snapshot.tables || !Array.isArray(snapshot.tables.users)) {
    throw new ValidationError('بنية ملف النسخة الاحتياطية غير صالحة.');
  }

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    // Detach backup_records FK referencing dbo.users before deleting users
    await new sql.Request(tx).query('UPDATE dbo.backup_records SET created_by = NULL WHERE created_by IS NOT NULL');

    // Delete in reverse FK order
    const deleteOrder = [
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
    for (const tbl of deleteOrder) {
      await new sql.Request(tx).query(`DELETE FROM dbo.${tbl}`);
    }

    // Insert in forward FK order with IDENTITY_INSERT ON for identity tables
    const identityTables = new Set(['users', 'halls', 'working_hours', 'calendar_closures', 'customers', 'bookings', 'impact_alerts', 'audit_logs']);
    for (const tbl of EXPORT_TABLES) {
      const rows = snapshot.tables[tbl] || [];
      if (!rows.length) continue;

      if (identityTables.has(tbl)) {
        await new sql.Request(tx).batch(`SET IDENTITY_INSERT dbo.${tbl} ON`);
      }

      for (const row of rows) {
        const cols = Object.keys(row);
        const req = new sql.Request(tx);
        const placeholders = cols.map((col, idx) => {
          const val = row[col];
          const pName = `v_${idx}`;
          if (val === null || val === undefined) {
            req.input(pName, sql.NVarChar(sql.MAX), null);
          } else if (typeof val === 'boolean') {
            req.input(pName, sql.Bit, val ? 1 : 0);
          } else if (typeof val === 'number') {
            if (Number.isInteger(val)) req.input(pName, sql.Int, val);
            else req.input(pName, sql.Decimal(10, 2), val);
          } else {
            req.input(pName, sql.NVarChar(sql.MAX), String(val));
          }
          return `@${pName}`;
        });
        const colSql = cols.map((c) => `[${c}]`).join(', ');
        await req.query(`INSERT INTO dbo.${tbl} (${colSql}) VALUES (${placeholders.join(', ')})`);
      }

      if (identityTables.has(tbl)) {
        await new sql.Request(tx).batch(`SET IDENTITY_INSERT dbo.${tbl} OFF`);
      }
    }

    await logAudit({
      actor,
      action: 'BACKUP_RESTORED',
      entityType: 'backup',
      entityId: baseName,
      summaryAr: `استعادة قاعدة البيانات من النسخة الاحتياطية: ${baseName}`,
      transaction: tx,
    });

    await tx.commit();
    return { restored_from: baseName, restored_at: nowSqlInRiyadh() };
  } catch (err) {
    try { await tx.rollback(); } catch { /* ignore */ }
    throw err;
  }
}

module.exports = {
  createBackup,
  listBackups,
  restoreFromJsonSnapshot,
};
