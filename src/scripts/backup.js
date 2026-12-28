const { createBackup } = require('../services/backupService');
const { closePool } = require('../db/connection');

const mode = process.argv.includes('--sql') ? 'sql_bak' : 'json_snapshot';

createBackup(null, mode)
  .then(async (rec) => {
    console.log('[BACKUP OK]', rec);
    await closePool();
  })
  .catch(async (err) => {
    console.error('[BACKUP FAILED]', err);
    await closePool();
    process.exit(1);
  });
