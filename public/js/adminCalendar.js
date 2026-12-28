import { apiRequest } from './api.js';
import { createEl, makeButton, buildHero, buildNotice } from './dom.js';
import { DAYS_OF_WEEK_AR, CLOSURE_TYPE_AR } from './constants.js';

export async function renderAdminCalendar(ctx) {
  const [shiftsRes, closuresRes, hallsRes] = await Promise.all([
    apiRequest('/api/admin/working-hours'),
    apiRequest('/api/admin/closures'),
    apiRequest('/api/admin/halls'),
  ]);
  const shifts = shiftsRes.working_hours || [];
  const closures = closuresRes.closures || [];
  const halls = hallsRes.halls || [];

  // Add Shift Form (multiple shifts per day supported!)
  const dowSel = createEl('select', {}, ...DAYS_OF_WEEK_AR.map((lbl, idx) => createEl('option', { value: idx }, lbl)));
  const shNameIn = createEl('input', { type: 'text', placeholder: 'مثال: الفترة المسائية', value: 'فترة تشغيل' });
  const shStartIn = createEl('input', { type: 'time', value: '16:00', required: true });
  const shEndIn = createEl('input', { type: 'time', value: '23:00', required: true });

  const addShiftForm = createEl(
    'form',
    {
      className: 'panel stack',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await apiRequest('/api/admin/working-hours', {
            method: 'POST',
            body: {
              day_of_week: Number(dowSel.value),
              shift_name_ar: shNameIn.value,
              start_time: shStartIn.value,
              end_time: shEndIn.value,
            },
          });
          ctx.setFeedback('تمت إضافة فترة العمل وتحديث المواعيد المتاحة تلقائيًا.', 'success');
          ctx.refresh();
        } catch (err) {
          ctx.setFeedback(err.message, 'error');
          ctx.refresh();
        }
      },
    },
    createEl('h2', {}, 'إضافة فترة تشغيل (يدعم أكثر من فترة في اليوم نفسه)'),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'اليوم', dowSel), createEl('label', { className: 'field-label' }, 'اسم الفترة', shNameIn)),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'من الساعة', shStartIn), createEl('label', { className: 'field-label' }, 'إلى الساعة', shEndIn)),
    createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit', className: 'compact' }, 'إضافة فترة'))
  );

  const shiftRows = shifts.map((s) =>
    createEl(
      'tr',
      {},
      createEl('td', {}, DAYS_OF_WEEK_AR[s.day_of_week]),
      createEl('td', {}, s.shift_name_ar),
      createEl('td', { className: 'tabular', dir: 'ltr' }, `${s.start_time} – ${s.end_time}`),
      createEl('td', {}, createEl('span', { className: `badge ${s.is_active ? 'green' : 'neutral'}` }, s.is_active ? 'مفعّلة' : 'موقوفة')),
      createEl('td', {}, createEl('div', { className: 'action-row' },
        makeButton(s.is_active ? 'إيقاف' : 'تفعيل', async () => {
          const res = await apiRequest(`/api/admin/working-hours/${s.id}`, {
            method: 'PUT',
            body: { is_active: !s.is_active },
          });
          const extra = res.alerts_created ? ` (تم إنشاء ${res.alerts_created} تنبيه لحجوزات متأثرة!)` : '';
          ctx.setFeedback(`تم تحديث فترة العمل${extra}.`, res.alerts_created ? 'warn' : 'success');
          ctx.refresh();
        }, 'secondary compact'),
        makeButton('حذف', async () => {
          if (!confirm('حذف فترة العمل؟ ستظهر تنبيهات للموظفين لأي حجز قائم خارج الجدول الجديد.')) return;
          const res = await apiRequest(`/api/admin/working-hours/${s.id}`, { method: 'DELETE' });
          ctx.setFeedback(`تم حذف فترة العمل (تنبيهات الحجوزات: ${res.alerts_created}).`, res.alerts_created ? 'warn' : 'success');
          ctx.refresh();
        }, 'danger compact', 'trash')
      ))
    )
  );

  // Add Closure Form
  const clHallSel = createEl(
    'select',
    {},
    createEl('option', { value: '' }, 'المركز بالكامل (جميع القاعات)'),
    ...halls.map((h) => createEl('option', { value: h.id }, h.name_ar))
  );
  const clTypeSel = createEl('select', {}, ...Object.entries(CLOSURE_TYPE_AR).map(([v, l]) => createEl('option', { value: v }, l)));
  const clTitleIn = createEl('input', { type: 'text', placeholder: 'مثال: عطلة رسمية / صيانة أجهزة الرماية', required: true });
  const clStartIn = createEl('input', { type: 'datetime-local', required: true });
  const clEndIn = createEl('input', { type: 'datetime-local', required: true });
  const clNotesIn = createEl('input', { type: 'text', placeholder: 'ملاحظات إضافية (اختياري)' });

  const addClosureForm = createEl(
    'form',
    {
      className: 'panel stack mt-2',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const res = await apiRequest('/api/admin/closures', {
            method: 'POST',
            body: {
              hall_id: clHallSel.value ? Number(clHallSel.value) : null,
              closure_type: clTypeSel.value,
              title_ar: clTitleIn.value,
              start_datetime: clStartIn.value,
              end_datetime: clEndIn.value,
              notes: clNotesIn.value,
            },
          });
          const extra = res.alerts_created ? ` تنبيه: تأثرت ${res.alerts_created} حجوزات قائمة — يرجى مراجعة تبويب التنبيهات.` : '';
          ctx.setFeedback(`تمت إضافة الإغلاق/الصيانة بنجاح.${extra}`, res.alerts_created ? 'warn' : 'success');
          ctx.refresh();
        } catch (err) {
          ctx.setFeedback(err.message, 'error');
          ctx.refresh();
        }
      },
    },
    createEl('h2', {}, 'إضافة عطلة رسمية / إغلاق / راحة / صيانة'),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'النطاق', clHallSel), createEl('label', { className: 'field-label' }, 'النوع', clTypeSel)),
    createEl('label', { className: 'field-label' }, 'العنوان', clTitleIn),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'من تاريخ ووقت', clStartIn), createEl('label', { className: 'field-label' }, 'إلى تاريخ ووقت', clEndIn)),
    createEl('label', { className: 'field-label' }, 'ملاحظات', clNotesIn),
    buildNotice('لن يُلغى أي حجز قائم بصمت عند إضافة إغلاق أو صيانة، بل سيظهر تنبيه للموظف في قسم "التنبيهات".', 'info'),
    createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit', className: 'compact' }, 'إضافة الإغلاق / الصيانة'))
  );

  const closureRows = closures.map((cl) =>
    createEl(
      'tr',
      {},
      createEl('td', {}, createEl('span', { className: 'badge amber' }, CLOSURE_TYPE_AR[cl.closure_type])),
      createEl('td', {}, cl.title_ar, cl.notes ? createEl('div', { className: 'small muted' }, cl.notes) : null),
      createEl('td', {}, cl.hall_name || 'المركز بالكامل'),
      createEl('td', { className: 'tabular small', dir: 'ltr' }, `${cl.start_datetime.slice(0, 16)} → ${cl.end_datetime.slice(0, 16)}`),
      createEl('td', {}, makeButton('حذف', async () => {
        if (!confirm('حذف فترة الإغلاق؟ ستعود المواعيد للظهور فورًا أونلاين.')) return;
        await apiRequest(`/api/admin/closures/${cl.id}`, { method: 'DELETE' });
        ctx.setFeedback('تم حذف الإغلاق وإعادة إتاحة المواعيد.', 'success');
        ctx.refresh();
      }, 'danger compact', 'trash'))
    )
  );

  return [
    buildHero('تقويم العمل', 'ساعات العمل والفترات والعطلات والصيانة', 'تُولد المواعيد المتاحة للعملاء تلقائيًا من هذا التقويم، مع استبعاد الإغلاقات ووقت التجهيز وأي موعد تمتد دورته خارج فترة العمل.'),
    addShiftForm,
    createEl('div', { className: 'table-wrap' },
      createEl('table', {},
        createEl('thead', {}, createEl('tr', {}, createEl('th', {}, 'اليوم'), createEl('th', {}, 'الفترة'), createEl('th', {}, 'الوقت'), createEl('th', {}, 'الحالة'), createEl('th', {}, 'إجراء'))),
        createEl('tbody', {}, shiftRows)
      )
    ),
    addClosureForm,
    createEl('div', { className: 'table-wrap' },
      createEl('table', {},
        createEl('thead', {}, createEl('tr', {}, createEl('th', {}, 'النوع'), createEl('th', {}, 'العنوان'), createEl('th', {}, 'النطاق'), createEl('th', {}, 'الفترة الزمنية'), createEl('th', {}, 'إجراء'))),
        createEl('tbody', {}, closureRows.length ? closureRows : createEl('tr', {}, createEl('td', { colSpan: 5, style: 'text-align:center; padding:1.25rem;' }, 'لا توجد إغلاقات مسجلة.')))
      )
    ),
  ];
}
