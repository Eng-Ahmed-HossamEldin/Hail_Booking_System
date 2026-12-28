const { sql, getPool } = require('../db/connection');
const { getSystemSettings } = require('./customerService');
const {
  getRiyadhParts,
  timeStrToMinutes,
  minutesToTimeStr,
  dayOfWeekFromDateStr,
  dateTimeFromParts,
  formatSqlDateTime,
  formatSqlTime,
} = require('./timeService');
const { validateDateStr } = require('../utils/validators');

const ACTIVE_SLOT_STATUSES_SQL = "('confirmed', 'arrived', 'in_progress', 'completed')";

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

async function getDailyHallSlots(dateInput, { experienceType = null, hallId = null, includeAllSlots = false, excludeBookingId = null } = {}) {
  const dateStr = validateDateStr(dateInput, 'تاريخ الحجز');
  const dow = dayOfWeekFromDateStr(dateStr);
  const pool = await getPool();
  const settings = await getSystemSettings();
  const nowParts = getRiyadhParts();

  const sessionMin = Number(settings.session_duration_minutes);
  const prepMin = Number(settings.prep_duration_minutes);
  const cycleMin = sessionMin + prepMin;

  // Fetch active halls
  const hallReq = pool.request();
  const hallWhere = ['is_active = 1'];
  if (experienceType === 'hunting' || experienceType === 'shooting') {
    hallReq.input('exp', sql.VarChar(20), experienceType);
    hallWhere.push('experience_type = @exp');
  }
  if (hallId != null) {
    hallReq.input('hid', sql.Int, Number(hallId));
    hallWhere.push('id = @hid');
  }
  const halls = (await hallReq.query(`
    SELECT * FROM dbo.halls WHERE ${hallWhere.join(' AND ')} ORDER BY sort_order, id
  `)).recordset;

  // Fetch working shifts for that weekday
  const shifts = (await pool.request()
    .input('dow', sql.TinyInt, dow)
    .query(`
      SELECT * FROM dbo.working_hours
      WHERE day_of_week = @dow AND is_active = 1
      ORDER BY start_time
    `)).recordset;

  // Fetch closures overlapping this calendar date
  const dayStart = `${dateStr} 00:00:00`;
  const dayEnd = `${dateStr} 23:59:59`;
  const closures = (await pool.request()
    .input('day_start', sql.VarChar(19), dayStart)
    .input('day_end', sql.VarChar(19), dayEnd)
    .query(`
      SELECT * FROM dbo.calendar_closures
      WHERE start_datetime <= CAST(@day_end AS DATETIME2(0))
        AND end_datetime >= CAST(@day_start AS DATETIME2(0))
      ORDER BY start_datetime
    `)).recordset;

  // Fetch active bookings on this date
  const bkReq = pool.request()
    .input('bdate', sql.VarChar(10), dateStr);
  let excludeSql = '';
  if (excludeBookingId != null) {
    bkReq.input('excl_id', sql.Int, Number(excludeBookingId));
    excludeSql = 'AND b.id <> @excl_id';
  }
  const bookings = (await bkReq.query(`
    SELECT
      b.id, b.booking_code, b.hall_id, b.start_time, b.end_time, b.prep_end_time,
      b.cycle_start_dt, b.cycle_end_dt, b.player_count, b.two_player_reason,
      b.status, b.source, b.price_snapshot, b.arrived_at, b.actual_start_at, b.actual_end_at,
      c.full_name AS customer_name, c.phone_normalized AS customer_phone
    FROM dbo.bookings b
    JOIN dbo.customers c ON c.id = b.customer_id
    WHERE b.booking_date = CAST(@bdate AS DATE)
      AND b.status IN ${ACTIVE_SLOT_STATUSES_SQL}
      ${excludeSql}
    ORDER BY b.start_time
  `)).recordset;

  const isToday = dateStr === nowParts.dateStr;
  const isPastDay = dateStr < nowParts.dateStr;

  const resultHalls = halls.map((hall) => {
    const hallClosures = closures
      .filter((cl) => cl.hall_id === null || cl.hall_id === hall.id)
      .map((cl) => ({
        id: cl.id,
        title_ar: cl.title_ar,
        closure_type: cl.closure_type,
        start_dt: formatSqlDateTime(cl.start_datetime),
        end_dt: formatSqlDateTime(cl.end_datetime),
      }));

    const hallBookings = bookings
      .filter((b) => b.hall_id === hall.id)
      .map((b) => ({
        ...b,
        start_time: formatSqlTime(b.start_time),
        end_time: formatSqlTime(b.end_time),
        prep_end_time: formatSqlTime(b.prep_end_time),
        cycle_start_dt: formatSqlDateTime(b.cycle_start_dt),
        cycle_end_dt: formatSqlDateTime(b.cycle_end_dt),
        arrived_at: formatSqlDateTime(b.arrived_at),
        actual_start_at: formatSqlDateTime(b.actual_start_at),
        actual_end_at: formatSqlDateTime(b.actual_end_at),
        price_snapshot: Number(b.price_snapshot),
      }));

    const slots = [];

    for (const shift of shifts) {
      const shStart = timeStrToMinutes(shift.start_time);
      const shEnd = timeStrToMinutes(shift.end_time);

      for (let t = shStart; t + cycleMin <= shEnd; t += cycleMin) {
        const expStart = t;
        const expEnd = t + sessionMin;
        const prepEnd = t + cycleMin;
        const startStr = minutesToTimeStr(expStart);
        const endStr = minutesToTimeStr(expEnd);
        const prepEndStr = minutesToTimeStr(prepEnd);
        const cycleStartDt = dateTimeFromParts(dateStr, startStr);
        const cycleEndDt = dateTimeFromParts(dateStr, prepEndStr);

        let available = true;
        let reason = null;
        let closureTitle = null;
        let bookedInfo = null;

        if (hall.live_status === 'out_of_service' && (isToday || includeAllSlots)) {
          available = false;
          reason = 'out_of_service';
        }

        if (isPastDay || (isToday && expStart <= nowParts.minutesOfDay)) {
          available = false;
          reason = 'past';
        }

        const matchedClosure = hallClosures.find((cl) =>
          rangesOverlap(cycleStartDt, cycleEndDt, cl.start_dt, cl.end_dt)
        );
        if (matchedClosure) {
          available = false;
          reason = 'closure';
          closureTitle = matchedClosure.title_ar;
        }

        const matchedBooking = hallBookings.find((bk) =>
          rangesOverlap(cycleStartDt, cycleEndDt, bk.cycle_start_dt, bk.cycle_end_dt)
        );
        if (matchedBooking) {
          available = false;
          reason = 'booked';
          bookedInfo = matchedBooking;
        }

        if (available || includeAllSlots) {
          slots.push({
            start_time: startStr,
            end_time: endStr,
            prep_end_time: prepEndStr,
            shift_name_ar: shift.shift_name_ar,
            experience_duration_min: sessionMin,
            prep_duration_min: prepMin,
            available,
            reason,
            closure_title: closureTitle,
            booking: includeAllSlots ? bookedInfo : undefined,
          });
        }
      }
    }

    // Notice: Never leak private customer data unless includeAllSlots (staff) is true!
    return {
      id: hall.id,
      code: hall.code,
      name_ar: hall.name_ar,
      experience_type: hall.experience_type,
      description_ar: hall.description_ar,
      live_status: hall.live_status,
      live_status_updated_at: formatSqlDateTime(hall.live_status_updated_at),
      price_1_player: settings.show_prices || includeAllSlots ? Number(hall.price_1_player) : null,
      price_2_players: settings.show_prices || includeAllSlots ? Number(hall.price_2_players) : null,
      closures: hallClosures,
      slots,
      available_count: slots.filter((s) => s.available).length,
      booked_count: hallBookings.length,
      // Include orphan/custom bookings that don't align with regenerated slots (so staff never misses a booking!)
      off_grid_bookings: includeAllSlots
        ? hallBookings.filter((bk) => !slots.some((sl) => sl.booking && sl.booking.id === bk.id))
        : undefined,
    };
  });

  return {
    date: dateStr,
    timezone: settings.timezone,
    show_prices: settings.show_prices,
    session_duration_minutes: sessionMin,
    prep_duration_minutes: prepMin,
    halls: resultHalls,
  };
}

module.exports = {
  getDailyHallSlots,
  rangesOverlap,
  ACTIVE_SLOT_STATUSES_SQL,
};
