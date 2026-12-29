import { apiRequest, formatDateTimeShort } from './api.js';
import { createEl, makeButton, buildHero, buildNotice } from './dom.js';
import { BOOKING_STATUS_AR } from './constants.js';

let showResolved = false;

export async function renderOpsAlerts(ctx) {
  const res = await apiRequest(`/api/ops/alerts?include_resolved=${showResolved ? 'true' : 'false'}`);
  const alerts = res.alerts || [];

  const toggleBtn = makeButton(
    showResolved ? 'عرض التنبيهات المفتوحة فقط' : 'إظهار التنبيهات المعالجة أيضًا',
    () => {
      showResolved = !showResolved;
      ctx.refresh();
    },
    'secondary compact'
  );

  const cards = alerts.map((a) => {
    const noteIn = createEl('input', { type: 'text', placeholder: 'ملاحظة المعالجة (مثال: تم التواصل وإعادة الجدولة)...' });
    const resolveBtn = !a.is_resolved
      ? createEl(
          'div',
          { className: 'action-row mt-1' },
          noteIn,
          makeButton('تمت المعالجة', async () => {
            await apiRequest(`/api/ops/alerts/${a.id}/resolve`, {
              method: 'POST',
              body: { resolution_note: noteIn.value },
            });
            ctx.setFeedback(`تم إغلاق التنبيه #${a.id}.`, 'success');
            ctx.refresh();
          }, 'success compact', 'check')
        )
      : createEl('p', { className: 'small muted mt-1' }, `عُولج بواسطة ${a.resolved_by_name || 'موظف'} بتاريخ ${formatDateTimeShort(a.resolved_at)}: ${a.resolution_note || ''}`);

    return createEl(
      'section',
      { className: `panel accent-right ${a.is_resolved ? 'green' : 'danger'}` },
      createEl(
        'div',
        { className: 'card-head' },
        createEl('div', {}, createEl('strong', { className: 'ltr-inline' }, a.booking_code), ` · ${a.hall_name} · ${a.customer_name} (`, createEl('span', { className: 'ltr-inline' }, a.customer_phone), ')'),
        createEl('span', { className: `badge ${a.is_resolved ? 'green' : 'danger'}` }, a.is_resolved ? 'تمت المعالجة' : 'يحتاج متابعة')
      ),
      createEl('p', { style: 'margin:0.55rem 0 0;' }, a.message_ar),
      createEl('div', { className: 'small muted' }, `حالة الحجز الحالية: ${BOOKING_STATUS_AR[a.booking_status]} · أُنشئ التنبيه: ${formatDateTimeShort(a.created_at)}`),
      resolveBtn
    );
  });

  return [
    buildHero('تنبيهات التأثر', 'الحجوزات المتأثرة بتعديلات التقويم', 'لا يُلغي النظام أي حجز قائم بصمت! أي تعديل على ساعات العمل أو العطلات أو الصيانة أو حالة القاعة يُنشئ تنبيهًا فوريًا هنا لمعالجته يدويًا.'),
    createEl('div', { className: 'action-row mb-1' }, toggleBtn),
    ...(cards.length ? cards : [buildNotice('لا توجد تنبيهات مفتوحة حاليًا — جميع الحجوزات متوافقة مع التقويم.', 'success')]),
  ];
}
