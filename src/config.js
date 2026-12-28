require('dotenv').config();
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

const config = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  sessionSecret: process.env.SESSION_SECRET || 'hail-sim-dev-secret-change-me-2026',
  timezone: process.env.TIMEZONE || 'Asia/Riyadh',
  db: {
    server: process.env.DB_SERVER || 'localhost\\SQLEXPRESS',
    database: process.env.DB_NAME || 'HailBookingDb',
    odbcDriver: process.env.DB_ODBC_DRIVER || 'ODBC Driver 17 for SQL Server',
    trustedConnection: String(process.env.DB_TRUSTED_CONNECTION || 'true').toLowerCase() === 'true',
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD || '',
    trustServerCertificate: String(process.env.DB_TRUST_SERVER_CERT || 'true').toLowerCase() === 'true',
  },
  backupDir: path.isAbsolute(process.env.BACKUP_DIR || 'backups')
    ? process.env.BACKUP_DIR
    : path.join(ROOT_DIR, process.env.BACKUP_DIR || 'backups'),
  rootDir: ROOT_DIR,
};

module.exports = config;
