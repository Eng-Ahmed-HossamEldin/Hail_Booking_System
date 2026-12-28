export async function apiRequest(url, { method = 'GET', body = undefined } = {}) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: {},
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const response = await fetch(url, options);
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    const message = (data && data.error) || 'حدث خطأ غير متوقع، يرجى المحاولة مرة أخرى.';
    const err = new Error(message);
    err.status = response.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

export function formatCurrency(amount) {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  return `${Number(amount).toFixed(0)} ر.س`;
}

export function formatWaitMinutes(minutes) {
  if (minutes == null) return 'غير متاح';
  if (minutes <= 0) return 'فوري (بدون انتظار)';
  return `حوالي ${minutes} دقيقة`;
}

export function formatDateTimeShort(dt) {
  if (!dt) return '—';
  return String(dt).replace('T', ' ').slice(0, 16);
}
