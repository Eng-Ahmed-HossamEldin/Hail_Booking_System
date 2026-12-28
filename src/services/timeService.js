const config = require('../config');

const TIMEZONE = config.timezone || 'Asia/Riyadh';

function getRiyadhParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${hour}:${map.minute}`,
    timeSecStr: `${hour}:${map.minute}:${map.second}`,
    dateTimeSql: `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`,
    minutesOfDay: Number(hour) * 60 + Number(map.minute),
  };
}

function todayInRiyadh() {
  return getRiyadhParts().dateStr;
}

function nowSqlInRiyadh() {
  return getRiyadhParts().dateTimeSql;
}

function timeStrToMinutes(t) {
  if (!t) return 0;
  if (t instanceof Date) {
    return t.getUTCHours() * 60 + t.getUTCMinutes();
  }
  const str = String(t).trim();
  // Handle ISO or HH:mm:ss
  const match = str.match(/(\d{1,2}):(\d{2})/);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

function minutesToTimeStr(totalMinutes) {
  const clamped = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function dayOfWeekFromDateStr(dateStr) {
  // Parse YYYY-MM-DD as UTC noon to avoid timezone drift
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0=Sun..6=Sat
}

function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function dateTimeFromParts(dateStr, timeStr) {
  const hhmm = String(timeStr).slice(0, 5);
  return `${dateStr} ${hhmm}:00`;
}

// Convert SQL Server Date/string into clean "YYYY-MM-DD" without timezone shifting
function formatSqlDate(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

// Convert SQL Server TIME/Date into "HH:mm"
function formatSqlTime(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const h = String(val.getUTCHours()).padStart(2, '0');
    const m = String(val.getUTCMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  const match = String(val).match(/(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : String(val).slice(0, 5);
}

// Convert SQL Server DATETIME2 (stored in local Asia/Riyadh) into "YYYY-MM-DD HH:mm:ss"
function formatSqlDateTime(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    const h = String(val.getUTCHours()).padStart(2, '0');
    const mi = String(val.getUTCMinutes()).padStart(2, '0');
    const s = String(val.getUTCSeconds()).padStart(2, '0');
    return `${y}-${m}-${d} ${h}:${mi}:${s}`;
  }
  return String(val).replace('T', ' ').slice(0, 19);
}

function sqlDateTimeToEpochMinutes(val) {
  const s = formatSqlDateTime(val);
  if (!s) return 0;
  const [datePart, timePart = '00:00:00'] = s.split(' ');
  const [y, mo, d] = datePart.split('-').map(Number);
  const [h, mi] = timePart.split(':').map(Number);
  return Math.floor(Date.UTC(y, mo - 1, d, h, mi, 0) / 60000);
}

module.exports = {
  TIMEZONE,
  getRiyadhParts,
  todayInRiyadh,
  nowSqlInRiyadh,
  timeStrToMinutes,
  minutesToTimeStr,
  dayOfWeekFromDateStr,
  addDaysToDateStr,
  dateTimeFromParts,
  formatSqlDate,
  formatSqlTime,
  formatSqlDateTime,
  sqlDateTimeToEpochMinutes,
};
