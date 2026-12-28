const express = require('express');
const { asyncHandler, ValidationError } = require('../utils/http');
const { getSystemSettings } = require('../services/customerService');
const { getDailyHallSlots } = require('../services/calendarService');
const { getLiveHallsWaitStatus } = require('../services/waitService');
const { createBooking, publicLookupBooking } = require('../services/bookingService');
const { todayInRiyadh, getRiyadhParts } = require('../services/timeService');

const router = express.Router();

// Public configuration (NEVER leaks private customer/staff data!)
router.get('/config', asyncHandler(async (req, res) => {
  const settings = await getSystemSettings();
  const nowParts = getRiyadhParts();
  res.json({
    center_name: settings.center_name,
    timezone: settings.timezone,
    today: nowParts.dateStr,
    now_time: nowParts.timeStr,
    session_duration_minutes: Number(settings.session_duration_minutes),
    prep_duration_minutes: Number(settings.prep_duration_minutes),
    show_prices: Boolean(settings.show_prices),
    require_email: Boolean(settings.require_email),
    require_age: Boolean(settings.require_age),
    require_id_document: Boolean(settings.require_id_document),
    payment_note_ar: 'الدفع في المقر عند الوصول — لا يوجد دفع إلكتروني.',
  });
}));

// Live hall status & estimated wait time board (anonymized!)
router.get('/live-status', asyncHandler(async (req, res) => {
  const data = await getLiveHallsWaitStatus();
  res.json(data);
}));

// Available slots for a given date & optional experience type (anonymized!)
router.get('/availability', asyncHandler(async (req, res) => {
  const date = req.query.date || todayInRiyadh();
  const exp = req.query.experience || null;
  if (exp && exp !== 'hunting' && exp !== 'shooting') {
    throw new ValidationError('نوع التجربة يجب أن يكون صيد أو رماية.');
  }
  const data = await getDailyHallSlots(date, {
    experienceType: exp,
    includeAllSlots: false,
  });
  res.json(data);
}));

// Create online booking (no account required, atomic concurrency lock in SQL Server!)
router.post('/bookings', asyncHandler(async (req, res) => {
  const confirmation = await createBooking(req.body, { source: 'online', actor: null });
  res.status(201).json({ booking: confirmation });
}));

// Public booking lookup requires BOTH booking code AND phone number
router.post('/bookings/lookup', asyncHandler(async (req, res) => {
  const { booking_code, phone_country_code, phone_local } = req.body || {};
  const booking = await publicLookupBooking(booking_code, phone_country_code, phone_local);
  res.json({ booking });
}));

module.exports = router;
