const { sql, getPool } = require('../db/connection');
const { nowSqlInRiyadh, formatSqlDate, formatSqlTime, dayOfWeekFromDateStr, timeStrToMinutes } = require('./timeService');

const ACTIVE_STATUSES_SQL = "('confirmed', 'arrived', 'in_progress')";

async function createImpactAlert(pool, { bookingId, alertType, messageAr }) {
  await pool.request()
    .input('booking_id', sql.Int, bookingId)
    .input('alert_type', sql.VarChar(40), alertType)
    .input('message_ar', sql.NVarChar(400), messageAr)
    .input('created_at', sql.VarChar(19), nowSqlInRiyadh())
    .query(`
      INSERT INTO dbo.impact_alerts (booking_id, alert_type, message_ar, created_at)
      VALUES (@booking_id, @alert_type, @message_ar, CAST(@created_at AS DATETIME2(0)))
    `);
}

// Detect active bookings impacted by a new/updated closure (NEVER cancels them silently!)
async function flagBookingsForClosure({ hallId = null, startDatetime, endDatetime, titleAr }) {
  const pool = await getPool();
  const req = pool.request()
    .input('start_dt', sql.VarChar(19), startDatetime)
    .input('end_dt', sql.VarChar(19), endDatetime);

  let hallFilter = '';
  if (hallId != null) {
    req.input('hall_id', sql.Int, Number(hallId));
    hallFilter = 'AND b.hall_id = @hall_id';
  }

  const impacted = (await req.query(`
    SELECT b.id, b.booking_code, b.booking_date, b.start_time, b.end_time, h.name_ar AS hall_name
    FROM dbo.bookings b
    JOIN dbo.halls h ON h.id = b.hall_id
    WHERE b.status IN ${ACTIVE_STATUSES_SQL}
      ${hallFilter}
      AND b.cycle_start_dt < CAST(@end_dt AS DATETIME2(0))
      AND b.cycle_end_dt > CAST(@start_dt AS DATETIME2(0))
  `)).recordset;

  for (const b of impacted) {
    const msg = `تعديل تقويم (${titleAr}): يتعارض مع الحجز ${b.booking_code} في ${b.hall_name} يوم ${formatSqlDate(b.booking_date)} (${formatSqlTime(b.start_time)} - ${formatSqlTime(b.end_time)}). يرجى التواصل مع العميل للمعالجة — لم يُلغَ الحجز تلقائيًا.`;
    await createImpactAlert(pool, {
      bookingId: b.id,
      alertType: 'closure_conflict',
      messageAr: msg,
    });
  }
  return impacted.length;
}

// Detect upcoming active bookings no longer fitting within working hours
async function flagBookingsOutsideWorkingHours(reason = 'تعديل ساعات العمل') {
  const pool = await getPool();
  const today = nowSqlInRiyadh().slice(0, 10);

  const shifts = (await pool.request().query(`
    SELECT day_of_week, start_time, end_time
    FROM dbo.working_hours
    WHERE is_active = 1
  `)).recordset;

  const upcoming = (await pool.request()
    .input('today', sql.VarChar(10), today)
    .query(`
      SELECT b.id, b.booking_code, b.booking_date, b.start_time, b.end_time, b.prep_end_time, h.name_ar AS hall_name
      FROM dbo.bookings b
      JOIN dbo.halls h ON h.id = b.hall_id
      WHERE b.status IN ${ACTIVE_STATUSES_SQL}
        AND b.booking_date >= CAST(@today AS DATE)
    `)).recordset;

  let count = 0;
  for (const b of upcoming) {
    const dateStr = formatSqlDate(b.booking_date);
    const dow = dayOfWeekFromDateStr(dateStr);
    const startMin = timeStrToMinutes(b.start_time);
    const prepEndMin = timeStrToMinutes(b.prep_end_time);

    const fitsInShift = shifts.some((s) => {
      if (Number(s.day_of_week) !== dow) return false;
      const shStart = timeStrToMinutes(s.start_time);
      const shEnd = timeStrToMinutes(s.end_time);
      return startMin >= shStart && prepEndMin <= shEnd;
    });

    if (!fitsInShift) {
      const msg = `${reason}: أصبح الحجز ${b.booking_code} في ${b.hall_name} يوم ${dateStr} (${formatSqlTime(b.start_time)} - ${formatSqlTime(b.end_time)}) خارج فترات العمل المحددة. يرجى مراجعة الحجز يدويًا.`;
      await createImpactAlert(pool, {
        bookingId: b.id,
        alertType: 'schedule_change',
        messageAr: msg,
      });
      count += 1;
    }
  }
  return count;
}

// Detect active upcoming bookings when a hall is marked out_of_service or deactivated
async function flagBookingsForHallStatus({ hallId, hallName, reasonLabel }) {
  const pool = await getPool();
  const nowStr = nowSqlInRiyadh();
  const impacted = (await pool.request()
    .input('hall_id', sql.Int, Number(hallId))
    .input('now_dt', sql.VarChar(19), nowStr)
    .query(`
      SELECT id, booking_code, booking_date, start_time, end_time
      FROM dbo.bookings
      WHERE hall_id = @hall_id
        AND status IN ${ACTIVE_STATUSES_SQL}
        AND cycle_end_dt > CAST(@now_dt AS DATETIME2(0))
    `)).recordset;

  for (const b of impacted) {
    const msg = `${reasonLabel} (${hallName}): يؤثر على الحجز القائم ${b.booking_code} يوم ${formatSqlDate(b.booking_date)} الساعة ${formatSqlTime(b.start_time)}. يرجى المعالجة اليدوية وعدم الإلغاء الصامت.`;
    await createImpactAlert(pool, {
      bookingId: b.id,
      alertType: 'hall_unavailable',
      messageAr: msg,
    });
  }
  return impacted.length;
}

// Flag upcoming bookings when duration/prep settings change (existing bookings keep their snapshot)
async function flagBookingsForDurationChange(newSessMin, newPrepMin) {
  const pool = await getPool();
  const nowStr = nowSqlInRiyadh();
  const impacted = (await pool.request()
    .input('now_dt', sql.VarChar(19), nowStr)
    .query(`
      SELECT b.id, b.booking_code, b.booking_date, b.start_time, b.experience_duration_min, b.prep_duration_min, h.name_ar AS hall_name
      FROM dbo.bookings b
      JOIN dbo.halls h ON h.id = b.hall_id
      WHERE b.status IN ${ACTIVE_STATUSES_SQL}
        AND b.cycle_start_dt > CAST(@now_dt AS DATETIME2(0))
    `)).recordset;

  let count = 0;
  for (const b of impacted) {
    if (b.experience_duration_min !== newSessMin || b.prep_duration_min !== newPrepMin) {
      const msg = `تم تغيير مدة الجلسة/التجهيز إلى (${newSessMin} + ${newPrepMin} د). الحجز ${b.booking_code} (${b.hall_name} — ${formatSqlDate(b.booking_date)} ${formatSqlTime(b.start_time)}) لا يزال محفوظًا بمدته السابقة (${b.experience_duration_min} + ${b.prep_duration_min} د) للمراجعة.`;
      await createImpactAlert(pool, {
        bookingId: b.id,
        alertType: 'duration_change',
        messageAr: msg,
      });
      count += 1;
    }
  }
  return count;
}

module.exports = {
  createImpactAlert,
  flagBookingsForClosure,
  flagBookingsOutsideWorkingHours,
  flagBookingsForHallStatus,
  flagBookingsForDurationChange,
};
