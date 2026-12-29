import { apiRequest, formatCurrency, formatWaitMinutes, formatDateTimeShort } from './api.js';
import { createEl, makeButton, buildHero, buildMetricsStrip, buildNotice, openModal } from './dom.js';
import { BOOKING_STATUS_AR, HALL_STATUS_AR, COUNTRY_CODES, ID_TYPE_AR } from './constants.js';

async function openWalkInModal(ctx, schedule, prefill = {}) {
  const cfg = await apiRequest('/api/public/config').catch(() => ({}));
  const hallSel = createEl(
    'select',
    { value: prefill.hall_id || schedule.halls[0]?.id || '' },
    ...schedule.halls.map((h) => createEl('option', { value: h.id, selected: h.id === prefill.hall_id }, h.name_ar))
  );
  const dateIn = createEl('input', { type: 'date', value: prefill.booking_date || schedule.date, required: true });
  const timeIn = createEl('input', { type: 'time', value: prefill.start_time || '16:00', required: true });
  const playersSel = createEl(
    'select',
    {},
    createEl('option', { value: '1' }, 'لاعب واحد (قاعة حصرية)'),
    createEl('option', { value: '2' }, 'لاعبان معًا (مناسبة / سباق)')
  );
  const reasonIn = createEl('input', { type: 'text', placeholder: 'مثال: أصدقاء / إخوة (اختياري عند لاعبين)' });
  const nameIn = createEl('input', { type: 'text', placeholder: 'الاسم الكامل', required: true });
  const ccSel = createEl('select', {}, ...COUNTRY_CODES.map((x) => createEl('option', { value: x.code }, x.label)));
  const phoneIn = createEl('input', { type: 'tel', dir: 'ltr', placeholder: '501234567', required: true });
  const emailIn = createEl('input', { type: 'email', dir: 'ltr', placeholder: 'اختياري حسب الإعدادات' });
  const ageIn = createEl('input', { type: 'number', min: 5, max: 120, placeholder: 'السن' });
  const idTypeSel = createEl('select', {}, createEl('option', { value: '' }, 'نوع الهوية'), ...Object.entries(ID_TYPE_AR).map(([v, l]) => createEl('option', { value: v }, l)));
  const idNumIn = createEl('input', { type: 'text', dir: 'ltr', placeholder: 'رقم الهوية' });
  const mktChk = createEl('input', { type: 'checkbox', checked: false });
  const errEl = createEl('p', { className: 'error-inline' });

  const modal = openModal('إضافة حجز مباشر (حضور إلى المقر)', [
    buildNotice('يطبق الحجز المباشر قواعد التوافر ومنع التعارض نفسها الخاصة بالحجز أونلاين داخل قاعدة البيانات.', 'info'),
    createEl(
      'form',
      {
        className: 'stack',
        onsubmit: async (e) => {
          e.preventDefault();
          errEl.textContent = '';
          try {
            const res = await apiRequest('/api/ops/bookings/walk-in', {
              method: 'POST',
              body: {
                hall_id: Number(hallSel.value),
                booking_date: dateIn.value,
                start_time: timeIn.value,
                player_count: Number(playersSel.value),
                two_player_reason: reasonIn.value,
                confirm_known_together: true,
                customer: {
                  full_name: nameIn.value,
                  phone_country_code: ccSel.value,
                  phone_local: phoneIn.value,
                  email: emailIn.value,
                  age: ageIn.value,
                  id_type: idTypeSel.value,
                  id_number: idNumIn.value,
                  marketing_consent: mktChk.checked,
                },
              },
            });
            modal.close();
            ctx.setFeedback(`تم إنشاء الحجز المباشر بنجاح: ${res.booking.booking_code} — الدفع عند الوصول.`, 'success');
            ctx.refresh();
          } catch (err) {
            errEl.textContent = err.message;
          }
        },
      },
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'القاعة', hallSel), createEl('label', { className: 'field-label' }, 'التاريخ', dateIn)),
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'وقت البداية', timeIn), createEl('label', { className: 'field-label' }, 'عدد اللاعبين', playersSel)),
      createEl('label', { className: 'field-label' }, 'تفاصيل اللاعبَين (اختياري)', reasonIn),
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'اسم العميل *', nameIn), createEl('label', { className: 'field-label' }, 'الهاتف *', createEl('div', { className: 'phone-group' }, ccSel, phoneIn))),
      createEl('div', { className: 'grid-2' },
        createEl('label', { className: 'field-label' }, createEl('span', {}, 'البريد الإلكتروني ', cfg.require_email ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), emailIn),
        createEl('label', { className: 'field-label' }, createEl('span', {}, 'السن ', cfg.require_age ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), ageIn)
      ),
      createEl('div', { className: 'grid-2' },
        createEl('label', { className: 'field-label' }, createEl('span', {}, 'نوع الهوية ', cfg.require_id_document ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), idTypeSel),
        createEl('label', { className: 'field-label' }, createEl('span', {}, 'رقم الهوية ', cfg.require_id_document ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), idNumIn)
      ),
      createEl('label', { className: 'checkbox-row' }, mktChk, createEl('span', {}, 'موافقة العميل على استقبال العروض والخصومات (غير محددة مسبقًا)')),
      errEl,
      createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit' }, 'تأكيد الحجز المباشر'))
    ),
  ]);
}

export async function renderOpsSchedule(ctx, summary) {
  const schedule = await apiRequest(`/api/ops/schedule?date=${encodeURIComponent(ctx.selectedDate)}`);
  const liveMap = new Map(schedule.live.halls.map((h) => [h.id, h]));

  const hero = buildHero(
    `التشغيل اليومي · توقيت حائل (${schedule.timezone})`,
    'الجدول اليومي وحالة القاعات',
    'تحكم يدوي فوري في حالة كل قاعة، متابعة أوقات الانتظار، وإضافة حجوزات الحضور المباشر مع التحقق الكامل من التوافر.'
  );

  const metrics = buildMetricsStrip([
    ['حجوزات اليوم', summary.stats.total_today || 0, 'إجمالي المسجل اليوم'],
    ['مؤكد / وصل', `${summary.stats.confirmed_today || 0} / ${summary.stats.arrived_today || 0}`, 'بانتظار الدخول'],
    ['جارٍ التنفيذ', summary.stats.in_progress_today || 0, 'داخل القاعات الآن'],
    ['تنبيهات مفتوحة', summary.open_alerts || 0, 'تعديلات تقويم تؤثر على حجوزات'],
  ]);

  const datePicker = createEl('input', {
    type: 'date',
    value: ctx.selectedDate,
    style: 'width:auto; min-width:160px;',
    onchange: (e) => {
      ctx.setSelectedDate(e.target.value);
      ctx.refresh();
    },
  });

  const toolbar = createEl(
    'div',
    { className: 'card-head mb-1' },
    createEl('div', { className: 'action-row' }, createEl('label', { className: 'field-label', style: 'display:flex; align-items:center; gap:0.5rem;' }, 'تاريخ الجدول:', datePicker), makeButton('تحديث الآن', () => ctx.refresh(), 'secondary compact', 'refresh')),
    makeButton('إضافة حجز مباشر (Walk-in)', () => openWalkInModal(ctx, schedule), '', 'plus')
  );

  const hallPanels = schedule.halls.map((hall) => {
    const live = liveMap.get(hall.id);
    const statusSel = createEl(
      'select',
      {
        style: 'width:auto; min-width:140px; padding:0.35rem 0.65rem; font-size:0.84rem;',
        onchange: async (e) => {
          try {
            const res = await apiRequest(`/api/ops/halls/${hall.id}/live-status`, {
              method: 'PATCH',
              body: { live_status: e.target.value },
            });
            const extra = res.alerts_created ? ` (تم إنشاء ${res.alerts_created} تنبيه لحجوزات متأثرة!)` : '';
            ctx.setFeedback(`تم تحديث حالة ${hall.name_ar} إلى "${HALL_STATUS_AR[e.target.value]}"${extra}.`, res.alerts_created ? 'warn' : 'success');
            ctx.refresh();
          } catch (err) {
            ctx.setFeedback(err.message, 'error');
            ctx.refresh();
          }
        },
      },
      ...Object.entries(HALL_STATUS_AR).map(([val, lbl]) => createEl('option', { value: val, selected: hall.live_status === val }, lbl))
    );

    const slotRows = hall.slots.map((sl) => {
      let rowCls = 'free';
      let bodyNode;
      let actionNode = null;

      if (sl.booking) {
        rowCls = 'booked';
        const b = sl.booking;
        bodyNode = createEl(
          'div',
          {},
          createEl('strong', {}, `${b.customer_name} `),
          createEl('span', { className: 'badge neutral', dir: 'ltr' }, b.booking_code),
          ' ',
          createEl('span', { className: `badge ${b.status}` }, BOOKING_STATUS_AR[b.status]),
          createEl('div', { className: 'small muted' }, `${b.player_count === 2 ? 'لاعبان' : 'لاعب واحد'} · `, createEl('span', { className: 'ltr-inline' }, b.customer_phone), ` · ${formatCurrency(b.price_snapshot)}`)
        );
        const actions = [];
        if (b.status === 'confirmed') {
          actions.push(makeButton('تسجيل الوصول', async () => {
            await apiRequest(`/api/ops/bookings/${b.id}/status`, { method: 'PATCH', body: { status: 'arrived' } });
            ctx.setFeedback(`تم تسجيل وصول ${b.booking_code}.`, 'success');
            ctx.refresh();
          }, 'success compact'));
        }
        if (b.status === 'arrived' || b.status === 'confirmed') {
          actions.push(makeButton('بدء الجلسة', async () => {
            await apiRequest(`/api/ops/bookings/${b.id}/status`, { method: 'PATCH', body: { status: 'in_progress' } });
            ctx.setFeedback(`بدأت الجلسة الفعلية للحجز ${b.booking_code}.`, 'success');
            ctx.refresh();
          }, 'compact'));
        }
        if (b.status === 'in_progress') {
          actions.push(makeButton('إنهاء الجلسة', async () => {
            await apiRequest(`/api/ops/bookings/${b.id}/status`, { method: 'PATCH', body: { status: 'completed' } });
            ctx.setFeedback(`تم إنهاء الجلسة للحجز ${b.booking_code} وتحويل القاعة إلى تجهيز.`, 'success');
            ctx.refresh();
          }, 'secondary compact'));
        }
        actionNode = createEl('div', { className: 'action-row' }, ...actions);
      } else if (sl.reason === 'closure') {
        rowCls = 'closed';
        bodyNode = createEl('span', { className: 'small', style: 'color:var(--danger)' }, `إغلاق / صيانة: ${sl.closure_title}`);
      } else if (sl.reason === 'past') {
        rowCls = 'closed';
        bodyNode = createEl('span', { className: 'small muted' }, 'موعد سابق (منتهي)');
      } else if (sl.reason === 'out_of_service') {
        rowCls = 'closed';
        bodyNode = createEl('span', { className: 'small', style: 'color:var(--danger)' }, 'القاعة خارج الخدمة حاليًا');
      } else {
        bodyNode = createEl('span', { className: 'small', style: 'color:var(--green); font-weight:600;' }, `متاح للحجز · تجهيز تلقائي حتى ${sl.prep_end_time}`);
        actionNode = makeButton('حجز مباشر', () => openWalkInModal(ctx, schedule, { hall_id: hall.id, booking_date: schedule.date, start_time: sl.start_time }), 'secondary compact', 'plus');
      }

      return createEl(
        'div',
        { className: `schedule-slot-row ${rowCls}` },
        createEl('div', { className: 'tabular', dir: 'ltr', style: 'font-weight:700;' }, `${sl.start_time} – ${sl.end_time}`),
        bodyNode,
        actionNode
      );
    });

    const offGridNode = hall.off_grid_bookings?.length
      ? createEl(
          'div',
          { className: 'mt-1' },
          buildNotice(`توجد ${hall.off_grid_bookings.length} حجوزات خارج شبكة المواعيد الحالية (بسبب تعديل جدول/مدة سابق) — يرجى مراجعتها من تبويب الحجوزات.`, 'warn')
        )
      : null;

    return createEl(
      'section',
      { className: `panel accent-right ${hall.live_status === 'available' ? 'green' : hall.live_status === 'out_of_service' ? 'danger' : ''}` },
      createEl(
        'div',
        { className: 'card-head mb-1' },
        createEl(
          'div',
          {},
          createEl('div', { className: 'action-row' }, createEl('h3', {}, hall.name_ar), createEl('span', { className: `badge ${hall.live_status}` }, HALL_STATUS_AR[hall.live_status])),
          createEl('p', { className: 'muted small' }, `الانتظار: ${formatWaitMinutes(live?.estimated_wait_minutes)} · آخر تحديث: ${formatDateTimeShort(hall.live_status_updated_at)} · متاح: ${hall.available_count} / محجوز: ${hall.booked_count}`)
        ),
        createEl('div', { className: 'action-row' }, createEl('span', { className: 'small muted' }, 'تحديث الحالة يدويًا:'), statusSel)
      ),
      createEl('div', { className: 'table-wrap' }, slotRows.length ? slotRows : createEl('div', { style: 'padding:1rem;' }, createEl('p', { className: 'muted' }, 'لا توجد فترات عمل لهذا اليوم.'))),
      offGridNode
    );
  });

  return [hero, metrics, toolbar, ...hallPanels];
}
