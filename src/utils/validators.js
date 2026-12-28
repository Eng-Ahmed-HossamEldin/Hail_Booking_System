const { ValidationError } = require('./http');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const COUNTRY_CODE_RE = /^\+[1-9]\d{0,3}$/;
const ID_TYPES = new Set(['national_id', 'iqama', 'passport']);

function cleanStr(val) {
  return val == null ? '' : String(val).trim();
}

function validateDateStr(val, label = 'التاريخ') {
  const s = cleanStr(val);
  if (!DATE_RE.test(s)) throw new ValidationError(`صيغة ${label} غير صحيحة (YYYY-MM-DD).`);
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new ValidationError(`${label} غير صالح.`);
  }
  return s;
}

function validateTimeStr(val, label = 'الوقت') {
  const s = cleanStr(val);
  if (!TIME_RE.test(s)) throw new ValidationError(`صيغة ${label} غير صحيحة (HH:mm).`);
  const [h, m] = s.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new ValidationError(`${label} خارج النطاق الصحيح.`);
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function normalizePhone(countryCodeRaw, localRaw) {
  const cc = cleanStr(countryCodeRaw || '+966').replace(/\s+/g, '');
  if (!COUNTRY_CODE_RE.test(cc)) {
    throw new ValidationError('مفتاح الدولة غير صحيح (مثال: ‎+966 أو ‎+20).');
  }
  let digits = cleanStr(localRaw).replace(/[^\d]/g, '');
  // Strip leading zeros for consistent normalization (e.g. 0501234567 -> 501234567)
  digits = digits.replace(/^0+/, '');
  if (digits.length < 7 || digits.length > 13) {
    throw new ValidationError('يرجى إدخال رقم هاتف صحيح بدون مسافات زائدة (7 إلى 13 رقمًا).');
  }
  if (cc === '+966' && (digits.length !== 9 || !digits.startsWith('5'))) {
    throw new ValidationError('رقم الجوال السعودي يجب أن يتكون من 9 أرقام تبدأ بـ 5 (مثال: 501234567).');
  }
  return {
    countryCode: cc,
    localNumber: digits,
    normalized: `${cc}${digits}`,
  };
}

function validateCustomerInput(input, settings, { skipRequiredToggles = false } = {}) {
  const fullName = cleanStr(input.full_name ?? input.fullName);
  if (fullName.length < 2) {
    throw new ValidationError('الاسم الكامل إلزامي (حرفان على الأقل).');
  }
  if (fullName.length > 150) {
    throw new ValidationError('الاسم الكامل طويل جدًا.');
  }

  const phone = normalizePhone(
    input.phone_country_code ?? input.phoneCountryCode,
    input.phone_local ?? input.phoneLocal
  );

  const email = cleanStr(input.email);
  if (!skipRequiredToggles && settings.require_email && !email) {
    throw new ValidationError('البريد الإلكتروني مطلوب حسب إعدادات المركز الحالية.');
  }
  if (email && !EMAIL_RE.test(email)) {
    throw new ValidationError('صيغة البريد الإلكتروني غير صحيحة.');
  }

  const ageRaw = input.age;
  let age = null;
  if (ageRaw !== undefined && ageRaw !== null && cleanStr(ageRaw) !== '') {
    age = Number(ageRaw);
    if (!Number.isInteger(age) || age < 5 || age > 120) {
      throw new ValidationError('السن يجب أن يكون رقمًا صحيحًا بين 5 و 120.');
    }
  } else if (!skipRequiredToggles && settings.require_age) {
    throw new ValidationError('حقل السن مطلوب حسب إعدادات المركز الحالية.');
  }

  const idTypeRaw = cleanStr(input.id_type ?? input.idType);
  const idNumberRaw = cleanStr(input.id_number ?? input.idNumber);
  let idType = null;
  let idNumber = null;

  if (!skipRequiredToggles && settings.require_id_document && (!idTypeRaw || !idNumberRaw)) {
    throw new ValidationError('نوع ورقم الهوية مطلوبان حسب إعدادات المركز الحالية.');
  }
  if (idTypeRaw || idNumberRaw) {
    if (!ID_TYPES.has(idTypeRaw)) {
      throw new ValidationError('نوع الهوية غير صحيح (هوية وطنية / إقامة / جواز سفر).');
    }
    if (idNumberRaw.length < 5 || idNumberRaw.length > 40) {
      throw new ValidationError('رقم الهوية يجب أن يكون بين 5 و 40 خانة.');
    }
    idType = idTypeRaw;
    idNumber = idNumberRaw;
  }

  const marketingConsent = input.marketing_consent === true || input.marketingConsent === true || input.marketing_consent === 1 || input.marketing_consent === '1';

  return {
    fullName,
    phoneCountryCode: phone.countryCode,
    phoneLocal: phone.localNumber,
    phoneNormalized: phone.normalized,
    email: email || null,
    age,
    idType,
    idNumber,
    marketingConsent,
  };
}

function csvCell(val) {
  const s = val == null ? '' : String(val);
  // Prevent CSV formula injection
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

module.exports = {
  cleanStr,
  validateDateStr,
  validateTimeStr,
  normalizePhone,
  validateCustomerInput,
  csvCell,
};
