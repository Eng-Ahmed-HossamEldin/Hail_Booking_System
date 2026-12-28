const { sql, getPool } = require('../db/connection');
const { nowSqlInRiyadh, formatSqlDate, formatSqlTime, formatSqlDateTime } = require('./timeService');
const { validateCustomerInput, csvCell } = require('../utils/validators');
const { NotFoundError, ConflictError } = require('../utils/http');

async function getSystemSettings(transaction = null) {
  const poolOrTx = transaction || (await getPool());
  const request = transaction ? new sql.Request(transaction) : poolOrTx.request();
  const row = (await request.query('SELECT * FROM dbo.system_settings WHERE id = 1')).recordset[0];
  if (!row) {
    return {
      center_name: 'مركز حائل لمحاكاة الصيد والرماية',
      timezone: 'Asia/Riyadh',
      session_duration_minutes: 50,
      prep_duration_minutes: 10,
      show_prices: true,
      require_email: false,
      require_age: false,
      require_id_document: false,
    };
  }
  return {
    ...row,
    show_prices: Boolean(row.show_prices),
    require_email: Boolean(row.require_email),
    require_age: Boolean(row.require_age),
    require_id_document: Boolean(row.require_id_document),
  };
}

// Upsert customer linked by normalized phone number inside an active transaction (or pool)
async function upsertCustomerByPhone(data, transaction = null) {
  const poolOrTx = transaction || (await getPool());
  const findReq = transaction ? new sql.Request(transaction) : poolOrTx.request();
  const existing = (await findReq
    .input('phone_normalized', sql.VarChar(25), data.phoneNormalized)
    .query('SELECT * FROM dbo.customers WITH (UPDLOCK, HOLDLOCK) WHERE phone_normalized = @phone_normalized')
  ).recordset[0];

  const nowStr = nowSqlInRiyadh();

  if (existing) {
    const updReq = transaction ? new sql.Request(transaction) : poolOrTx.request();
    const consentChanged = Boolean(existing.marketing_consent) !== Boolean(data.marketingConsent);
    const updated = (await updReq
      .input('id', sql.Int, existing.id)
      .input('full_name', sql.NVarChar(150), data.fullName)
      .input('email', sql.NVarChar(180), data.email ?? existing.email)
      .input('age', sql.TinyInt, data.age ?? existing.age)
      .input('id_type', sql.VarChar(20), data.idType ?? existing.id_type)
      .input('id_number', sql.NVarChar(40), data.idNumber ?? existing.id_number)
      .input('marketing_consent', sql.Bit, data.marketingConsent ? 1 : 0)
      .input('consent_at', sql.VarChar(19), consentChanged ? nowStr : formatSqlDateTime(existing.marketing_consent_updated_at))
      .input('updated_at', sql.VarChar(19), nowStr)
      .query(`
        UPDATE dbo.customers
        SET full_name = @full_name,
            email = @email,
            age = @age,
            id_type = @id_type,
            id_number = @id_number,
            marketing_consent = @marketing_consent,
            marketing_consent_updated_at = CAST(@consent_at AS DATETIME2(0)),
            updated_at = CAST(@updated_at AS DATETIME2(0))
        OUTPUT INSERTED.*
        WHERE id = @id
      `)).recordset[0];
    return updated;
  }

  const insReq = transaction ? new sql.Request(transaction) : poolOrTx.request();
  const inserted = (await insReq
    .input('full_name', sql.NVarChar(150), data.fullName)
    .input('cc', sql.VarChar(8), data.phoneCountryCode)
    .input('local', sql.VarChar(20), data.phoneLocal)
    .input('norm', sql.VarChar(25), data.phoneNormalized)
    .input('email', sql.NVarChar(180), data.email)
    .input('age', sql.TinyInt, data.age)
    .input('id_type', sql.VarChar(20), data.idType)
    .input('id_number', sql.NVarChar(40), data.idNumber)
    .input('marketing_consent', sql.Bit, data.marketingConsent ? 1 : 0)
    .input('now_dt', sql.VarChar(19), nowStr)
    .query(`
      INSERT INTO dbo.customers (
        full_name, phone_country_code, phone_local, phone_normalized,
        email, age, id_type, id_number, marketing_consent,
        marketing_consent_updated_at, created_at, updated_at
      )
      OUTPUT INSERTED.*
      VALUES (
        @full_name, @cc, @local, @norm,
        @email, @age, @id_type, @id_number, @marketing_consent,
        CASE WHEN @marketing_consent = 1 THEN CAST(@now_dt AS DATETIME2(0)) ELSE NULL END,
        CAST(@now_dt AS DATETIME2(0)), CAST(@now_dt AS DATETIME2(0))
      )
    `)).recordset[0];
  return inserted;
}

async function listCustomers({ search = '', experience = '', consent = '', lastVisitFrom = '', lastVisitTo = '' } = {}) {
  const pool = await getPool();
  const req = pool.request();
  const where = ['1 = 1'];

  if (search && search.trim()) {
    req.input('q', sql.NVarChar(180), `%${search.trim()}%`);
    where.push(`(
      c.full_name LIKE @q
      OR c.phone_normalized LIKE @q
      OR c.phone_local LIKE @q
      OR c.email LIKE @q
      OR EXISTS (SELECT 1 FROM dbo.bookings bs WHERE bs.customer_id = c.id AND bs.booking_code LIKE @q)
    )`);
  }

  if (experience === 'hunting' || experience === 'shooting') {
    req.input('exp', sql.VarChar(20), experience);
    where.push('EXISTS (SELECT 1 FROM dbo.bookings be WHERE be.customer_id = c.id AND be.experience_type = @exp)');
  }

  if (consent === 'true' || consent === '1') {
    where.push('c.marketing_consent = 1');
  } else if (consent === 'false' || consent === '0') {
    where.push('c.marketing_consent = 0');
  }

  const havingParts = [];
  if (lastVisitFrom) {
    req.input('lv_from', sql.VarChar(10), lastVisitFrom);
    havingParts.push('MAX(b.booking_date) >= CAST(@lv_from AS DATE)');
  }
  if (lastVisitTo) {
    req.input('lv_to', sql.VarChar(10), lastVisitTo);
    havingParts.push('MAX(b.booking_date) <= CAST(@lv_to AS DATE)');
  }

  const havingSql = havingParts.length ? `HAVING ${havingParts.join(' AND ')}` : '';

  const rows = (await req.query(`
    SELECT
      c.id,
      c.full_name,
      c.phone_country_code,
      c.phone_local,
      c.phone_normalized,
      c.email,
      c.age,
      c.id_type,
      c.id_number,
      c.marketing_consent,
      c.marketing_consent_updated_at,
      c.notes,
      c.created_at,
      c.updated_at,
      COUNT(b.id) AS total_bookings,
      SUM(CASE WHEN b.status IN ('arrived', 'in_progress', 'completed') THEN 1 ELSE 0 END) AS attended_count,
      MAX(b.booking_date) AS last_visit_date,
      STRING_AGG(CASE WHEN b.experience_type = 'hunting' THEN N'صيد' ELSE N'رماية' END, ',') AS raw_experiences
    FROM dbo.customers c
    LEFT JOIN dbo.bookings b ON b.customer_id = c.id
    WHERE ${where.join(' AND ')}
    GROUP BY
      c.id, c.full_name, c.phone_country_code, c.phone_local, c.phone_normalized,
      c.email, c.age, c.id_type, c.id_number, c.marketing_consent,
      c.marketing_consent_updated_at, c.notes, c.created_at, c.updated_at
    ${havingSql}
    ORDER BY COALESCE(MAX(b.booking_date), CAST('1900-01-01' AS DATE)) DESC, c.id DESC
  `)).recordset;

  return rows.map((r) => {
    const expSet = new Set((r.raw_experiences || '').split(',').filter(Boolean));
    return {
      id: r.id,
      full_name: r.full_name,
      phone_country_code: r.phone_country_code,
      phone_local: r.phone_local,
      phone_normalized: r.phone_normalized,
      email: r.email,
      age: r.age,
      id_type: r.id_type,
      id_number: r.id_number,
      marketing_consent: Boolean(r.marketing_consent),
      marketing_consent_updated_at: formatSqlDateTime(r.marketing_consent_updated_at),
      notes: r.notes,
      created_at: formatSqlDateTime(r.created_at),
      updated_at: formatSqlDateTime(r.updated_at),
      total_bookings: r.total_bookings || 0,
      attended_count: r.attended_count || 0,
      last_visit_date: formatSqlDate(r.last_visit_date),
      experiences: Array.from(expSet),
    };
  });
}

async function getCustomerProfile(customerId) {
  const pool = await getPool();
  const c = (await pool.request()
    .input('id', sql.Int, Number(customerId))
    .query('SELECT * FROM dbo.customers WHERE id = @id')).recordset[0];
  if (!c) throw new NotFoundError('ملف العميل غير موجود.');

  const bookings = (await pool.request()
    .input('id', sql.Int, Number(customerId))
    .query(`
      SELECT b.*, h.name_ar AS hall_name
      FROM dbo.bookings b
      JOIN dbo.halls h ON h.id = b.hall_id
      WHERE b.customer_id = @id
      ORDER BY b.booking_date DESC, b.start_time DESC
    `)).recordset;

  return {
    customer: {
      ...c,
      marketing_consent: Boolean(c.marketing_consent),
      marketing_consent_updated_at: formatSqlDateTime(c.marketing_consent_updated_at),
      created_at: formatSqlDateTime(c.created_at),
      updated_at: formatSqlDateTime(c.updated_at),
    },
    bookings: bookings.map((b) => ({
      id: b.id,
      booking_code: b.booking_code,
      hall_id: b.hall_id,
      hall_name: b.hall_name,
      experience_type: b.experience_type,
      booking_date: formatSqlDate(b.booking_date),
      start_time: formatSqlTime(b.start_time),
      end_time: formatSqlTime(b.end_time),
      player_count: b.player_count,
      price_snapshot: Number(b.price_snapshot),
      source: b.source,
      status: b.status,
      arrived_at: formatSqlDateTime(b.arrived_at),
      actual_start_at: formatSqlDateTime(b.actual_start_at),
      actual_end_at: formatSqlDateTime(b.actual_end_at),
    })),
  };
}

async function updateCustomer(customerId, body) {
  const pool = await getPool();
  const settings = await getSystemSettings();
  const existing = (await pool.request()
    .input('id', sql.Int, Number(customerId))
    .query('SELECT * FROM dbo.customers WHERE id = @id')).recordset[0];
  if (!existing) throw new NotFoundError('ملف العميل غير موجود.');

  const cleaned = validateCustomerInput(body, settings, { skipRequiredToggles: true });

  // Prevent phone collision with a different customer profile
  if (cleaned.phoneNormalized !== existing.phone_normalized) {
    const dup = (await pool.request()
      .input('norm', sql.VarChar(25), cleaned.phoneNormalized)
      .input('id', sql.Int, Number(customerId))
      .query('SELECT id FROM dbo.customers WHERE phone_normalized = @norm AND id <> @id')).recordset[0];
    if (dup) {
      throw new ConflictError('رقم الهاتف مستخدم بالفعل لملف عميل آخر.');
    }
  }

  const nowStr = nowSqlInRiyadh();
  const consentChanged = Boolean(existing.marketing_consent) !== cleaned.marketingConsent;

  const updated = (await pool.request()
    .input('id', sql.Int, Number(customerId))
    .input('full_name', sql.NVarChar(150), cleaned.fullName)
    .input('cc', sql.VarChar(8), cleaned.phoneCountryCode)
    .input('local', sql.VarChar(20), cleaned.phoneLocal)
    .input('norm', sql.VarChar(25), cleaned.phoneNormalized)
    .input('email', sql.NVarChar(180), cleaned.email)
    .input('age', sql.TinyInt, cleaned.age)
    .input('id_type', sql.VarChar(20), cleaned.idType)
    .input('id_number', sql.NVarChar(40), cleaned.idNumber)
    .input('marketing_consent', sql.Bit, cleaned.marketingConsent ? 1 : 0)
    .input('consent_at', sql.VarChar(19), consentChanged ? nowStr : formatSqlDateTime(existing.marketing_consent_updated_at))
    .input('notes', sql.NVarChar(500), body.notes != null ? String(body.notes).trim().slice(0, 500) : existing.notes)
    .input('updated_at', sql.VarChar(19), nowStr)
    .query(`
      UPDATE dbo.customers
      SET full_name = @full_name,
          phone_country_code = @cc,
          phone_local = @local,
          phone_normalized = @norm,
          email = @email,
          age = @age,
          id_type = @id_type,
          id_number = @id_number,
          marketing_consent = @marketing_consent,
          marketing_consent_updated_at = CAST(@consent_at AS DATETIME2(0)),
          notes = @notes,
          updated_at = CAST(@updated_at AS DATETIME2(0))
      OUTPUT INSERTED.*
      WHERE id = @id
    `)).recordset[0];

  return {
    before: existing,
    after: updated,
  };
}

// CRITICAL PRIVACY RULE: Export ONLY consented customers & NEVER include id_type / id_number!
async function exportMarketingCsv() {
  const rows = await listCustomers({ consent: 'true' });
  const headers = [
    'الاسم الكامل',
    'مفتاح الدولة',
    'رقم الهاتف',
    'الرقم الكامل',
    'البريد الإلكتروني',
    'التجارب المحجوزة',
    'آخر زيارة',
    'عدد الحجوزات',
    'تاريخ الموافقة التسويقية',
  ];

  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([
      r.full_name,
      r.phone_country_code,
      r.phone_local,
      r.phone_normalized,
      r.email || '',
      r.experiences.join(' / '),
      r.last_visit_date || '',
      r.total_bookings,
      r.marketing_consent_updated_at || '',
    ].map(csvCell).join(','));
  }

  // UTF-8 BOM so Microsoft Excel renders Arabic text cleanly!
  return {
    csv: '\uFEFF' + lines.join('\r\n'),
    count: rows.length,
  };
}

module.exports = {
  getSystemSettings,
  upsertCustomerByPhone,
  listCustomers,
  getCustomerProfile,
  updateCustomer,
  exportMarketingCsv,
};
