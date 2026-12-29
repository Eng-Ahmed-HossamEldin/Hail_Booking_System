import { apiRequest, formatCurrency } from './api.js';
import { createEl, makeButton, buildHero, buildNotice, openModal } from './dom.js';
import { BOOKING_STATUS_AR, EXPERIENCE_AR, ID_TYPE_AR, COUNTRY_CODES } from './constants.js';

let custFilter = { search: '', experience: '', consent: '', last_visit_from: '', last_visit_to: '' };

async function openCustomerModal(ctx, customerId) {
  const data = await apiRequest(`/api/ops/customers/${customerId}`);
  const c = data.customer;
  const bookings = data.bookings || [];

  const nameIn = createEl('input', { type: 'text', value: c.full_name, required: true });
  const ccSel = createEl('select', {}, ...COUNTRY_CODES.map((x) => createEl('option', { value: x.code, selected: x.code === c.phone_country_code }, x.label)));
  const phoneIn = createEl('input', { type: 'tel', dir: 'ltr', value: c.phone_local, required: true });
  const emailIn = createEl('input', { type: 'email', dir: 'ltr', value: c.email || '' });
  const ageIn = createEl('input', { type: 'number', value: c.age || '' });
  const idTypeSel = createEl('select', {}, createEl('option', { value: '' }, '—'), ...Object.entries(ID_TYPE_AR).map(([v, l]) => createEl('option', { value: v, selected: c.id_type === v }, l)));
  const idNumIn = createEl('input', { type: 'text', dir: 'ltr', value: c.id_number || '' });
  const mktChk = createEl('input', { type: 'checkbox', checked: Boolean(c.marketing_consent) });
  const notesIn = createEl('textarea', { value: c.notes || '' });
  const errEl = createEl('p', { className: 'error-inline' });

  const editForm = createEl(
    'form',
    {
      className: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        try {
          await apiRequest(`/api/ops/customers/${c.id}`, {
            method: 'PUT',
            body: {
              full_name: nameIn.value,
              phone_country_code: ccSel.value,
              phone_local: phoneIn.value,
              email: emailIn.value,
              age: ageIn.value,
              id_type: idTypeSel.value,
              id_number: idNumIn.value,
              marketing_consent: mktChk.checked,
              notes: notesIn.value,
            },
          });
          modal.close();
          ctx.setFeedback(`تم تحديث ملف العميل "${nameIn.value}" وتسجيل التعديل في سجل النظام.`, 'success');
          ctx.refresh();
        } catch (err) {
          errEl.textContent = err.message;
        }
      },
    },
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'الاسم الكامل', nameIn), createEl('label', { className: 'field-label' }, 'رقم الهاتف', createEl('div', { className: 'phone-group' }, ccSel, phoneIn))),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'البريد الإلكتروني', emailIn), createEl('label', { className: 'field-label' }, 'السن', ageIn)),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'نوع الهوية (إداري فقط)', idTypeSel), createEl('label', { className: 'field-label' }, 'رقم الهوية (لا يُصدَّر تسويقيًا)', idNumIn)),
    createEl('label', { className: 'checkbox-row' }, mktChk, createEl('span', {}, 'موافق على استقبال العروض والخصومات والباقات')),
    createEl('label', { className: 'field-label' }, 'ملاحظات داخلية', notesIn),
    errEl,
    createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit' }, 'حفظ التصحيح'))
  );

  const historyList = bookings.length
    ? createEl(
        'ul',
        { className: 'section-list' },
        ...bookings.map((b) =>
          createEl(
            'li',
            {},
            createEl(
              'div',
              { className: 'list-row' },
              createEl('div', {}, createEl('strong', { dir: 'ltr' }, b.booking_code), ` · ${b.hall_name} (${EXPERIENCE_AR[b.experience_type]})`, createEl('div', { className: 'small muted tabular' }, `${b.booking_date} · ${b.start_time} – ${b.end_time} · ${b.player_count === 2 ? 'لاعبان' : 'لاعب واحد'} · ${formatCurrency(b.price_snapshot)}`)),
              createEl('span', { className: `badge ${b.status}` }, BOOKING_STATUS_AR[b.status])
            )
          )
        )
      )
    : createEl('p', { className: 'muted' }, 'لا توجد حجوزات مسجلة لهذا العميل.');

  const modal = openModal(`ملف العميل: ${c.full_name}`, [
    editForm,
    createEl('div', { className: 'mt-2' }, createEl('h3', {}, `سجل الحجوزات (${bookings.length})`), historyList),
  ]);
}

export async function renderOpsCustomers(ctx) {
  const qs = new URLSearchParams();
  if (custFilter.search) qs.set('search', custFilter.search);
  if (custFilter.experience) qs.set('experience', custFilter.experience);
  if (custFilter.consent) qs.set('consent', custFilter.consent);
  if (custFilter.last_visit_from) qs.set('last_visit_from', custFilter.last_visit_from);
  if (custFilter.last_visit_to) qs.set('last_visit_to', custFilter.last_visit_to);

  const res = await apiRequest(`/api/ops/customers?${qs.toString()}`);
  const customers = res.customers || [];

  const searchIn = createEl('input', { type: 'search', value: custFilter.search, placeholder: 'الاسم أو الهاتف أو رقم الحجز...' });
  const expSel = createEl('select', {}, createEl('option', { value: '' }, 'كل التجارب'), createEl('option', { value: 'hunting', selected: custFilter.experience === 'hunting' }, 'صيد'), createEl('option', { value: 'shooting', selected: custFilter.experience === 'shooting' }, 'رماية'));
  const consentSel = createEl('select', {}, createEl('option', { value: '' }, 'الكل'), createEl('option', { value: 'true', selected: custFilter.consent === 'true' }, 'موافق على العروض'), createEl('option', { value: 'false', selected: custFilter.consent === 'false' }, 'غير موافق'));
  const lvFromIn = createEl('input', { type: 'date', value: custFilter.last_visit_from });

  const exportBtn = ctx.isAdmin
    ? makeButton('تصدير الموافقين على العروض (CSV بدون هوية)', () => {
        window.location.href = '/api/admin/customers/export-marketing';
      }, 'success compact', 'download')
    : null;

  const filterForm = createEl(
    'form',
    {
      className: 'panel',
      onsubmit: (e) => {
        e.preventDefault();
        custFilter = {
          search: searchIn.value.trim(),
          experience: expSel.value,
          consent: consentSel.value,
          last_visit_from: lvFromIn.value,
          last_visit_to: '',
        };
        ctx.refresh();
      },
    },
    createEl(
      'div',
      { className: 'grid-3' },
      createEl('label', { className: 'field-label' }, 'بحث', searchIn),
      createEl('label', { className: 'field-label' }, 'التجربة', expSel),
      createEl('label', { className: 'field-label' }, 'الموافقة التسويقية', consentSel)
    ),
    createEl(
      'div',
      { className: 'card-head mt-1' },
      createEl('div', { className: 'action-row' }, createEl('label', { className: 'field-label nowrap', style: 'display:flex; align-items:center; gap:0.4rem;' }, 'آخر زيارة من:', lvFromIn), createEl('button', { type: 'submit', className: 'compact' }, 'تصفية'), makeButton('إعادة ضبط', () => { custFilter = { search: '', experience: '', consent: '', last_visit_from: '', last_visit_to: '' }; ctx.refresh(); }, 'secondary compact')),
      exportBtn
    )
  );

  const rows = customers.map((c) =>
    createEl(
      'tr',
      {},
      createEl('td', {}, createEl('strong', {}, c.full_name), c.email ? createEl('div', { className: 'small muted', dir: 'ltr' }, c.email) : null),
      createEl('td', { dir: 'ltr', style: 'white-space:nowrap;' }, c.phone_normalized),
      createEl('td', {}, c.experiences.length ? c.experiences.join(' / ') : '—'),
      createEl('td', { className: 'tabular' }, `${c.total_bookings} (حضور: ${c.attended_count})`),
      createEl('td', { className: 'tabular' }, c.last_visit_date || '—'),
      createEl('td', {}, createEl('span', { className: `badge ${c.marketing_consent ? 'green' : 'neutral'}` }, c.marketing_consent ? 'موافق' : 'غير موافق')),
      createEl('td', {}, makeButton('عرض وتعديل', () => openCustomerModal(ctx, c.id), 'secondary compact', 'edit'))
    )
  );

  const table = createEl(
    'div',
    { className: 'table-wrap' },
    createEl(
      'table',
      {},
      createEl('thead', {}, createEl('tr', {},
        createEl('th', {}, 'العميل'),
        createEl('th', {}, 'رقم الهاتف'),
        createEl('th', {}, 'التجارب'),
        createEl('th', {}, 'الحجوزات'),
        createEl('th', {}, 'آخر زيارة'),
        createEl('th', {}, 'العروض'),
        createEl('th', {}, 'الملف')
      )),
      createEl('tbody', {}, rows.length ? rows : createEl('tr', {}, createEl('td', { colSpan: 7, style: 'text-align:center; padding:1.5rem;' }, 'لا يوجد عملاء مطابقون.')))
    )
  );

  return [
    buildHero('ملفات العملاء والعروض', 'قاعدة بيانات العملاء الموحّدة', 'تُربط الحجوزات تلقائيًا بنفس ملف العميل عبر رقم الهاتف. بيانات الهوية محفوظة للاستخدام الإداري فقط ولا تدخل إطلاقًا ضمن قوائم تصدير الحملات.'),
    filterForm,
    table,
  ];
}
