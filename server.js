const config = require('./src/config');
const { createApp } = require('./src/app');
const { initSchema } = require('./src/db/init');
const { seedDatabase } = require('./src/db/seed');
const { closePool } = require('./src/db/connection');

async function start() {
  await initSchema({ reset: false });
  await seedDatabase();

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log('==============================================================');
    console.log('  مركز حائل لمحاكاة الصيد والرماية — نظام الحجز والإدارة');
    console.log(`  Customer Portal : http://localhost:${config.port}/`);
    console.log(`  Login Portal    : http://localhost:${config.port}/login.html`);
    console.log(`  Admin/Ops Panel : http://localhost:${config.port}/admin.html`);
    console.log(`  Database        : SQL Server (${config.db.server} / ${config.db.database})`);
    console.log(`  Timezone        : ${config.timezone}`);
    console.log('==============================================================');
  });

  const shutdown = async () => {
    console.log('\n[SERVER] Shutting down gracefully...');
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch(async (err) => {
  console.error('[FATAL STARTUP ERROR]', err);
  await closePool();
  process.exit(1);
});
