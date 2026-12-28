const assert = require('assert');
const { createApp } = require('../app');
const { initSchema } = require('../db/init');
const { seedDatabase } = require('../db/seed');
const { closePool, sql, getPool } = require('../db/connection');
const { addDaysToDateStr, todayInRiyadh } = require('../services/timeService');

function makeClient(baseUrl) {
  let cookie = '';
  return async function req(path, { method = 'GET', body = undefined } = {}) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
}

async function runVerification() {
  await initSchema({ reset: true });
  await seedDatabase();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const results = [];

  function pass(name, detail = '') {
    console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
    results.push({ name, ok: true, detail });
  }

  try {
    const anon = makeClient(baseUrl);
    const recep = makeClient(baseUrl);
    const admin = makeClient(baseUrl);

    // 1. Health & Public Config (no private data leakage)
    const health = await anon('/api/health');
    assert.strictEqual(health.status, 200);
    const cfg = await anon('/api/public/config');
    assert.strictEqual(cfg.status, 200);
    assert.strictEqual(cfg.data.timezone, 'Asia/Riyadh');
    assert.strictEqual(cfg.data.session_duration_minutes, 50);
    assert.strictEqual(cfg.data.prep_duration_minutes, 10);
    assert.strictEqual(cfg.data.show_prices, true);
    pass('Public config & Asia/Riyadh timezone + 50m/10m cycle');

    // 2. Public endpoints must block staff/private data
    const unauthOps = await anon('/api/ops/customers');
    assert.strictEqual(unauthOps.status, 401);
    const unauthAdmin = await anon('/api/admin/audit-logs');
    assert.strictEqual(unauthAdmin.status, 401);
    const live = await anon('/api/public/live-status');
    assert.strictEqual(live.status, 200);
    assert.ok(!JSON.stringify(live.data).includes('501234567'), 'Live status leaked phone!');
    assert.ok(!JSON.stringify(live.data).includes('1087654321'), 'Live status leaked national ID!');
    pass('Public endpoints protect customer PII');

    // 3. Availability rules (no slot extends past shift end + prep blocked)
    const targetDate = addDaysToDateStr(todayInRiyadh(), 5);
    const avail = await anon(`/api/public/availability?date=${targetDate}&experience=hunting`);
    assert.strictEqual(avail.status, 200);
    assert.strictEqual(avail.data.halls.length, 2); // Hunting 1 & 2
    const hunt1 = avail.data.halls[0];
    const lastSlot = hunt1.slots[hunt1.slots.length - 1];
    assert.ok(lastSlot, 'Should have generated slots');
    // Evening shift ends at 23:00, so last 50+10 cycle starts at 22:00 and prep ends at 23:00
    assert.strictEqual(lastSlot.start_time, '22:00');
    assert.strictEqual(lastSlot.end_time, '22:50');
    assert.strictEqual(lastSlot.prep_end_time, '23:00');
    pass('Slot generation respects shifts & 10-min prep boundary', `last slot ${lastSlot.start_time}-${lastSlot.end_time} (prep till ${lastSlot.prep_end_time})`);

    // 4. CRITICAL: Simultaneous Double-Booking Concurrency Test!
    const testSlot = hunt1.slots[0].start_time;
    const payloadA = {
      hall_id: hunt1.id,
      booking_date: targetDate,
      start_time: testSlot,
      player_count: 1,
      customer: {
        full_name: 'عميل متزامن أ',
        phone_country_code: '+966',
        phone_local: '511111111',
        marketing_consent: false,
      },
    };
    const payloadB = {
      hall_id: hunt1.id,
      booking_date: targetDate,
      start_time: testSlot,
      player_count: 2,
      confirm_known_together: true,
      two_player_reason: 'إخوة',
      customer: {
        full_name: 'عميل متزامن ب',
        phone_country_code: '+966',
        phone_local: '522222222',
        marketing_consent: false,
      },
    };

    const [resA, resB] = await Promise.all([
      makeClient(baseUrl)('/api/public/bookings', { method: 'POST', body: payloadA }),
      makeClient(baseUrl)('/api/public/bookings', { method: 'POST', body: payloadB }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    assert.deepStrictEqual(statuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(statuses)}`);
    const winner = resA.status === 201 ? resA.data.booking : resB.data.booking;
    const winnerPhone = resA.status === 201 ? '511111111' : '522222222';
    pass('Simultaneous double-booking race condition prevented', `winner=${winner.booking_code}, loser=409`);

    // Confirm exclusive hall slot disappeared from public availability immediately
    const availAfter = await anon(`/api/public/availability?date=${targetDate}&experience=hunting`);
    const hunt1After = availAfter.data.halls.find((h) => h.id === hunt1.id);
    assert.ok(!hunt1After.slots.some((s) => s.start_time === testSlot), 'Booked slot must disappear!');
    pass('Hall exclusivity: booked slot removed even for 1 player');

    // 5. Public Booking Lookup requires matching code + phone
    const badLookup = await anon('/api/public/bookings/lookup', {
      method: 'POST',
      body: { booking_code: winner.booking_code, phone_country_code: '+966', phone_local: '599999999' },
    });
    assert.strictEqual(badLookup.status, 404);
    const goodLookup = await anon('/api/public/bookings/lookup', {
      method: 'POST',
      body: { booking_code: winner.booking_code, phone_country_code: '+966', phone_local: winnerPhone },
    });
    assert.strictEqual(goodLookup.status, 200);
    assert.strictEqual(goodLookup.data.booking.payment_method_label, 'الدفع في المقر عند الوصول');
    pass('Secure booking lookup requires matching code + phone & shows pay-on-arrival');

    // 6. Staff Login & Strict RBAC Separation
    const rLogin = await recep('/api/auth/login', { method: 'POST', body: { email: 'reception@hail-sim.sa', password: 'Recep@123' } });
    assert.strictEqual(rLogin.status, 200);
    assert.strictEqual((await recep('/api/admin/settings')).status, 403);
    assert.strictEqual((await recep('/api/admin/customers/export-marketing')).status, 403);
    assert.strictEqual((await recep('/api/admin/backups')).status, 403);
    pass('RBAC separation: Reception blocked (403) from Admin endpoints');

    // 7. Booking lifecycle: confirmed -> arrived -> in_progress -> completed
    const s1 = await recep(`/api/ops/bookings/${winner.id}/status`, { method: 'PATCH', body: { status: 'arrived' } });
    assert.strictEqual(s1.status, 200);
    assert.ok(s1.data.booking.arrived_at);
    const s2 = await recep(`/api/ops/bookings/${winner.id}/status`, { method: 'PATCH', body: { status: 'in_progress' } });
    assert.strictEqual(s2.status, 200);
    assert.ok(s2.data.booking.actual_start_at);
    const s3 = await recep(`/api/ops/bookings/${winner.id}/status`, { method: 'PATCH', body: { status: 'completed' } });
    assert.strictEqual(s3.status, 200);
    assert.ok(s3.data.booking.actual_end_at);
    pass('Arrival / actual start / actual end tracked independently');

    // 8. Admin Login, Price Visibility Toggle & Impact Alert on Closure
    const aLogin = await admin('/api/auth/login', { method: 'POST', body: { email: 'admin@hail-sim.sa', password: 'Admin@123' } });
    assert.strictEqual(aLogin.status, 200);

    await admin('/api/admin/settings', { method: 'PUT', body: { show_prices: false } });
    const cfgHidden = await anon('/api/public/config');
    assert.strictEqual(cfgHidden.data.show_prices, false);
    const availHidden = await anon(`/api/public/availability?date=${targetDate}&experience=hunting`);
    assert.strictEqual(availHidden.data.halls[0].price_1_player, null);
    // Re-enable prices
    await admin('/api/admin/settings', { method: 'PUT', body: { show_prices: true } });
    pass('Admin price visibility toggle hides/shows prices publicly');

    // Create a booking and then add a closure overlapping it -> must trigger impact alert, NOT cancel!
    const testSlot2 = hunt1After.slots[0].start_time;
    const b2 = await anon('/api/public/bookings', {
      method: 'POST',
      body: {
        hall_id: hunt1.id,
        booking_date: targetDate,
        start_time: testSlot2,
        player_count: 1,
        customer: { full_name: 'عميل تنبيه', phone_country_code: '+966', phone_local: '533333333', marketing_consent: false },
      },
    });
    assert.strictEqual(b2.status, 201);
    const cl = await admin('/api/admin/closures', {
      method: 'POST',
      body: {
        hall_id: hunt1.id,
        closure_type: 'maintenance',
        title_ar: 'صيانة اختبارية',
        start_datetime: `${targetDate} ${testSlot2}:00`,
        end_datetime: `${targetDate} 23:00:00`,
      },
    });
    assert.strictEqual(cl.status, 201);
    assert.ok(cl.data.alerts_created >= 1, 'Expected impact alert for overlapping booking!');
    const stillActive = await recep(`/api/ops/bookings?search=${b2.data.booking.booking_code}`);
    assert.strictEqual(stillActive.data.bookings[0].status, 'confirmed', 'System must NEVER silently cancel!');
    pass('Closure triggers staff impact alert without silently cancelling booking');

    // 9. Marketing CSV Export excludes non-consented customers AND NEVER includes national ID!
    const exportRes = await admin('/api/admin/customers/export-marketing');
    assert.strictEqual(exportRes.status, 200);
    const csv = exportRes.data;
    assert.ok(csv.includes('501234567'), 'Consented customer missing from export!');
    assert.ok(!csv.includes('533333333'), 'Non-consented customer leaked into export!');
    assert.ok(!csv.includes('1087654321'), 'National ID leaked into marketing export!');
    assert.ok(!csv.includes('2456789012'), 'Iqama number leaked into marketing export!');
    assert.ok(!csv.includes('P9823412'), 'Passport number leaked into marketing export!');
    pass('Marketing export includes ONLY consented customers & ZERO ID numbers');

    // 10. Backup creation test
    const bk = await admin('/api/admin/backups', { method: 'POST', body: { mode: 'json_snapshot' } });
    assert.strictEqual(bk.status, 201);
    assert.ok(bk.data.backup.file_name.endsWith('.json'));
    pass('Backup snapshot created in SQL Server + disk', bk.data.backup.file_name);

    // 11. Verify fresh seed reset for demo cleanliness
    await initSchema({ reset: true });
    await seedDatabase();
    pass('Database cleanly re-seeded with demo data');

    console.log(`\nALL ${results.length} VERIFICATION CHECKS PASSED!`);
  } finally {
    server.close();
    await closePool();
  }
}

runVerification().catch(async (err) => {
  console.error('\n[VERIFICATION FAILED]', err);
  await closePool();
  process.exit(1);
});
