const bcrypt = require('bcryptjs');
const { sql, getPool, closePool } = require('./connection');
const { todayInRiyadh, addDaysToDateStr, minutesToTimeStr, dateTimeFromParts } = require('../services/timeService');

async function seedDatabase() {
  const pool = await getPool();

  // 1. Seed Staff Users (2 Admin + 2 Reception — customers do NOT need accounts!)
  const demoStaff = [
    { full_name: 'فيصل الشمري', email: 'admin@hail-sim.sa', password: 'Admin@123', role: 'admin' },
    { full_name: 'نورة القحطاني', email: 'admin2@hail-sim.sa', password: 'Admin@456', role: 'admin' },
    { full_name: 'سارة العتيبي', email: 'reception@hail-sim.sa', password: 'Recep@123', role: 'reception' },
    { full_name: 'خالد المطيري', email: 'reception2@hail-sim.sa', password: 'Recep@456', role: 'reception' },
  ];

  let adminId;
  let receptionId;
  let createdStaffCount = 0;

  for (const s of demoStaff) {
    const existingUser = (await pool.request()
      .input('email', sql.NVarChar(180), s.email)
      .query('SELECT id, role FROM dbo.users WHERE LOWER(email) = LOWER(@email)')).recordset[0];

    let userId;
    if (existingUser) {
      userId = existingUser.id;
    } else {
      const hash = await bcrypt.hash(s.password, 10);
      const inserted = await pool.request()
        .input('full_name', sql.NVarChar(120), s.full_name)
        .input('email', sql.NVarChar(180), s.email)
        .input('password_hash', sql.NVarChar(255), hash)
        .input('role', sql.VarChar(20), s.role)
        .query(`
          INSERT INTO dbo.users (full_name, email, password_hash, role)
          OUTPUT INSERTED.id
          VALUES (@full_name, @email, @password_hash, @role)
        `);
      userId = inserted.recordset[0].id;
      createdStaffCount += 1;
    }

    if (!adminId && s.role === 'admin') adminId = userId;
    if (!receptionId && s.role === 'reception') receptionId = userId;
  }

  if (createdStaffCount > 0) {
    console.log(`[SEED] Created ${createdStaffCount} staff account(s).`);
  }

  // 2. Seed System Settings (singleton id=1)
  const settingsCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.system_settings')).recordset[0].cnt;
  if (settingsCount === 0) {
    await pool.request()
      .input('center_name', sql.NVarChar(150), 'مركز حائل لمحاكاة الصيد والرماية')
      .input('updated_by', sql.Int, adminId)
      .query(`
        INSERT INTO dbo.system_settings (
          id, center_name, timezone, session_duration_minutes, prep_duration_minutes,
          show_prices, require_email, require_age, require_id_document, updated_by
        )
        VALUES (1, @center_name, 'Asia/Riyadh', 50, 10, 1, 0, 0, 0, @updated_by)
      `);
    console.log('[SEED] Created default system settings (50 min + 10 min prep, Asia/Riyadh)');
  }

  // 3. Seed the 3 Independent Halls
  const hallsCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.halls')).recordset[0].cnt;
  if (hallsCount === 0) {
    const halls = [
      {
        code: 'HUNT-1',
        name_ar: 'قاعة الصيد 1',
        experience_type: 'hunting',
        description_ar: 'قاعة محاكاة صيد تفاعلية عالية الدقة بشاشة بانورامية ومؤثرات صوتية واقعية.',
        price_1_player: 160,
        price_2_players: 260,
        live_status: 'busy',
        sort_order: 1,
      },
      {
        code: 'HUNT-2',
        name_ar: 'قاعة الصيد 2',
        experience_type: 'hunting',
        description_ar: 'قاعة محاكاة صيد مجهزة لسيناريوهات البراري والطيور، مثالية للأفراد أو التحديات الثنائية.',
        price_1_player: 160,
        price_2_players: 260,
        live_status: 'available',
        sort_order: 2,
      },
      {
        code: 'SHOOT-1',
        name_ar: 'قاعة الرماية',
        experience_type: 'shooting',
        description_ar: 'قاعة محاكاة رماية تكتيكية ورياضية بأهداف متحركة وتقييم دقة فوري لكل لاعب.',
        price_1_player: 180,
        price_2_players: 290,
        live_status: 'prep',
        sort_order: 3,
      },
    ];

    for (const h of halls) {
      await pool.request()
        .input('code', sql.VarChar(40), h.code)
        .input('name_ar', sql.NVarChar(120), h.name_ar)
        .input('experience_type', sql.VarChar(20), h.experience_type)
        .input('description_ar', sql.NVarChar(400), h.description_ar)
        .input('price_1_player', sql.Decimal(10, 2), h.price_1_player)
        .input('price_2_players', sql.Decimal(10, 2), h.price_2_players)
        .input('live_status', sql.VarChar(25), h.live_status)
        .input('updated_by', sql.Int, receptionId)
        .input('sort_order', sql.Int, h.sort_order)
        .query(`
          INSERT INTO dbo.halls (
            code, name_ar, experience_type, description_ar,
            price_1_player, price_2_players, live_status, live_status_updated_by, sort_order
          )
          VALUES (
            @code, @name_ar, @experience_type, @description_ar,
            @price_1_player, @price_2_players, @live_status, @updated_by, @sort_order
          )
        `);
    }
    console.log('[SEED] Created 3 halls (قاعة الصيد 1، قاعة الصيد 2، قاعة الرماية)');
  }

  // 4. Seed Working Hours (multiple shifts per day!)
  const whCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.working_hours')).recordset[0].cnt;
  if (whCount === 0) {
    // Sun(0)..Thu(4): Morning 10:00-14:00 + Evening 16:00-23:00
    // Fri(5): Evening 15:00-23:00
    // Sat(6): Morning 10:00-14:00 + Evening 16:00-23:00
    const shifts = [];
    for (const dow of [0, 1, 2, 3, 4, 6]) {
      shifts.push({ dow, name: 'الفترة الصباحية', start: '10:00:00', end: '14:00:00' });
      shifts.push({ dow, name: 'الفترة المسائية', start: '16:00:00', end: '23:00:00' });
    }
    shifts.push({ dow: 5, name: 'الفترة المسائية (الجمعة)', start: '15:00:00', end: '23:00:00' });

    for (const s of shifts) {
      await pool.request()
        .input('dow', sql.TinyInt, s.dow)
        .input('name', sql.NVarChar(80), s.name)
        .input('start', sql.VarChar(8), s.start)
        .input('end', sql.VarChar(8), s.end)
        .query(`
          INSERT INTO dbo.working_hours (day_of_week, shift_name_ar, start_time, end_time, is_active)
          VALUES (@dow, @name, CAST(@start AS TIME(0)), CAST(@end AS TIME(0)), 1)
        `);
    }
    console.log('[SEED] Created multi-shift weekly working hours.');
  }

  const hallRows = (await pool.request().query('SELECT id, code, experience_type, price_1_player, price_2_players FROM dbo.halls ORDER BY sort_order')).recordset;
  const hunt1 = hallRows.find((h) => h.code === 'HUNT-1');
  const hunt2 = hallRows.find((h) => h.code === 'HUNT-2');
  const shoot1 = hallRows.find((h) => h.code === 'SHOOT-1');

  const today = todayInRiyadh();
  const yesterday = addDaysToDateStr(today, -1);
  const tomorrow = addDaysToDateStr(today, 1);
  const in3Days = addDaysToDateStr(today, 3);

  // 5. Seed Sample Calendar Closures (1 maintenance window on Hunting 2 + 1 future break)
  const ccCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.calendar_closures')).recordset[0].cnt;
  if (ccCount === 0) {
    await pool.request()
      .input('hall_id', sql.Int, hunt2.id)
      .input('type', sql.VarChar(25), 'maintenance')
      .input('title', sql.NVarChar(150), 'صيانة ومعايرة أجهزة العرض — قاعة الصيد 2')
      .input('start_dt', sql.VarChar(19), `${tomorrow} 10:00:00`)
      .input('end_dt', sql.VarChar(19), `${tomorrow} 12:00:00`)
      .input('notes', sql.NVarChar(400), 'فحص دوري لوحدة الاستشعار والبصريات.')
      .input('created_by', sql.Int, adminId)
      .query(`
        INSERT INTO dbo.calendar_closures (hall_id, closure_type, title_ar, start_datetime, end_datetime, notes, created_by)
        VALUES (@hall_id, @type, @title, CAST(@start_dt AS DATETIME2(0)), CAST(@end_dt AS DATETIME2(0)), @notes, @created_by)
      `);

    await pool.request()
      .input('hall_id', sql.Int, null)
      .input('type', sql.VarChar(25), 'break')
      .input('title', sql.NVarChar(150), 'فترة استراحة الفريق والتعقيم')
      .input('start_dt', sql.VarChar(19), `${in3Days} 19:00:00`)
      .input('end_dt', sql.VarChar(19), `${in3Days} 20:00:00`)
      .input('notes', sql.NVarChar(400), 'إغلاق مؤقت لجميع القاعات.')
      .input('created_by', sql.Int, adminId)
      .query(`
        INSERT INTO dbo.calendar_closures (hall_id, closure_type, title_ar, start_datetime, end_datetime, notes, created_by)
        VALUES (@hall_id, @type, @title, CAST(@start_dt AS DATETIME2(0)), CAST(@end_dt AS DATETIME2(0)), @notes, @created_by)
      `);
    console.log('[SEED] Created sample closures (maintenance & break).');
  }

  // 6. Seed Sample Customers & Bookings across statuses
  const custCount = (await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.customers')).recordset[0].cnt;
  if (custCount === 0) {
    const sampleCustomers = [
      {
        full_name: 'عبدالله العنزي',
        cc: '+966', local: '501234567', norm: '+966501234567',
        email: 'abdullah.alanazi@example.sa', age: 29,
        id_type: 'national_id', id_number: '1087654321',
        mkt: 1,
      },
      {
        full_name: 'خالد الحربي',
        cc: '+966', local: '559876543', norm: '+966559876543',
        email: 'khaled.harbi@example.sa', age: 34,
        id_type: 'national_id', id_number: '1076543210',
        mkt: 1,
      },
      {
        full_name: 'محمد السالم',
        cc: '+966', local: '543219876', norm: '+966543219876',
        email: 'm.salem@example.sa', age: 24,
        id_type: 'national_id', id_number: '1098712345',
        mkt: 0,
      },
      {
        full_name: 'أحمد حسن محمود',
        cc: '+20', local: '1004567890', norm: '+201004567890',
        email: 'ahmed.hassan@example.eg', age: 31,
        id_type: 'iqama', id_number: '2456789012',
        mkt: 1,
      },
      {
        full_name: 'عمر الدوسري',
        cc: '+966', local: '561112233', norm: '+966561112233',
        email: null, age: 22,
        id_type: 'passport', id_number: 'P9823412',
        mkt: 0,
      },
    ];

    const custIds = [];
    for (const c of sampleCustomers) {
      const r = await pool.request()
        .input('full_name', sql.NVarChar(150), c.full_name)
        .input('cc', sql.VarChar(8), c.cc)
        .input('local', sql.VarChar(20), c.local)
        .input('norm', sql.VarChar(25), c.norm)
        .input('email', sql.NVarChar(180), c.email)
        .input('age', sql.TinyInt, c.age)
        .input('id_type', sql.VarChar(20), c.id_type)
        .input('id_number', sql.NVarChar(40), c.id_number)
        .input('mkt', sql.Bit, c.mkt ? 1 : 0)
        .query(`
          INSERT INTO dbo.customers (
            full_name, phone_country_code, phone_local, phone_normalized,
            email, age, id_type, id_number, marketing_consent,
            marketing_consent_updated_at
          )
          OUTPUT INSERTED.id
          VALUES (
            @full_name, @cc, @local, @norm,
            @email, @age, @id_type, @id_number, @mkt,
            CASE WHEN @mkt = 1 THEN SYSDATETIME() ELSE NULL END
          )
        `);
      custIds.push(r.recordset[0].id);
    }

    const compactDate = (d) => d.replace(/-/g, '');
    const sampleBookings = [
      // Yesterday completed
      {
        code: `HL-${compactDate(yesterday)}-0001`,
        hall: hunt1, custId: custIds[0], date: yesterday, startMin: 17 * 60,
        players: 2, reason: 'سباق بين إخوة', status: 'completed', source: 'online',
        arrivedOffset: -10, started: true, ended: true,
      },
      {
        code: `HL-${compactDate(yesterday)}-0002`,
        hall: shoot1, custId: custIds[1], date: yesterday, startMin: 18 * 60,
        players: 1, reason: null, status: 'no_show', source: 'online',
      },
      // Today — diverse live operations statuses
      {
        code: `HL-${compactDate(today)}-0001`,
        hall: hunt1, custId: custIds[0], date: today, startMin: 16 * 60,
        players: 1, reason: null, status: 'completed', source: 'online',
        arrivedOffset: -8, started: true, ended: true,
      },
      {
        code: `HL-${compactDate(today)}-0002`,
        hall: hunt1, custId: custIds[1], date: today, startMin: 18 * 60,
        players: 2, reason: 'أصدقاء — تحدي نهاية الأسبوع', status: 'in_progress', source: 'walk_in',
        arrivedOffset: -5, started: true, ended: false,
      },
      {
        code: `HL-${compactDate(today)}-0003`,
        hall: hunt2, custId: custIds[2], date: today, startMin: 19 * 60,
        players: 1, reason: null, status: 'arrived', source: 'online',
        arrivedOffset: -7, started: false, ended: false,
      },
      {
        code: `HL-${compactDate(today)}-0004`,
        hall: shoot1, custId: custIds[3], date: today, startMin: 20 * 60,
        players: 2, reason: 'مناسبة عائلية — أخ وأخوه', status: 'confirmed', source: 'online',
      },
      {
        code: `HL-${compactDate(today)}-0005`,
        hall: hunt2, custId: custIds[4], date: today, startMin: 21 * 60,
        players: 1, reason: null, status: 'confirmed', source: 'online',
      },
      // Tomorrow (including one booking inside maintenance window for realistic impact alert demo!)
      {
        code: `HL-${compactDate(tomorrow)}-0001`,
        hall: hunt2, custId: custIds[3], date: tomorrow, startMin: 11 * 60,
        players: 1, reason: null, status: 'confirmed', source: 'online',
        createAlert: true,
      },
      {
        code: `HL-${compactDate(tomorrow)}-0002`,
        hall: shoot1, custId: custIds[0], date: tomorrow, startMin: 17 * 60,
        players: 1, reason: null, status: 'confirmed', source: 'online',
      },
    ];

    let alertBookingId = null;
    for (const b of sampleBookings) {
      const startTime = minutesToTimeStr(b.startMin);
      const endTime = minutesToTimeStr(b.startMin + 50);
      const prepEndTime = minutesToTimeStr(b.startMin + 60);
      const cycleStart = dateTimeFromParts(b.date, startTime);
      const cycleEnd = dateTimeFromParts(b.date, prepEndTime);
      const price = b.players === 2 ? Number(b.hall.price_2_players) : Number(b.hall.price_1_player);

      const arrivedAt = b.arrivedOffset != null ? dateTimeFromParts(b.date, minutesToTimeStr(b.startMin + b.arrivedOffset)) : null;
      const actualStartAt = b.started ? cycleStart : null;
      const actualEndAt = b.ended ? dateTimeFromParts(b.date, endTime) : null;

      const r = await pool.request()
        .input('code', sql.VarChar(30), b.code)
        .input('hall_id', sql.Int, b.hall.id)
        .input('customer_id', sql.Int, b.custId)
        .input('exp', sql.VarChar(20), b.hall.experience_type)
        .input('date', sql.VarChar(10), b.date)
        .input('start_time', sql.VarChar(8), `${startTime}:00`)
        .input('end_time', sql.VarChar(8), `${endTime}:00`)
        .input('prep_end_time', sql.VarChar(8), `${prepEndTime}:00`)
        .input('cycle_start', sql.VarChar(19), cycleStart)
        .input('cycle_end', sql.VarChar(19), cycleEnd)
        .input('players', sql.TinyInt, b.players)
        .input('reason', sql.NVarChar(200), b.reason)
        .input('price', sql.Decimal(10, 2), price)
        .input('source', sql.VarChar(20), b.source)
        .input('status', sql.VarChar(20), b.status)
        .input('arrived_at', sql.VarChar(19), arrivedAt)
        .input('actual_start_at', sql.VarChar(19), actualStartAt)
        .input('actual_end_at', sql.VarChar(19), actualEndAt)
        .input('created_by', sql.Int, b.source === 'walk_in' ? receptionId : null)
        .query(`
          INSERT INTO dbo.bookings (
            booking_code, hall_id, customer_id, experience_type,
            booking_date, start_time, end_time, prep_end_time,
            cycle_start_dt, cycle_end_dt, experience_duration_min, prep_duration_min,
            player_count, two_player_reason, price_snapshot, price_visible_at_booking,
            source, status, arrived_at, actual_start_at, actual_end_at, created_by
          )
          OUTPUT INSERTED.id
          VALUES (
            @code, @hall_id, @customer_id, @exp,
            CAST(@date AS DATE), CAST(@start_time AS TIME(0)), CAST(@end_time AS TIME(0)), CAST(@prep_end_time AS TIME(0)),
            CAST(@cycle_start AS DATETIME2(0)), CAST(@cycle_end AS DATETIME2(0)), 50, 10,
            @players, @reason, @price, 1,
            @source, @status,
            CAST(@arrived_at AS DATETIME2(0)), CAST(@actual_start_at AS DATETIME2(0)), CAST(@actual_end_at AS DATETIME2(0)),
            @created_by
          )
        `);
      if (b.createAlert) alertBookingId = r.recordset[0].id;
    }

    if (alertBookingId) {
      await pool.request()
        .input('booking_id', sql.Int, alertBookingId)
        .input('type', sql.VarChar(40), 'closure_conflict')
        .input('msg', sql.NVarChar(400), `تعارض صيانة: الحجز القائم في قاعة الصيد 2 يوم ${tomorrow} الساعة 11:00 يتقاطع مع فترة الصيانة (10:00 - 12:00). يرجى التواصل مع العميل لإعادة الجدولة يدويًا — لم يُلغَ الحجز تلقائيًا.`)
        .query(`
          INSERT INTO dbo.impact_alerts (booking_id, alert_type, message_ar)
          VALUES (@booking_id, @type, @msg)
        `);
    }

    // Initial Audit Log entry
    await pool.request()
      .input('actor_user_id', sql.Int, adminId)
      .input('actor_name', sql.NVarChar(120), 'فيصل الشمري')
      .input('actor_role', sql.VarChar(30), 'admin')
      .input('action', sql.VarChar(60), 'SYSTEM_SEED')
      .input('entity_type', sql.VarChar(40), 'system')
      .input('entity_id', sql.VarChar(60), '1')
      .input('summary', sql.NVarChar(400), 'تهيئة البيانات التجريبية الأولية (القاعات، جدول العمل، العملاء، والحجوزات النموذجية).')
      .query(`
        INSERT INTO dbo.audit_logs (actor_user_id, actor_name, actor_role, action, entity_type, entity_id, summary_ar)
        VALUES (@actor_user_id, @actor_name, @actor_role, @action, @entity_type, @entity_id, @summary)
      `);

    console.log('[SEED] Created 5 customers, 9 bookings, 1 impact alert, and audit log.');
  }
}

if (require.main === module) {
  seedDatabase()
    .then(() => closePool())
    .catch(async (err) => {
      console.error('[SEED FAILED]', err);
      await closePool();
      process.exit(1);
    });
}

module.exports = { seedDatabase };
