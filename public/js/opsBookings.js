import { apiRequest, formatCurrency, formatDateTimeShort } from './api.js';
import { createEl, makeButton, buildHero, buildNotice, openModal } from './dom.js';
import { BOOKING_STATUS_AR, EXPERIENCE_AR, SOURCE_AR } from './constants.js';

function openModifyModal(ctx, booking, halls) {
  const hallSel = createEl(
    'select',
    {},
    ...halls.map((h) => createEl('option', { value: h.id, selected: h.id === booking.hall_id }, h.name_ar))
  );
  const dateIn = createEl('input', { type: 'date', value: booking.booking_date, required: true });
  const timeIn = createEl('input', { type: 'time', value: booking.start_time, required: true });
  const playersSel = createEl(
    'select',
    {},
    createEl('option', { value: '1', selected: booking.player_count === 1 }, 'لاعب واحد'),
    createEl('option', { value: '2', selected: booking.player_count === 2 }, 'لاعبان معًا')
  );
  const reasonIn = createEl('input', { type: 'text', value: booking.two_player_reason || '', placeholder: 'مناسبة / سباق (اختياري)' });
  const notesIn = createEl('textarea', { value: booking.notes || '', placeholder: 'ملاحظات الموظف...' });
  const errEl = createEl('p', { className: 'error-inline' });

  const modal = openModal(`تعديل موعد الحجز: ${booking.booking_code}`, [
    createEl(
      'form',
      {
        className: 'stack',
        onsubmit: async (e) => {
          e.preventDefault();
          errEl.textContent = '';
          try {
            await apiRequest(`/api/ops/bookings/${booking.id}`, {
              method: 'PUT',
              body: {
                hall_id: Number(hallSel.value),
                booking_date: dateIn.value,
                start_time: timeIn.value,
                player_count: Number(playersSel.value),
                two_player_reason: reasonIn.value,
                notes: notesIn.value,
              },
            });
            modal.close();
            ctx.setFeedback(`تم تعديل الحجز ${booking.booking_code} وتسجيل التعديل في السجل.`, 'success');
            ctx.refresh();
          } catch (err) {
            errEl.textContent = err.message;
          }
        },
      },
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'القاعة', hallSel), createEl('label', { className: 'field-label' }, 'التاريخ', dateIn)),
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'وقت البداية', timeIn), createEl('label', { className: 'field-label' }, 'عدد اللاعبين', playersSel)),
      createEl('label', { className: 'field-label' }, 'تفاصيل اللاعبَين', reasonIn),
      createEl('label', { className: 'field-label' }, 'ملاحظات', notesIn),
      errEl,
      createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit' }, 'حفظ التعديل'))
    ),
  ]);
}

let filterState = { search: '', status: '', date: '' };

export async function renderOpsBookings(ctx) {
  const qs = new URLSearchParams();
  if (filterState.search) qs.set('search', filterState.search);
  if (filterState.status) qs.set('status', filterState.status);
  if (filterState.date) qs.set('date', filterState.date);

  const [bookingsRes, liveRes] = await Promise.all([
    apiRequest(`/api/ops/bookings?${qs.toString()}`),
    apiRequest('/api/public/live-status'),
  ]);
  const bookings = bookingsRes.bookings || [];
  const halls = liveRes.halls || [];

  const searchIn = createEl('input', { type: 'search', value: filterState.search, placeholder: 'بحث برقم الحجز أو الاسم أو الهاتف...' });
  const statusSel = createEl(
    'select',
    {},
    createEl('option', { value: '' }, 'كل الحالات'),
    ...Object.entries(BOOKING_STATUS_AR).map(([v, l]) => createEl('option', { value: v, selected: filterState.status === v }, l))
  );
  const dateIn = createEl('input', { type: 'date', value: filterState.date });

  const filterForm = createEl(
    'form',
    {
      className: 'panel',
      onsubmit: (e) => {
        e.preventDefault();
        filterState = { search: searchIn.value.trim(), status: statusSel.value, date: dateIn.value };
        ctx.refresh();
      },
    },
    createEl(
      'div',
      { className: 'grid-3' },
      createEl('label', { className: 'field-label' }, 'بحث', searchIn),
      createEl('label', { className: 'field-label' }, 'حالة الحجز', statusSel),
      createEl('label', { className: 'field-label' }, 'التاريخ', dateIn)
    ),
    createEl(
      'div',
      { className: 'action-row mt-1' },
      createEl('button', { type: 'submit', className: 'compact' }, 'تصفية'),
      makeButton('إعادة ضبط', () => {
        filterState = { search: '', status: '', date: '' };
        ctx.refresh();
      }, 'secondary compact')
    )
  );

  const updateStatus = async (b, status) => {
    try {
      await apiRequest(`/api/ops/bookings/${b.id}/status`, { method: 'PATCH', body: { status } });
      ctx.setFeedback(`تم تحديث حالة الحجز ${b.booking_code} إلى "${BOOKING_STATUS_AR[status]}".`, 'success');
      ctx.refresh();
    } catch (err) {
      ctx.setFeedback(err.message, 'error');
      ctx.refresh();
    }
  };

  const rows = bookings.map((b) => {
    const actions = [];
    if (b.status === 'confirmed') {
      actions.push(makeButton('وصول', () => updateStatus(b, 'arrived'), 'success compact'));
      actions.push(makeButton('لم يحضر', () => updateStatus(b, 'no_show'), 'secondary compact'));
    }
    if (b.status === 'arrived' || b.status === 'confirmed') {
      actions.push(makeButton('دخول/بدء', () => updateStatus(b, 'in_progress'), 'compact'));
    }
    if (b.status === 'in_progress') {
      actions.push(makeButton('إنهاء', () => updateStatus(b, 'completed'), 'success compact'));
    }
    if (b.status !== 'cancelled' && b.status !== 'completed') {
      actions.push(makeButton('تعديل', () => openModifyModal(ctx, b, halls), 'secondary compact', 'edit'));
      actions.push(makeButton('إلغاء', () => {
        if (confirm(`هل أنت متأكد من إلغاء الحجز ${b.booking_code}؟ سيتم تحرير الموعد فورًا وتسجيل التعديل.`)) {
          updateStatus(b, 'cancelled');
        }
      }, 'danger compact'));
    }

    return createEl(
      'tr',
      {},
      createEl('td', { dir: 'ltr', style: 'font-weight:700; white-space:nowrap;' }, b.booking_code),
      createEl('td', {}, createEl('strong', {}, b.customer_name), createEl('div', { className: 'small muted', dir: 'ltr' }, b.customer_phone)),
      createEl('td', {}, b.hall_name, createEl('div', { className: 'small muted' }, `${EXPERIENCE_AR[b.experience_type]} · ${b.player_count === 2 ? 'لاعبان' : 'لاعب'}`)),
      createEl('td', { className: 'tabular', style: 'white-space:nowrap;' }, b.booking_date, createEl('div', { className: 'small muted', dir: 'ltr' }, `${b.start_time} – ${b.end_time}`)),
      createEl('td', {}, createEl('span', { className: `badge ${b.status}` }, BOOKING_STATUS_AR[b.status]), createEl('div', { className: 'small muted' }, SOURCE_AR[b.source])),
      createEl('td', { className: 'small tabular' },
        createEl('div', {}, `وصول: ${b.arrived_at ? formatDateTimeShort(b.arrived_at).slice(11) : '—'}`),
        createEl('div', {}, `بدء: ${b.actual_start_at ? formatDateTimeShort(b.actual_start_at).slice(11) : '—'}`),
        createEl('div', {}, `نهاية: ${b.actual_end_at ? formatDateTimeShort(b.actual_end_at).slice(11) : '—'}`)
      ),
      createEl('td', { className: 'tabular nowrap' }, formatCurrency(b.price_snapshot)),
      createEl('td', {}, createEl('div', { className: 'action-row' }, ...actions))
    );
  });

  const table = createEl(
    'div',
    { className: 'table-wrap' },
    createEl(
      'table',
      {},
      createEl('thead', {}, createEl('tr', {},
        createEl('th', {}, 'رقم الحجز'),
        createEl('th', {}, 'العميل'),
        createEl('th', {}, 'القاعة والتجربة'),
        createEl('th', {}, 'الموعد'),
        createEl('th', {}, 'الحالة'),
        createEl('th', {}, 'سجل الوصول والدخول'),
        createEl('th', {}, 'السعر'),
        createEl('th', {}, 'الإجراءات')
      )),
      createEl('tbody', {}, rows.length ? rows : createEl('tr', {}, createEl('td', { colSpan: 8, style: 'text-align:center; padding:1.5rem;' }, 'لا توجد حجوزات مطابقة.')))
    )
  );

  return [
    buildHero('إدارة الحجوزات', 'البحث والتعديل وتسجيل الوصول والدخول', 'سجّل وصول العميل، ثم بداية الجلسة الفعلية ونهايتها بصورة مستقلة. إلغاء الحجز يحرر الموعد تلقائيًا مع تسجيل التعديل في السجل.'),
    filterForm,
    bookings.length ? table : buildNotice('لا توجد حجوزات مطابقة لخيارات البحث الحالية.', 'info'),
  ];
}
