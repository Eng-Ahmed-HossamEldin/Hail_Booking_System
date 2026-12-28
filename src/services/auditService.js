const { sql, getPool } = require('../db/connection');
const { nowSqlInRiyadh } = require('./timeService');

async function logAudit({
  actor = null,
  action,
  entityType,
  entityId = null,
  summaryAr,
  details = null,
  transaction = null,
}) {
  const poolOrTx = transaction || (await getPool());
  const request = transaction ? new sql.Request(transaction) : poolOrTx.request();

  const actorUserId = actor?.id ?? null;
  const actorName = actor?.full_name || actor?.fullName || (actor?.role === 'customer' ? 'عميل أونلاين' : 'النظام');
  const actorRole = actor?.role || 'system';
  const detailsJson = details ? JSON.stringify(details) : null;

  await request
    .input('actor_user_id', sql.Int, actorUserId)
    .input('actor_name', sql.NVarChar(120), actorName)
    .input('actor_role', sql.VarChar(30), actorRole)
    .input('action', sql.VarChar(60), action)
    .input('entity_type', sql.VarChar(40), entityType)
    .input('entity_id', sql.VarChar(60), entityId == null ? null : String(entityId))
    .input('summary_ar', sql.NVarChar(400), summaryAr)
    .input('details_json', sql.NVarChar(sql.MAX), detailsJson)
    .input('created_at', sql.VarChar(19), nowSqlInRiyadh())
    .query(`
      INSERT INTO dbo.audit_logs (
        actor_user_id, actor_name, actor_role, action,
        entity_type, entity_id, summary_ar, details_json, created_at
      )
      VALUES (
        @actor_user_id, @actor_name, @actor_role, @action,
        @entity_type, @entity_id, @summary_ar, @details_json, CAST(@created_at AS DATETIME2(0))
      )
    `);
}

module.exports = { logAudit };
