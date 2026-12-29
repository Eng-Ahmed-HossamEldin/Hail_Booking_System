const { sql, getPool } = require('../db/connection');
const { getSystemSettings, upsertCustomerByPhone } = require('./customerService');
const { logAudit } = require('./auditService');
const {
  getRiyadhParts,
  timeStrToMinutes,
  minutesToTimeStr,
  dayOfWeekFromDateStr,
  dateTimeFromParts,
  formatSqlDate,
  formatSqlTime,
  formatSqlDateTime,
} = require('./timeService');
const {
  validateDateStr,
  validateTimeStr,
  validateCustomerInput,
  normalizePhone,
  cleanStr,
} = require('../utils/validators');
const { ValidationError, ConflictError, NotFoundError } = require('../utils/http');

const ACTIVE_STATUS_LIST = "('confirmed', 'arrived', 'in_progress', 'completed')";
const ALLOWED_STATUS_TRANSITIONS = new Set(['confirmed', 'arrived', 'in_progress', 'completed', 'cancelled', 'no_show']);
const STATUS_TRANSITION_MAP = {
  confirmed: new Set(['arrived', 'in_progress', 'cancelled', 'no_show']),
  arrived: new Set(['in_progress', 'completed', 'cancelled', 'no_show']),
  in_progress: new Set(['completed', 'cancelled']),
  completed: new Set([]),
  cancelled: new Set([]),
  no_show: new Set([]),
};
const STATUS_LABEL_AR = {
  confirmed: 'مؤكد',
  arrived: 'وصل',
  in_progress: 'جارٍ التنفيذ',
  completed: 'مكتمل',
  cancelled: 'ملغى',
  no_show: 'لم يحضر',
};

async function acquireAppLock(transaction, resource, timeoutMs = 8000) {
  const res = await new sql.Request(transaction)
    .input('res', sql.NVarChar(255), resource)
    .input('timeout', sql.Int, timeoutMs)
    .query(`
      DECLARE @rc INT;
      EXEC @rc = sp_getapplock
        @Resource = @res,
        @LockMode = 'Exclusive',
        @LockOwner = 'Transaction',
        @LockTimeout = @timeout;
      SELECT @rc AS rc;
    `);
  const rc = Number(res.recordset?.[0]?.rc ?? -999);
  if (rc < 0) {
    throw new ConflictError('تزامن عدد كبير من طلبات الحجز على القاعة نفسها في اللحظة نفسها، يرجى المحاولة مرة أخرى.');
  }
}

async function generateBookingCode(transaction, bookingDateStr) {
  const compact = bookingDateStr.replace(/-/g, '');
  await acquireAppLock(transaction, `hail_booking_code_${compact}`, 8000);
  const prefix = `HL-${compact}-`;
  const req = new sql.Request(transaction);
  const rows = (await req
    .input('prefix', sql.VarChar(20), `${prefix}%`)
    .query(`
      SELECT booking_code
      FROM dbo.bookings
      WHERE booking_code LIKE @prefix
    `)).recordset;

  let maxNum = 0;
  for (const r of rows) {
    const part = r.booking_code.slice(prefix.length);
    const n = Number(part);
    if (Number.isInteger(n) && n > maxNum) maxNum = n;
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

function formatBookingRow(b) {
  return {
    id: b.id,
    booking_code: b.booking_code,
    hall_id: b.hall_id,
    hall_name: b.hall_name,
    hall_code: b.hall_code,
    customer_id: b.customer_id,
    customer_name: b.customer_name,
    customer_phone: b.customer_phone,
    customer_phone_country_code: b.phone_country_code,
    customer_phone_local: b.phone_local,
    customer_email: b.customer_email,
    experience_type: b.experience_type,
    booking_date: formatSqlDate(b.booking_date),
    start_time: formatSqlTime(b.start_time),
    end_time: formatSqlTime(b.end_time),
    prep_end_time: formatSqlTime(b.prep_end_time),
    cycle_start_dt: formatSqlDateTime(b.cycle_start_dt),
    cycle_end_dt: formatSqlDateTime(b.cycle_end_dt),
    experience_duration_min: b.experience_duration_min,
    prep_duration_min: b.prep_duration_min,
    player_count: b.player_count,
    two_player_reason: b.two_player_reason,
    price_snapshot: Number(b.price_snapshot),
    price_visible_at_booking: Boolean(b.price_visible_at_booking),
    source: b.source,
    status: b.status,
    arrived_at: formatSqlDateTime(b.arrived_at),
    actual_start_at: formatSqlDateTime(b.actual_start_at),
    actual_end_at: formatSqlDateTime(b.actual_end_at),
    notes: b.notes,
    payment_method_label: 'الدفع في المقر عند الوصول',
    created_at: formatSqlDateTime(b.created_at),
    updated_at: formatSqlDateTime(b.updated_at),
  };
}

// Verify schedule, closures, past-time, and locked overlap inside an active SQL Server transaction
async function assertSlotAvailableTx(transaction, {
  hallId,
  bookingDate,
  startTime,
  sessionMin,
  prepMin,
  excludeBookingId = null,
  allowPastForStaff = false,
}) {
  const startMin = timeStrToMinutes(startTime);
  const expEndMin = startMin + sessionMin;
  const prepEndMin = expEndMin + prepMin;

  if (prepEndMin > 1440) {
    throw new ValidationError('يمتد هذا الموعد مع وقت التجهيز إلى ما بعد منتصف الليل.');
  }

  const endTime = minutesToTimeStr(expEndMin);
  const prepEndTime = minutesToTimeStr(prepEndMin);
  const cycleStartDt = dateTimeFromParts(bookingDate, startTime);
  const cycleEndDt = dateTimeFromParts(bookingDate, prepEndTime);

  const nowParts = getRiyadhParts();
  if (!allowPastForStaff) {
    if (bookingDate < nowParts.dateStr || (bookingDate === nowParts.dateStr && startMin <= nowParts.minutesOfDay)) {
      throw new ConflictError('عذرًا، هذا الموعد قد فات ولا يمكن حجزه.');
    }
  }

  // 1. Check hall exists, active, and not out_of_service (for today)
  const hall = (await new sql.Request(transaction)
    .input('hall_id', sql.Int, Number(hallId))
    .query('SELECT * FROM dbo.halls WITH (UPDLOCK, HOLDLOCK) WHERE id = @hall_id')).recordset[0];
  if (!hall || !hall.is_active) {
    throw new NotFoundError('القاعة المختارة غير متوفرة.');
  }
  if (hall.live_status === 'out_of_service' && bookingDate === nowParts.dateStr && !allowPastForStaff) {
    throw new ConflictError('عذرًا، هذه القاعة خارج الخدمة حاليًا.');
  }

  // 2. Ensure full cycle (experience + prep) fits inside an active working shift
  const dow = dayOfWeekFromDateStr(bookingDate);
  const shifts = (await new sql.Request(transaction)
    .input('dow', sql.TinyInt, dow)
    .query('SELECT start_time, end_time FROM dbo.working_hours WITH (HOLDLOCK) WHERE day_of_week = @dow AND is_active = 1')).recordset;

  const fitsShift = shifts.some((s) => {
    const shStart = timeStrToMinutes(s.start_time);
    const shEnd = timeStrToMinutes(s.end_time);
    return startMin >= shStart && prepEndMin <= shEnd;
  });
  if (!fitsShift) {
    throw new ConflictError('عذرًا، هذا الموعد أو فترة التجهيز يقع خارج ساعات العمل الرسمية.');
  }

  // 3. Ensure no holiday / closure / break / maintenance overlaps the cycle
  const closure = (await new sql.Request(transaction)
    .input('hall_id', sql.Int, hall.id)
    .input('cstart', sql.VarChar(19), cycleStartDt)
    .input('cend', sql.VarChar(19), cycleEndDt)
    .query(`
      SELECT TOP 1 title_ar
      FROM dbo.calendar_closures WITH (HOLDLOCK)
      WHERE (hall_id IS NULL OR hall_id = @hall_id)
        AND start_datetime < CAST(@cend AS DATETIME2(0))
        AND end_datetime > CAST(@cstart AS DATETIME2(0))
    `)).recordset[0];
  if (closure) {
    throw new ConflictError(`عذرًا، يتعارض هذا الموعد مع فترة إغلاق: ${closure.title_ar}.`);
  }

  // 4. CRITICAL CONCURRENCY CHECK: Lock hall booking range with UPDLOCK, HOLDLOCK
  const ovReq = new sql.Request(transaction)
    .input('hall_id', sql.Int, hall.id)
    .input('cstart', sql.VarChar(19), cycleStartDt)
    .input('cend', sql.VarChar(19), cycleEndDt);
  let excludeSql = '';
  if (excludeBookingId != null) {
    ovReq.input('excl_id', sql.Int, Number(excludeBookingId));
    excludeSql = 'AND id <> @excl_id';
  }
  const conflict = (await ovReq.query(`
    SELECT TOP 1 id, booking_code
    FROM dbo.bookings WITH (UPDLOCK, HOLDLOCK)
    WHERE hall_id = @hall_id
      AND status IN ${ACTIVE_STATUS_LIST}
      AND cycle_start_dt < CAST(@cend AS DATETIME2(0))
      AND cycle_end_dt > CAST(@cstart AS DATETIME2(0))
      ${excludeSql}
  `)).recordset[0];

  if (conflict) {
    throw new ConflictError('عذرًا، لم يعد هذا الموعد متاحًا؛ فقد تم حجز القاعة بالفعل في هذا الوقت أو خلال فترة التجهيز.');
  }

  return {
    hall,
    startTime,
    endTime,
    prepEndTime,
    cycleStartDt,
    cycleEndDt,
  };
}

// Create booking (online or walk-in) inside SERIALIZABLE transaction
async function createBooking(payload, { source = 'online', actor = null } = {}) {
  const hallId = Number(payload.hall_id ?? payload.hallId);
  if (!Number.isInteger(hallId) || hallId <= 0) {
    throw new ValidationError('يرجى اختيار القاعة.');
  }

  const bookingDate = validateDateStr(payload.booking_date ?? payload.bookingDate, 'تاريخ الحجز');
  const startTime = validateTimeStr(payload.start_time ?? payload.startTime, 'وقت البداية');

  const playerCount = Number(payload.player_count ?? payload.playerCount ?? 1);
  if (playerCount !== 1 && playerCount !== 2) {
    throw new ValidationError('عدد اللاعبين المسموح به هو لاعب واحد أو لاعبان معًا فقط ضمن الحجز نفسه.');
  }

  const twoPlayerReason = playerCount === 2 ? cleanStr(payload.two_player_reason ?? payload.twoPlayerReason) : null;
  if (playerCount === 2 && !payload.confirm_known_together && source === 'online') {
    throw new ValidationError('يرجى التأكيد أن اللاعبَين يعرفان بعضهما ويأتيان معًا ضمن المناسبة أو السباق.');
  }

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

  try {
    // Queue concurrent bookings for the SAME hall cleanly (zero deadlocks, fast FIFO execution)
    await acquireAppLock(tx, `hail_booking_hall_${hallId}`, 10000);

    const settings = await getSystemSettings(tx);
    const sessionMin = Number(settings.session_duration_minutes);
    const prepMin = Number(settings.prep_duration_minutes);

    const customerData = validateCustomerInput(payload.customer || payload, settings, {
      skipRequiredToggles: source === 'walk_in' && Boolean(payload.skip_optional_validation),
    });

    const slotCheck = await assertSlotAvailableTx(tx, {
      hallId,
      bookingDate,
      startTime,
      sessionMin,
      prepMin,
      allowPastForStaff: source === 'walk_in',
    });

    const customer = await upsertCustomerByPhone(customerData, tx);
    const bookingCode = await generateBookingCode(tx, bookingDate);
    const priceSnapshot = playerCount === 2
      ? Number(slotCheck.hall.price_2_players)
      : Number(slotCheck.hall.price_1_player);

    const nowStr = getRiyadhParts().dateTimeSql;
    const inserted = (await new sql.Request(tx)
      .input('code', sql.VarChar(30), bookingCode)
      .input('hall_id', sql.Int, slotCheck.hall.id)
      .input('customer_id', sql.Int, customer.id)
      .input('exp', sql.VarChar(20), slotCheck.hall.experience_type)
      .input('bdate', sql.VarChar(10), bookingDate)
      .input('start_time', sql.VarChar(8), `${slotCheck.startTime}:00`)
      .input('end_time', sql.VarChar(8), `${slotCheck.endTime}:00`)
      .input('prep_end_time', sql.VarChar(8), `${slotCheck.prepEndTime}:00`)
      .input('cstart', sql.VarChar(19), slotCheck.cycleStartDt)
      .input('cend', sql.VarChar(19), slotCheck.cycleEndDt)
      .input('sess_min', sql.Int, sessionMin)
      .input('prep_min', sql.Int, prepMin)
      .input('players', sql.TinyInt, playerCount)
      .input('reason', sql.NVarChar(200), twoPlayerReason || null)
      .input('price', sql.Decimal(10, 2), priceSnapshot)
      .input('pvis', sql.Bit, settings.show_prices ? 1 : 0)
      .input('source', sql.VarChar(20), source)
      .input('notes', sql.NVarChar(500), cleanStr(payload.notes) || null)
      .input('created_by', sql.Int, actor?.id ?? null)
      .input('now_dt', sql.VarChar(19), nowStr)
      .query(`
        INSERT INTO dbo.bookings (
          booking_code, hall_id, customer_id, experience_type,
          booking_date, start_time, end_time, prep_end_time,
          cycle_start_dt, cycle_end_dt, experience_duration_min, prep_duration_min,
          player_count, two_player_reason, price_snapshot, price_visible_at_booking,
          source, status, notes, created_by, created_at, updated_at
        )
        OUTPUT INSERTED.*
        VALUES (
          @code, @hall_id, @customer_id, @exp,
          CAST(@bdate AS DATE), CAST(@start_time AS TIME(0)), CAST(@end_time AS TIME(0)), CAST(@prep_end_time AS TIME(0)),
          CAST(@cstart AS DATETIME2(0)), CAST(@cend AS DATETIME2(0)), @sess_min, @prep_min,
          @players, @reason, @price, @pvis,
          @source, 'confirmed', @notes, @created_by, CAST(@now_dt AS DATETIME2(0)), CAST(@now_dt AS DATETIME2(0))
        )
      `)).recordset[0];

    await logAudit({
      actor: actor || { full_name: customer.full_name, role: 'customer' },
      action: source === 'walk_in' ? 'BOOKING_WALKIN_CREATED' : 'BOOKING_ONLINE_CREATED',
      entityType: 'booking',
      entityId: inserted.booking_code,
      summaryAr: `إنشاء حجز ${source === 'walk_in' ? 'مباشر' : 'أونلاين'} رقم ${inserted.booking_code} — ${slotCheck.hall.name_ar} يوم ${bookingDate} الساعة ${slotCheck.startTime} (${playerCount === 2 ? 'لاعبان' : 'لاعب واحد'}).`,
      details: { hall_id: slotCheck.hall.id, booking_date: bookingDate, start_time: slotCheck.startTime, player_count: playerCount },
      transaction: tx,
    });

    await tx.commit();

    return {
      id: inserted.id,
      booking_code: inserted.booking_code,
      hall_id: slotCheck.hall.id,
      hall_name: slotCheck.hall.name_ar,
      experience_type: slotCheck.hall.experience_type,
      booking_date: bookingDate,
      start_time: slotCheck.startTime,
      end_time: slotCheck.endTime,
      experience_duration_min: sessionMin,
      prep_duration_min: prepMin,
      player_count: playerCount,
      two_player_reason: twoPlayerReason || null,
      status: 'confirmed',
      source,
      show_price: Boolean(settings.show_prices),
      price: settings.show_prices ? priceSnapshot : null,
      customer_name: customer.full_name,
      payment_method_label: 'الدفع في المقر عند الوصول',
      timezone: settings.timezone,
    };
  } catch (err) {
    try { await tx.rollback(); } catch { /* ignore */ }
    const sqlNum = err?.number || err?.originalError?.number;
    if (sqlNum === 2601 || sqlNum === 2627 || sqlNum === 1205 || sqlNum === 1222 || err?.code === 'ETIMEOUT') {
      throw new ConflictError('عذرًا، لم يعد هذا الموعد متاحًا؛ فقد تم تأكيد حجز آخر في اللحظة نفسها.');
    }
    throw err;
  }
}

// Public lookup requires BOTH booking code AND matching phone number (protects customer privacy!)
async function publicLookupBooking(bookingCodeRaw, phoneCountryCode, phoneLocal) {
  const code = cleanStr(bookingCodeRaw).toUpperCase();
  if (!code) throw new ValidationError('يرجى إدخال رقم الحجز.');
  const phone = normalizePhone(phoneCountryCode, phoneLocal);

  const pool = await getPool();
  const row = (await pool.request()
    .input('code', sql.VarChar(30), code)
    .input('norm', sql.VarChar(25), phone.normalized)
    .query(`
      SELECT
        b.booking_code, b.experience_type, b.booking_date, b.start_time, b.end_time,
        b.experience_duration_min, b.prep_duration_min, b.player_count, b.two_player_reason,
        b.price_snapshot, b.price_visible_at_booking, b.status,
        h.name_ar AS hall_name,
        c.full_name AS customer_name
      FROM dbo.bookings b
      JOIN dbo.halls h ON h.id = b.hall_id
      JOIN dbo.customers c ON c.id = b.customer_id
      WHERE b.booking_code = @code
        AND c.phone_normalized = @norm
    `)).recordset[0];

  if (!row) {
    throw new NotFoundError('لم يتم العثور على حجز مطابق لرقم الحجز ورقم الهاتف المدخلين.');
  }

  return {
    booking_code: row.booking_code,
    hall_name: row.hall_name,
    experience_type: row.experience_type,
    booking_date: formatSqlDate(row.booking_date),
    start_time: formatSqlTime(row.start_time),
    end_time: formatSqlTime(row.end_time),
    experience_duration_min: row.experience_duration_min,
    player_count: row.player_count,
    two_player_reason: row.two_player_reason,
    status: row.status,
    customer_name: row.customer_name,
    show_price: Boolean(row.price_visible_at_booking),
    price: row.price_visible_at_booking ? Number(row.price_snapshot) : null,
    payment_method_label: 'الدفع في المقر عند الوصول',
  };
}

async function listBookings({ date = '', hallId = '', status = '', search = '' } = {}) {
  const pool = await getPool();
  const req = pool.request();
  const where = ['1 = 1'];

  if (date) {
    req.input('bdate', sql.VarChar(10), validateDateStr(date, 'التاريخ'));
    where.push('b.booking_date = CAST(@bdate AS DATE)');
  }
  if (hallId) {
    req.input('hid', sql.Int, Number(hallId));
    where.push('b.hall_id = @hid');
  }
  if (status && ALLOWED_STATUS_TRANSITIONS.has(status)) {
    req.input('st', sql.VarChar(20), status);
    where.push('b.status = @st');
  }
  if (search && search.trim()) {
    req.input('q', sql.NVarChar(150), `%${search.trim()}%`);
    where.push('(b.booking_code LIKE @q OR c.full_name LIKE @q OR c.phone_normalized LIKE @q OR c.phone_local LIKE @q)');
  }

  const rows = (await req.query(`
    SELECT TOP 200
      b.*,
      h.name_ar AS hall_name,
      h.code AS hall_code,
      c.full_name AS customer_name,
      c.phone_normalized AS customer_phone,
      c.phone_country_code,
      c.phone_local,
      c.email AS customer_email
    FROM dbo.bookings b
    JOIN dbo.halls h ON h.id = b.hall_id
    JOIN dbo.customers c ON c.id = b.customer_id
    WHERE ${where.join(' AND ')}
    ORDER BY b.booking_date DESC, b.start_time ASC
  `)).recordset;

  return rows.map(formatBookingRow);
}

async function updateBookingStatus(bookingId, newStatus, actor, notes = null) {
  if (!ALLOWED_STATUS_TRANSITIONS.has(newStatus)) {
    throw new ValidationError('حالة الحجز غير صالحة.');
  }
  const pool = await getPool();
  const existing = (await pool.request()
    .input('id', sql.Int, Number(bookingId))
    .query('SELECT * FROM dbo.bookings WHERE id = @id')).recordset[0];
  if (!existing) throw new NotFoundError('الحجز غير موجود.');

  if (existing.status === newStatus) {
    const rows = await listBookings({ search: existing.booking_code });
    return rows.find((r) => r.id === existing.id);
  }

  const allowedNext = STATUS_TRANSITION_MAP[existing.status];
  if (!allowedNext || !allowedNext.has(newStatus)) {
    throw new ConflictError(
      `لا يمكن تغيير حالة الحجز من «${STATUS_LABEL_AR[existing.status] || existing.status}» إلى «${STATUS_LABEL_AR[newStatus] || newStatus}».`
    );
  }

  const nowStr = getRiyadhParts().dateTimeSql;
  let arrivedAt = formatSqlDateTime(existing.arrived_at);
  let actualStartAt = formatSqlDateTime(existing.actual_start_at);
  let actualEndAt = formatSqlDateTime(existing.actual_end_at);

  if (newStatus === 'arrived' && !arrivedAt) arrivedAt = nowStr;
  if (newStatus === 'in_progress') {
    if (!arrivedAt) arrivedAt = nowStr;
    if (!actualStartAt) actualStartAt = nowStr;
  }
  if (newStatus === 'completed') {
    if (!arrivedAt) arrivedAt = nowStr;
    if (!actualStartAt) actualStartAt = nowStr;
    if (!actualEndAt) actualEndAt = nowStr;
  }

  await pool.request()
    .input('id', sql.Int, Number(bookingId))
    .input('status', sql.VarChar(20), newStatus)
    .input('arrived_at', sql.VarChar(19), arrivedAt)
    .input('actual_start_at', sql.VarChar(19), actualStartAt)
    .input('actual_end_at', sql.VarChar(19), actualEndAt)
    .input('notes', sql.NVarChar(500), notes != null ? cleanStr(notes) : existing.notes)
    .input('updated_at', sql.VarChar(19), nowStr)
    .query(`
      UPDATE dbo.bookings
      SET status = @status,
          arrived_at = CAST(@arrived_at AS DATETIME2(0)),
          actual_start_at = CAST(@actual_start_at AS DATETIME2(0)),
          actual_end_at = CAST(@actual_end_at AS DATETIME2(0)),
          notes = @notes,
          updated_at = CAST(@updated_at AS DATETIME2(0))
      WHERE id = @id
    `);

  // Optionally sync hall live status when starting/completing a session
  if (newStatus === 'in_progress') {
    await pool.request()
      .input('hid', sql.Int, existing.hall_id)
      .input('uid', sql.Int, actor?.id ?? null)
      .input('now_dt', sql.VarChar(19), nowStr)
      .query("UPDATE dbo.halls SET live_status = 'busy', live_status_updated_at = CAST(@now_dt AS DATETIME2(0)), live_status_updated_by = @uid WHERE id = @hid");
  } else if (newStatus === 'completed') {
    await pool.request()
      .input('hid', sql.Int, existing.hall_id)
      .input('uid', sql.Int, actor?.id ?? null)
      .input('now_dt', sql.VarChar(19), nowStr)
      .query("UPDATE dbo.halls SET live_status = 'prep', live_status_updated_at = CAST(@now_dt AS DATETIME2(0)), live_status_updated_by = @uid WHERE id = @hid");
  }

  await logAudit({
    actor,
    action: 'BOOKING_STATUS_UPDATED',
    entityType: 'booking',
    entityId: existing.booking_code,
    summaryAr: `تحديث حالة الحجز ${existing.booking_code} من (${existing.status}) إلى (${newStatus}).`,
    details: { from: existing.status, to: newStatus, arrived_at: arrivedAt, actual_start_at: actualStartAt, actual_end_at: actualEndAt },
  });

  const rows = await listBookings({ search: existing.booking_code });
  return rows.find((r) => r.id === existing.id);
}

// Modify / reschedule booking (with full concurrency lock check!)
async function modifyBooking(bookingId, payload, actor) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

  try {
    const targetHallHint = payload.hall_id != null ? Number(payload.hall_id) : null;
    if (targetHallHint && Number.isInteger(targetHallHint)) {
      await acquireAppLock(tx, `hail_booking_hall_${targetHallHint}`, 10000);
    }
    const existing = (await new sql.Request(tx)
      .input('id', sql.Int, Number(bookingId))
      .query('SELECT * FROM dbo.bookings WHERE id = @id')).recordset[0];
    if (!existing) throw new NotFoundError('الحجز غير موجود.');
    if (targetHallHint !== existing.hall_id) {
      await acquireAppLock(tx, `hail_booking_hall_${existing.hall_id}`, 10000);
    }

    const settings = await getSystemSettings(tx);
    const hallId = payload.hall_id != null ? Number(payload.hall_id) : existing.hall_id;
    const bookingDate = payload.booking_date ? validateDateStr(payload.booking_date) : formatSqlDate(existing.booking_date);
    const startTime = payload.start_time ? validateTimeStr(payload.start_time) : formatSqlTime(existing.start_time);
    const playerCount = payload.player_count != null ? Number(payload.player_count) : existing.player_count;
    if (playerCount !== 1 && playerCount !== 2) {
      throw new ValidationError('عدد اللاعبين يجب أن يكون 1 أو 2.');
    }

    const sessionMin = Number(settings.session_duration_minutes);
    const prepMin = Number(settings.prep_duration_minutes);

    const slotCheck = await assertSlotAvailableTx(tx, {
      hallId,
      bookingDate,
      startTime,
      sessionMin,
      prepMin,
      excludeBookingId: existing.id,
      allowPastForStaff: true,
    });

    const priceSnapshot = playerCount === 2
      ? Number(slotCheck.hall.price_2_players)
      : Number(slotCheck.hall.price_1_player);

    const twoPlayerReason = playerCount === 2
      ? cleanStr(payload.two_player_reason ?? existing.two_player_reason) || null
      : null;

    const nowStr = getRiyadhParts().dateTimeSql;
    await new sql.Request(tx)
      .input('id', sql.Int, existing.id)
      .input('hall_id', sql.Int, slotCheck.hall.id)
      .input('exp', sql.VarChar(20), slotCheck.hall.experience_type)
      .input('bdate', sql.VarChar(10), bookingDate)
      .input('start_time', sql.VarChar(8), `${slotCheck.startTime}:00`)
      .input('end_time', sql.VarChar(8), `${slotCheck.endTime}:00`)
      .input('prep_end_time', sql.VarChar(8), `${slotCheck.prepEndTime}:00`)
      .input('cstart', sql.VarChar(19), slotCheck.cycleStartDt)
      .input('cend', sql.VarChar(19), slotCheck.cycleEndDt)
      .input('sess_min', sql.Int, sessionMin)
      .input('prep_min', sql.Int, prepMin)
      .input('players', sql.TinyInt, playerCount)
      .input('reason', sql.NVarChar(200), twoPlayerReason)
      .input('price', sql.Decimal(10, 2), priceSnapshot)
      .input('notes', sql.NVarChar(500), payload.notes != null ? cleanStr(payload.notes) : existing.notes)
      .input('updated_at', sql.VarChar(19), nowStr)
      .query(`
        UPDATE dbo.bookings
        SET hall_id = @hall_id,
            experience_type = @exp,
            booking_date = CAST(@bdate AS DATE),
            start_time = CAST(@start_time AS TIME(0)),
            end_time = CAST(@end_time AS TIME(0)),
            prep_end_time = CAST(@prep_end_time AS TIME(0)),
            cycle_start_dt = CAST(@cstart AS DATETIME2(0)),
            cycle_end_dt = CAST(@cend AS DATETIME2(0)),
            experience_duration_min = @sess_min,
            prep_duration_min = @prep_min,
            player_count = @players,
            two_player_reason = @reason,
            price_snapshot = @price,
            notes = @notes,
            updated_at = CAST(@updated_at AS DATETIME2(0))
        WHERE id = @id
      `);

    await logAudit({
      actor,
      action: 'BOOKING_MODIFIED',
      entityType: 'booking',
      entityId: existing.booking_code,
      summaryAr: `تعديل موعد الحجز ${existing.booking_code} إلى ${slotCheck.hall.name_ar} يوم ${bookingDate} الساعة ${slotCheck.startTime}.`,
      details: {
        before: {
          hall_id: existing.hall_id,
          booking_date: formatSqlDate(existing.booking_date),
          start_time: formatSqlTime(existing.start_time),
          player_count: existing.player_count,
        },
        after: {
          hall_id: slotCheck.hall.id,
          booking_date: bookingDate,
          start_time: slotCheck.startTime,
          player_count: playerCount,
        },
      },
      transaction: tx,
    });

    await tx.commit();
    const list = await listBookings({ search: existing.booking_code });
    return list.find((r) => r.id === existing.id);
  } catch (err) {
    try { await tx.rollback(); } catch { /* ignore */ }
    const sqlNum = err?.number || err?.originalError?.number;
    if (sqlNum === 2601 || sqlNum === 2627 || sqlNum === 1205 || sqlNum === 1222 || err?.code === 'ETIMEOUT') {
      throw new ConflictError('عذرًا، تعارض تعديل الحجز مع طلب آخر في اللحظة نفسها، يرجى المحاولة مرة أخرى.');
    }
    throw err;
  }
}

module.exports = {
  createBooking,
  publicLookupBooking,
  listBookings,
  updateBookingStatus,
  modifyBooking,
};
