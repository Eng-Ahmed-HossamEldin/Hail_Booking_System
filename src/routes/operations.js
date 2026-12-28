const express = require('express');
const { sql, getPool } = require('../db/connection');
const { asyncHandler, ValidationError, NotFoundError } = require('../utils/http');
const { requireRole } = require('../middleware/auth');
const { getDailyHallSlots } = require('../services/calendarService');
const { getLiveHallsWaitStatus } = require('../services/waitService');
const { createBooking, listBookings, updateBookingStatus, modifyBooking } = require('../services/bookingService');
const { listCustomers, getCustomerProfile, updateCustomer, getSystemSettings } = require('../services/customerService');
const { flagBookingsForHallStatus } = require('../services/alertService');
const { logAudit } = require('../services/auditService');
const { todayInRiyadh, nowSqlInRiyadh, formatSqlDate, formatSqlTime, formatSqlDateTime } = require('../services/timeService');

const router = express.Router();

// Accessible to BOTH Reception and Admin
router.use(requireRole('admin', 'reception'));

router.get('/dashboard-summary', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const today = todayInRiyadh();
  const stats = (await pool.request()
    .input('today', sql.VarChar(10), today)
    .query(`
      SELECT
        COUNT(*) AS total_today,
        SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed_today,
        SUM(CASE WHEN status = 'arrived' THEN 1 ELSE 0 END) AS arrived_today,
        SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_today,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_today,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_today,
        SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_show_today
      FROM dbo.bookings
      WHERE booking_date = CAST(@today AS DATE)
    `)).recordset[0];

  const openAlerts = (await pool.request()
    .query('SELECT COUNT(*) AS cnt FROM dbo.impact_alerts WHERE is_resolved = 0')).recordset[0].cnt;

  const live = await getLiveHallsWaitStatus();
  const settings = await getSystemSettings();

  res.json({
    today,
    stats,
    open_alerts: openAlerts,
    live,
    settings,
  });
}));

router.get('/schedule', asyncHandler(async (req, res) => {
  const date = req.query.date || todayInRiyadh();
  const data = await getDailyHallSlots(date, { includeAllSlots: true });
  const live = await getLiveHallsWaitStatus();
  res.json({ ...data, live });
}));

router.get('/bookings', asyncHandler(async (req, res) => {
  const rows = await listBookings({
    date: req.query.date || '',
    hallId: req.query.hall_id || '',
    status: req.query.status || '',
    search: req.query.search || '',
  });
  res.json({ bookings: rows });
}));

// Walk-in booking uses exact same availability & concurrency rules as online!
router.post('/bookings/walk-in', asyncHandler(async (req, res) => {
  const booking = await createBooking(req.body, { source: 'walk_in', actor: req.user });
  res.status(201).json({ booking });
}));

router.patch('/bookings/:id/status', asyncHandler(async (req, res) => {
  const { status, notes } = req.body || {};
  const booking = await updateBookingStatus(req.params.id, status, req.user, notes);
  res.json({ booking });
}));

router.put('/bookings/:id', asyncHandler(async (req, res) => {
  const booking = await modifyBooking(req.params.id, req.body || {}, req.user);
  res.json({ booking });
}));

// Update manual hall live status (available / busy / prep / out_of_service)
router.patch('/halls/:id/live-status', asyncHandler(async (req, res) => {
  const allowed = new Set(['available', 'busy', 'prep', 'out_of_service']);
  const status = String(req.body?.live_status || '');
  if (!allowed.has(status)) {
    throw new ValidationError('حالة القاعة غير صالحة.');
  }

  const pool = await getPool();
  const hall = (await pool.request()
    .input('id', sql.Int, Number(req.params.id))
    .query('SELECT * FROM dbo.halls WHERE id = @id')).recordset[0];
  if (!hall) throw new NotFoundError('القاعة غير موجودة.');

  const nowStr = nowSqlInRiyadh();
  await pool.request()
    .input('id', sql.Int, hall.id)
    .input('status', sql.VarChar(25), status)
    .input('uid', sql.Int, req.user.id)
    .input('now_dt', sql.VarChar(19), nowStr)
    .query(`
      UPDATE dbo.halls
      SET live_status = @status,
          live_status_updated_at = CAST(@now_dt AS DATETIME2(0)),
          live_status_updated_by = @uid
      WHERE id = @id
    `);

  let alertsCreated = 0;
  if (status === 'out_of_service') {
    alertsCreated = await flagBookingsForHallStatus({
      hallId: hall.id,
      hallName: hall.name_ar,
      reasonLabel: 'تم تحويل القاعة إلى خارج الخدمة',
    });
  }

  await logAudit({
    actor: req.user,
    action: 'HALL_STATUS_UPDATED',
    entityType: 'hall',
    entityId: hall.code,
    summaryAr: `تحديث حالة ${hall.name_ar} يدويًا من (${hall.live_status}) إلى (${status}).`,
    details: { alerts_created: alertsCreated },
  });

  const live = await getLiveHallsWaitStatus();
  res.json({ ok: true, alerts_created: alertsCreated, live });
}));

// Impact Alerts
router.get('/alerts', asyncHandler(async (req, res) => {
  const onlyOpen = req.query.include_resolved !== 'true';
  const pool = await getPool();
  const rows = (await pool.request().query(`
    SELECT
      ia.*,
      b.booking_code, b.booking_date, b.start_time, b.end_time, b.status AS booking_status,
      h.name_ar AS hall_name,
      c.full_name AS customer_name, c.phone_normalized AS customer_phone,
      u.full_name AS resolved_by_name
    FROM dbo.impact_alerts ia
    JOIN dbo.bookings b ON b.id = ia.booking_id
    JOIN dbo.halls h ON h.id = b.hall_id
    JOIN dbo.customers c ON c.id = b.customer_id
    LEFT JOIN dbo.users u ON u.id = ia.resolved_by
    ${onlyOpen ? 'WHERE ia.is_resolved = 0' : ''}
    ORDER BY ia.is_resolved ASC, ia.created_at DESC
  `)).recordset;

  res.json({
    alerts: rows.map((r) => ({
      ...r,
      is_resolved: Boolean(r.is_resolved),
      booking_date: formatSqlDate(r.booking_date),
      start_time: formatSqlTime(r.start_time),
      end_time: formatSqlTime(r.end_time),
      created_at: formatSqlDateTime(r.created_at),
      resolved_at: formatSqlDateTime(r.resolved_at),
    })),
  });
}));

router.post('/alerts/:id/resolve', asyncHandler(async (req, res) => {
  const note = String(req.body?.resolution_note || '').trim().slice(0, 300) || 'تم التواصل مع العميل ومعالجة التنبيه.';
  const pool = await getPool();
  const existing = (await pool.request()
    .input('id', sql.Int, Number(req.params.id))
    .query('SELECT id, booking_id FROM dbo.impact_alerts WHERE id = @id')).recordset[0];
  if (!existing) throw new NotFoundError('التنبيه غير موجود.');

  const nowStr = nowSqlInRiyadh();
  await pool.request()
    .input('id', sql.Int, existing.id)
    .input('uid', sql.Int, req.user.id)
    .input('note', sql.NVarChar(300), note)
    .input('now_dt', sql.VarChar(19), nowStr)
    .query(`
      UPDATE dbo.impact_alerts
      SET is_resolved = 1,
          resolved_by = @uid,
          resolved_at = CAST(@now_dt AS DATETIME2(0)),
          resolution_note = @note
      WHERE id = @id
    `);

  await logAudit({
    actor: req.user,
    action: 'ALERT_RESOLVED',
    entityType: 'alert',
    entityId: existing.id,
    summaryAr: `إغلاق تنبيه التأثر رقم #${existing.id}: ${note}`,
  });

  res.json({ ok: true });
}));

// Customer Profiles (Search, Filter, History, Authorized Correction)
router.get('/customers', asyncHandler(async (req, res) => {
  const customers = await listCustomers({
    search: req.query.search || '',
    experience: req.query.experience || '',
    consent: req.query.consent || '',
    lastVisitFrom: req.query.last_visit_from || '',
    lastVisitTo: req.query.last_visit_to || '',
  });
  res.json({ customers });
}));

router.get('/customers/:id', asyncHandler(async (req, res) => {
  const profile = await getCustomerProfile(req.params.id);
  res.json(profile);
}));

router.put('/customers/:id', asyncHandler(async (req, res) => {
  const result = await updateCustomer(req.params.id, req.body || {});
  await logAudit({
    actor: req.user,
    action: 'CUSTOMER_UPDATED',
    entityType: 'customer',
    entityId: result.after.id,
    summaryAr: `تصحيح بيانات العميل: ${result.after.full_name} (${result.after.phone_normalized}).`,
    details: {
      before_name: result.before.full_name,
      after_name: result.after.full_name,
      before_phone: result.before.phone_normalized,
      after_phone: result.after.phone_normalized,
    },
  });
  res.json({ customer: { ...result.after, marketing_consent: Boolean(result.after.marketing_consent) } });
}));

module.exports = router;
