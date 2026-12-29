const express = require('express');
const bcrypt = require('bcryptjs');
const { sql, getPool } = require('../db/connection');
const { asyncHandler, ValidationError, NotFoundError, ConflictError } = require('../utils/http');
const { requireRole } = require('../middleware/auth');
const { getSystemSettings, exportMarketingCsv } = require('../services/customerService');
const {
  flagBookingsForClosure,
  flagBookingsOutsideWorkingHours,
  flagBookingsForHallStatus,
  flagBookingsForDurationChange,
} = require('../services/alertService');
const { createBackup, listBackups, restoreFromJsonSnapshot } = require('../services/backupService');
const { logAudit } = require('../services/auditService');
const { nowSqlInRiyadh, formatSqlTime, formatSqlDateTime } = require('../services/timeService');
const { validateTimeStr, cleanStr } = require('../utils/validators');

const router = express.Router();

// ADMIN ONLY — strictly separated from Reception!
router.use(requireRole('admin'));

// ── System Settings (Duration, Prep, Show Prices, Required Customer Fields) ──
router.get('/settings', asyncHandler(async (req, res) => {
  res.json({ settings: await getSystemSettings() });
}));

router.put('/settings', asyncHandler(async (req, res) => {
  const current = await getSystemSettings();
  const body = req.body || {};

  const centerName = cleanStr(body.center_name ?? current.center_name) || current.center_name;
  const sessionMin = Number(body.session_duration_minutes ?? current.session_duration_minutes);
  const prepMin = Number(body.prep_duration_minutes ?? current.prep_duration_minutes);

  if (!Number.isInteger(sessionMin) || sessionMin < 15 || sessionMin > 240) {
    throw new ValidationError('مدة التجربة يجب أن تكون بين 15 و 240 دقيقة.');
  }
  if (!Number.isInteger(prepMin) || prepMin < 0 || prepMin > 120) {
    throw new ValidationError('مدة التجهيز يجب أن تكون بين 0 و 120 دقيقة.');
  }

  const showPrices = body.show_prices !== undefined ? Boolean(body.show_prices) : current.show_prices;
  const reqEmail = body.require_email !== undefined ? Boolean(body.require_email) : current.require_email;
  const reqAge = body.require_age !== undefined ? Boolean(body.require_age) : current.require_age;
  const reqId = body.require_id_document !== undefined ? Boolean(body.require_id_document) : current.require_id_document;

  const pool = await getPool();
  await pool.request()
    .input('center_name', sql.NVarChar(150), centerName)
    .input('sess', sql.Int, sessionMin)
    .input('prep', sql.Int, prepMin)
    .input('show_prices', sql.Bit, showPrices ? 1 : 0)
    .input('req_email', sql.Bit, reqEmail ? 1 : 0)
    .input('req_age', sql.Bit, reqAge ? 1 : 0)
    .input('req_id', sql.Bit, reqId ? 1 : 0)
    .input('uid', sql.Int, req.user.id)
    .input('now_dt', sql.VarChar(19), nowSqlInRiyadh())
    .query(`
      UPDATE dbo.system_settings
      SET center_name = @center_name,
          session_duration_minutes = @sess,
          prep_duration_minutes = @prep,
          show_prices = @show_prices,
          require_email = @req_email,
          require_age = @req_age,
          require_id_document = @req_id,
          updated_by = @uid,
          updated_at = CAST(@now_dt AS DATETIME2(0))
      WHERE id = 1
    `);

  let alertsCreated = 0;
  if (sessionMin !== Number(current.session_duration_minutes) || prepMin !== Number(current.prep_duration_minutes)) {
    alertsCreated = await flagBookingsForDurationChange(sessionMin, prepMin);
  }

  await logAudit({
    actor: req.user,
    action: 'SETTINGS_UPDATED',
    entityType: 'settings',
    entityId: '1',
    summaryAr: `تحديث إعدادات النظام (المدة: ${sessionMin}د + تجهيز ${prepMin}د، إظهار الأسعار: ${showPrices ? 'نعم' : 'لا'}).`,
    details: { sessionMin, prepMin, showPrices, reqEmail, reqAge, reqId, alerts_created: alertsCreated },
  });

  res.json({ settings: await getSystemSettings(), alerts_created: alertsCreated });
}));

// ── Halls & Pricing Management ──
router.get('/halls', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const rows = (await pool.request().query('SELECT * FROM dbo.halls ORDER BY sort_order, id')).recordset;
  res.json({
    halls: rows.map((h) => ({
      ...h,
      price_1_player: Number(h.price_1_player),
      price_2_players: Number(h.price_2_players),
      is_active: Boolean(h.is_active),
      live_status_updated_at: formatSqlDateTime(h.live_status_updated_at),
    })),
  });
}));

router.put('/halls/:id', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const hall = (await pool.request()
    .input('id', sql.Int, Number(req.params.id))
    .query('SELECT * FROM dbo.halls WHERE id = @id')).recordset[0];
  if (!hall) throw new NotFoundError('القاعة غير موجودة.');

  const nameAr = cleanStr(req.body.name_ar ?? hall.name_ar);
  const descAr = cleanStr(req.body.description_ar ?? hall.description_ar);
  const p1 = Number(req.body.price_1_player ?? hall.price_1_player);
  const p2 = Number(req.body.price_2_players ?? hall.price_2_players);
  const isActive = req.body.is_active !== undefined ? Boolean(req.body.is_active) : Boolean(hall.is_active);

  if (!nameAr) throw new ValidationError('اسم القاعة مطلوب.');
  if (Number.isNaN(p1) || p1 < 0 || Number.isNaN(p2) || p2 < 0) {
    throw new ValidationError('الأسعار يجب أن تكون أرقامًا موجبة.');
  }

  const updated = (await pool.request()
    .input('id', sql.Int, hall.id)
    .input('name_ar', sql.NVarChar(120), nameAr)
    .input('desc_ar', sql.NVarChar(400), descAr || null)
    .input('p1', sql.Decimal(10, 2), p1)
    .input('p2', sql.Decimal(10, 2), p2)
    .input('active', sql.Bit, isActive ? 1 : 0)
    .query(`
      UPDATE dbo.halls
      SET name_ar = @name_ar,
          description_ar = @desc_ar,
          price_1_player = @p1,
          price_2_players = @p2,
          is_active = @active
      OUTPUT INSERTED.*
      WHERE id = @id
    `)).recordset[0];

  let alertsCreated = 0;
  if (!isActive && Boolean(hall.is_active)) {
    alertsCreated = await flagBookingsForHallStatus({
      hallId: hall.id,
      hallName: nameAr,
      reasonLabel: 'تم إيقاف القاعة مؤقتًا',
    });
  }

  await logAudit({
    actor: req.user,
    action: 'HALL_UPDATED',
    entityType: 'hall',
    entityId: hall.code,
    summaryAr: `تعديل بيانات/أسعار ${nameAr} (لاعب: ${p1} ر.س، لاعبان: ${p2} ر.س).`,
    details: { before: { p1: hall.price_1_player, p2: hall.price_2_players, is_active: hall.is_active }, after: { p1, p2, is_active: isActive } },
  });

  res.json({
    hall: { ...updated, price_1_player: Number(updated.price_1_player), price_2_players: Number(updated.price_2_players), is_active: Boolean(updated.is_active) },
    alerts_created: alertsCreated,
  });
}));

// ── Working Hours (Multiple Shifts per Day) ──
router.get('/working-hours', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const rows = (await pool.request().query('SELECT * FROM dbo.working_hours ORDER BY day_of_week, start_time')).recordset;
  res.json({
    working_hours: rows.map((r) => ({
      ...r,
      start_time: formatSqlTime(r.start_time),
      end_time: formatSqlTime(r.end_time),
      is_active: Boolean(r.is_active),
    })),
  });
}));

router.post('/working-hours', asyncHandler(async (req, res) => {
  const dow = Number(req.body.day_of_week);
  if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
    throw new ValidationError('يوم الأسبوع يجب أن يكون بين 0 (الأحد) و 6 (السبت).');
  }
  const shiftName = cleanStr(req.body.shift_name_ar) || 'فترة تشغيل';
  const startTime = validateTimeStr(req.body.start_time, 'وقت البداية');
  const endTime = validateTimeStr(req.body.end_time, 'وقت النهاية');
  if (endTime <= startTime) {
    throw new ValidationError('وقت النهاية يجب أن يكون بعد وقت البداية.');
  }

  const pool = await getPool();
  const inserted = (await pool.request()
    .input('dow', sql.TinyInt, dow)
    .input('name', sql.NVarChar(80), shiftName)
    .input('start', sql.VarChar(8), `${startTime}:00`)
    .input('end', sql.VarChar(8), `${endTime}:00`)
    .query(`
      INSERT INTO dbo.working_hours (day_of_week, shift_name_ar, start_time, end_time, is_active)
      OUTPUT INSERTED.*
      VALUES (@dow, @name, CAST(@start AS TIME(0)), CAST(@end AS TIME(0)), 1)
    `)).recordset[0];

  await logAudit({
    actor: req.user,
    action: 'SHIFT_CREATED',
    entityType: 'working_hours',
    entityId: inserted.id,
    summaryAr: `إضافة فترة عمل (${shiftName}) من ${startTime} إلى ${endTime}.`,
  });

  res.status(201).json({
    shift: { ...inserted, start_time: formatSqlTime(inserted.start_time), end_time: formatSqlTime(inserted.end_time), is_active: true },
  });
}));

router.put('/working-hours/:id', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const existing = (await pool.request()
    .input('id', sql.Int, Number(req.params.id))
    .query('SELECT * FROM dbo.working_hours WHERE id = @id')).recordset[0];
  if (!existing) throw new NotFoundError('فترة العمل غير موجودة.');

  const shiftName = cleanStr(req.body.shift_name_ar ?? existing.shift_name_ar);
  const startTime = validateTimeStr(req.body.start_time ?? formatSqlTime(existing.start_time));
  const endTime = validateTimeStr(req.body.end_time ?? formatSqlTime(existing.end_time));
  const isActive = req.body.is_active !== undefined ? Boolean(req.body.is_active) : Boolean(existing.is_active);

  if (endTime <= startTime) throw new ValidationError('وقت النهاية يجب أن يكون بعد وقت البداية.');

  await pool.request()
    .input('id', sql.Int, existing.id)
    .input('name', sql.NVarChar(80), shiftName)
    .input('start', sql.VarChar(8), `${startTime}:00`)
    .input('end', sql.VarChar(8), `${endTime}:00`)
    .input('active', sql.Bit, isActive ? 1 : 0)
    .query(`
      UPDATE dbo.working_hours
      SET shift_name_ar = @name,
          start_time = CAST(@start AS TIME(0)),
          end_time = CAST(@end AS TIME(0)),
          is_active = @active
      WHERE id = @id
    `);

  const alertsCreated = await flagBookingsOutsideWorkingHours('تعديل فترة عمل');

  await logAudit({
    actor: req.user,
    action: 'SHIFT_UPDATED',
    entityType: 'working_hours',
    entityId: existing.id,
    summaryAr: `تعديل فترة عمل #${existing.id} (${shiftName}: ${startTime} - ${endTime}، مفعّلة: ${isActive ? 'نعم' : 'لا'}).`,
    details: { alerts_created: alertsCreated },
  });

  res.json({ ok: true, alerts_created: alertsCreated });
}));

router.delete('/working-hours/:id', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const r = await pool.request()
    .input('id', sql.Int, Number(req.params.id))
    .query('DELETE FROM dbo.working_hours WHERE id = @id');
  if (r.rowsAffected[0] === 0) throw new NotFoundError('فترة العمل غير موجودة.');

  const alertsCreated = await flagBookingsOutsideWorkingHours('حذف فترة عمل');
  await logAudit({
    actor: req.user,
    action: 'SHIFT_DELETED',
    entityType: 'working_hours',
    entityId: req.params.id,
    summaryAr: `حذف فترة عمل #${req.params.id} (تنبيهات الحجوزات المتأثرة: ${alertsCreated}).`,
  });
  res.json({ ok: true, alerts_created: alertsCreated });
}));

// ── Calendar Closures (Holidays, Closed Days, Breaks, Maintenance) ──
router.get('/closures', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const rows = (await pool.request().query(`
    SELECT cc.*, h.name_ar AS hall_name, u.full_name AS created_by_name
    FROM dbo.calendar_closures cc
    LEFT JOIN dbo.halls h ON h.id = cc.hall_id
    LEFT JOIN dbo.users u ON u.id = cc.created_by
    ORDER BY cc.start_datetime DESC
  `)).recordset;

  res.json({
    closures: rows.map((r) => ({
      ...r,
      start_datetime: formatSqlDateTime(r.start_datetime),
      end_datetime: formatSqlDateTime(r.end_datetime),
      created_at: formatSqlDateTime(r.created_at),
    })),
  });
}));

function normalizeDateTimeInput(val) {
  const s = cleanStr(val).replace('T', ' ');
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}$/.test(s)) return `${s}:00`;
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}$/.test(s)) return s;
  throw new ValidationError('صيغة التاريخ والوقت غير صحيحة.');
}

router.post('/closures', asyncHandler(async (req, res) => {
  const allowedTypes = new Set(['holiday', 'closed_day', 'break', 'maintenance']);
  const closureType = cleanStr(req.body.closure_type);
  if (!allowedTypes.has(closureType)) {
    throw new ValidationError('نوع الإغلاق غير صالح.');
  }
  const titleAr = cleanStr(req.body.title_ar);
  if (!titleAr) throw new ValidationError('عنوان الإغلاق أو العطلة مطلوب.');

  const hallId = req.body.hall_id ? Number(req.body.hall_id) : null;
  const startDt = normalizeDateTimeInput(req.body.start_datetime);
  const endDt = normalizeDateTimeInput(req.body.end_datetime);
  if (endDt <= startDt) {
    throw new ValidationError('تاريخ/وقت النهاية يجب أن يكون بعد البداية.');
  }

  const pool = await getPool();
  const inserted = (await pool.request()
    .input('hall_id', sql.Int, hallId)
    .input('type', sql.VarChar(25), closureType)
    .input('title', sql.NVarChar(150), titleAr)
    .input('start_dt', sql.VarChar(19), startDt)
    .input('end_dt', sql.VarChar(19), endDt)
    .input('notes', sql.NVarChar(400), cleanStr(req.body.notes) || null)
    .input('uid', sql.Int, req.user.id)
    .query(`
      INSERT INTO dbo.calendar_closures (hall_id, closure_type, title_ar, start_datetime, end_datetime, notes, created_by)
      OUTPUT INSERTED.*
      VALUES (@hall_id, @type, @title, CAST(@start_dt AS DATETIME2(0)), CAST(@end_dt AS DATETIME2(0)), @notes, @uid)
    `)).recordset[0];

  const alertsCreated = await flagBookingsForClosure({
    hallId,
    startDatetime: startDt,
    endDatetime: endDt,
    titleAr,
  });

  await logAudit({
    actor: req.user,
    action: 'CLOSURE_CREATED',
    entityType: 'closure',
    entityId: inserted.id,
    summaryAr: `إضافة إغلاق/صيانة: ${titleAr} (${startDt} → ${endDt}). حجوزات متأثرة: ${alertsCreated}.`,
  });

  res.status(201).json({
    closure: {
      ...inserted,
      start_datetime: formatSqlDateTime(inserted.start_datetime),
      end_datetime: formatSqlDateTime(inserted.end_datetime),
    },
    alerts_created: alertsCreated,
  });
}));

router.delete('/closures/:id', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const r = await pool.request()
    .input('id', sql.Int, Number(req.params.id))
    .query('DELETE FROM dbo.calendar_closures WHERE id = @id');
  if (r.rowsAffected[0] === 0) throw new NotFoundError('سجل الإغلاق غير موجود.');

  await logAudit({
    actor: req.user,
    action: 'CLOSURE_DELETED',
    entityType: 'closure',
    entityId: req.params.id,
    summaryAr: `حذف فترة إغلاق #${req.params.id} وإعادة إتاحة المواعيد تلقائيًا.`,
  });
  res.json({ ok: true });
}));

// ── Marketing Export (ONLY consented customers, NO national ID / iqama / passport!) ──
router.get('/customers/export-marketing', asyncHandler(async (req, res) => {
  const { csv, count } = await exportMarketingCsv();
  await logAudit({
    actor: req.user,
    action: 'MARKETING_EXPORT',
    entityType: 'customer',
    entityId: null,
    summaryAr: `تصدير قائمة العملاء الموافقين على العروض (${count} ${count >= 3 && count <= 10 ? 'عملاء' : 'عميل'}) — بدون بيانات الهوية.`,
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="hail-marketing-consented.csv"`);
  res.send(csv);
}));

// ── Staff Users Management ──
router.get('/users', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const rows = (await pool.request().query(`
    SELECT id, full_name, email, role, is_active, created_at
    FROM dbo.users ORDER BY id
  `)).recordset;
  res.json({
    users: rows.map((u) => ({ ...u, is_active: Boolean(u.is_active), created_at: formatSqlDateTime(u.created_at) })),
  });
}));

router.post('/users', asyncHandler(async (req, res) => {
  const fullName = cleanStr(req.body.full_name);
  const email = cleanStr(req.body.email).toLowerCase();
  const password = String(req.body.password || '');
  const role = cleanStr(req.body.role);

  if (!fullName || !email || password.length < 6) {
    throw new ValidationError('الاسم الكامل والبريد الإلكتروني وكلمة المرور (6 أحرف على الأقل) مطلوبة.');
  }
  if (role !== 'admin' && role !== 'reception') {
    throw new ValidationError('الدور يجب أن يكون admin أو reception.');
  }

  const hash = await bcrypt.hash(password, 10);
  const pool = await getPool();
  const exists = (await pool.request().input('email', sql.NVarChar(180), email).query('SELECT id FROM dbo.users WHERE LOWER(email) = @email')).recordset[0];
  if (exists) throw new ConflictError('البريد الإلكتروني مسجل مسبقًا.');

  const inserted = (await pool.request()
    .input('full_name', sql.NVarChar(120), fullName)
    .input('email', sql.NVarChar(180), email)
    .input('password_hash', sql.NVarChar(255), hash)
    .input('role', sql.VarChar(20), role)
    .query(`
      INSERT INTO dbo.users (full_name, email, password_hash, role)
      OUTPUT INSERTED.id, INSERTED.full_name, INSERTED.email, INSERTED.role, INSERTED.is_active, INSERTED.created_at
      VALUES (@full_name, @email, @password_hash, @role)
    `)).recordset[0];

  await logAudit({
    actor: req.user,
    action: 'USER_CREATED',
    entityType: 'user',
    entityId: inserted.id,
    summaryAr: `إنشاء حساب موظف جديد: ${fullName} (${role}).`,
  });

  res.status(201).json({ user: { ...inserted, is_active: true, created_at: formatSqlDateTime(inserted.created_at) } });
}));

router.patch('/users/:id/toggle-active', asyncHandler(async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    throw new ValidationError('لا يمكنك تعطيل حسابك الحالي.');
  }
  const pool = await getPool();
  const u = (await pool.request().input('id', sql.Int, targetId).query('SELECT id, full_name, is_active FROM dbo.users WHERE id = @id')).recordset[0];
  if (!u) throw new NotFoundError('المستخدم غير موجود.');

  const next = u.is_active ? 0 : 1;
  await pool.request().input('id', sql.Int, targetId).input('active', sql.Bit, next).query('UPDATE dbo.users SET is_active = @active WHERE id = @id');

  await logAudit({
    actor: req.user,
    action: 'USER_TOGGLED',
    entityType: 'user',
    entityId: targetId,
    summaryAr: `${next ? 'تفعيل' : 'تعطيل'} حساب الموظف: ${u.full_name}.`,
  });
  res.json({ ok: true, is_active: Boolean(next) });
}));

// ── Audit Log ──
router.get('/audit-logs', asyncHandler(async (req, res) => {
  const pool = await getPool();
  const limit = Math.min(200, Math.max(20, Number(req.query.limit || 100)));
  const rows = (await pool.request()
    .input('limit', sql.Int, limit)
    .query('SELECT TOP (@limit) * FROM dbo.audit_logs ORDER BY created_at DESC, id DESC')).recordset;
  res.json({
    logs: rows.map((r) => ({ ...r, created_at: formatSqlDateTime(r.created_at) })),
  });
}));

// ── Backups & Restore ──
router.get('/backups', asyncHandler(async (req, res) => {
  res.json({ backups: await listBackups() });
}));

router.post('/backups', asyncHandler(async (req, res) => {
  const mode = req.body?.mode === 'sql_bak' ? 'sql_bak' : 'json_snapshot';
  const result = await createBackup(req.user, mode);
  res.status(201).json({ backup: result });
}));

router.post('/backups/restore', asyncHandler(async (req, res) => {
  const fileName = req.body?.file_name;
  const result = await restoreFromJsonSnapshot(fileName, req.user);
  res.json({ result });
}));

module.exports = router;
