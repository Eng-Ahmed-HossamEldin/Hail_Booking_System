const { sql, getPool } = require('../db/connection');
const { getSystemSettings } = require('./customerService');
const { getDailyHallSlots } = require('./calendarService');
const {
  getRiyadhParts,
  formatSqlDateTime,
  formatSqlTime,
  sqlDateTimeToEpochMinutes,
  timeStrToMinutes,
  dayOfWeekFromDateStr,
} = require('./timeService');

// Compute live estimated wait time per hall based on:
// - actual manual live hall status (available / busy / prep / out_of_service)
// - active in-progress/arrived bookings + prep duration
// - whether center is currently inside an active working shift!
async function getLiveHallsWaitStatus() {
  const pool = await getPool();
  const settings = await getSystemSettings();
  const nowParts = getRiyadhParts();
  const nowEpochMin = sqlDateTimeToEpochMinutes(nowParts.dateTimeSql);
  const dow = dayOfWeekFromDateStr(nowParts.dateStr);

  const halls = (await pool.request().query(`
    SELECT * FROM dbo.halls WHERE is_active = 1 ORDER BY sort_order, id
  `)).recordset;

  const shiftsToday = (await pool.request()
    .input('dow', sql.TinyInt, dow)
    .query('SELECT start_time, end_time FROM dbo.working_hours WHERE day_of_week = @dow AND is_active = 1 ORDER BY start_time')
  ).recordset;

  const isOpenNow = shiftsToday.some((s) => {
    const startMin = timeStrToMinutes(s.start_time);
    const endMin = timeStrToMinutes(s.end_time);
    return nowParts.minutesOfDay >= startMin && nowParts.minutesOfDay < endMin;
  });

  const todayBookings = (await pool.request()
    .input('bdate', sql.VarChar(10), nowParts.dateStr)
    .query(`
      SELECT id, hall_id, start_time, end_time, prep_end_time, cycle_start_dt, cycle_end_dt, status, actual_start_at
      FROM dbo.bookings
      WHERE booking_date = CAST(@bdate AS DATE)
        AND status IN ('confirmed', 'arrived', 'in_progress')
      ORDER BY start_time
    `)).recordset;

  const availability = await getDailyHallSlots(nowParts.dateStr);
  const availByHallId = new Map(availability.halls.map((h) => [h.id, h]));

  const sessionMin = Number(settings.session_duration_minutes);
  const prepMin = Number(settings.prep_duration_minutes);

  const items = halls.map((hall) => {
    const hBookings = todayBookings.filter((b) => b.hall_id === hall.id);
    const inProgress = hBookings.find((b) => b.status === 'in_progress');
    const nextSlot = availByHallId.get(hall.id)?.slots?.[0] || null;

    let waitMinutes = 0;
    let waitNote = 'جاهزة للحجز في أقرب موعد متاح';
    let outsideHours = false;

    if (hall.live_status === 'out_of_service') {
      waitMinutes = null;
      waitNote = 'القاعة خارج الخدمة حاليًا';
    } else if (hall.live_status === 'busy') {
      if (inProgress) {
        const endEpoch = inProgress.actual_start_at
          ? sqlDateTimeToEpochMinutes(inProgress.actual_start_at) + sessionMin + prepMin
          : sqlDateTimeToEpochMinutes(inProgress.cycle_end_dt);
        waitMinutes = Math.max(prepMin, endEpoch - nowEpochMin);
      } else {
        // Fallback when reception sets hall busy manually without active booking
        waitMinutes = Math.round(sessionMin / 2) + prepMin;
      }
      waitNote = `القاعة مشغولة حاليًا — الانتظار يشمل وقت التجهيز (${prepMin} د)`;
    } else if (hall.live_status === 'prep') {
      if (inProgress) {
        const endEpoch = sqlDateTimeToEpochMinutes(inProgress.cycle_end_dt);
        waitMinutes = Math.max(1, Math.min(prepMin, endEpoch - nowEpochMin));
      } else {
        waitMinutes = prepMin;
      }
      waitNote = 'جارٍ تجهيز القاعة للجلسة التالية';
    } else {
      // available right now — check if center is currently open!
      if (!isOpenNow) {
        outsideHours = true;
        waitMinutes = null;
        waitNote = nextSlot
          ? `خارج أوقات العمل الآن — يبدأ أقرب موعد متاح اليوم الساعة ${nextSlot.start_time}`
          : 'خارج أوقات العمل حاليًا — يمكنك الحجز مسبقًا ليوم آخر';
      } else if (nextSlot) {
        const diff = timeStrToMinutes(nextSlot.start_time) - nowParts.minutesOfDay;
        waitMinutes = diff > 0 ? diff : 0;
        waitNote = waitMinutes === 0
          ? 'متاحة الآن ولا يوجد تعارض قريب'
          : `أقرب موعد متاح للحجز يبدأ ${nextSlot.start_time}`;
      } else {
        waitMinutes = null;
        waitNote = 'لا توجد مواعيد متبقية متاحة اليوم';
      }
    }

    return {
      id: hall.id,
      code: hall.code,
      name_ar: hall.name_ar,
      experience_type: hall.experience_type,
      live_status: hall.live_status,
      display_status: outsideHours ? 'closed_now' : hall.live_status,
      outside_hours: outsideHours,
      live_status_updated_at: formatSqlDateTime(hall.live_status_updated_at),
      price_1_player: settings.show_prices ? Number(hall.price_1_player) : null,
      price_2_players: settings.show_prices ? Number(hall.price_2_players) : null,
      estimated_wait_minutes: waitMinutes,
      wait_note_ar: waitNote,
      next_available_slot: nextSlot ? {
        start_time: nextSlot.start_time,
        end_time: nextSlot.end_time,
      } : null,
      active_booking_time: inProgress ? {
        start_time: formatSqlTime(inProgress.start_time),
        end_time: formatSqlTime(inProgress.end_time),
      } : null,
    };
  });

  const validWaits = items.map((i) => i.estimated_wait_minutes).filter((v) => v !== null);
  const shortestWait = validWaits.length ? Math.min(...validWaits) : null;

  return {
    timezone: settings.timezone,
    last_updated_at: nowParts.dateTimeSql,
    is_open_now: isOpenNow,
    show_prices: settings.show_prices,
    session_duration_minutes: sessionMin,
    prep_duration_minutes: prepMin,
    shortest_wait_minutes: shortestWait,
    halls: items,
  };
}

module.exports = { getLiveHallsWaitStatus };
