import { apiRequest, formatCurrency, formatWaitMinutes, formatDateTimeShort } from './api.js';
import { createEl, makeButton, makeIcon, buildHero, buildMetricsStrip, buildNotice } from './dom.js';
import { BOOKING_STATUS_AR, HALL_STATUS_AR, EXPERIENCE_AR, COUNTRY_CODES, ID_TYPE_AR } from './constants.js';

const app = document.getElementById('app');

const state = {
  tab: 'book', // 'book' | 'lookup'
  config: null,
  live: null,
  step: 1, // 1: exp+date, 2: hall+slot, 3: players, 4: customer+review, 5: confirmation
  experience: 'hunting',
  date: '',
  availability: null,
  selectedHall: null,
  selectedSlot: null,
  playerCount: 1,
  twoPlayerReason: '',
  confirmKnownTogether: false,
  customer: {
    full_name: '',
    phone_country_code: '+966',
    phone_local: '',
    email: '',
    age: '',
    id_type: '',
    id_number: '',
    marketing_consent: false, // ALWAYS unchecked by default!
  },
  reviewMode: false,
  confirmation: null,
  feedback: null,
  lookupCode: '',
  lookupCountryCode: '+966',
  lookupPhone: '',
  lookupResult: null,
  lookupError: null,
};

function renderTopbar() {
  const navBook = makeButton('حجز تجربة', () => {
    state.tab = 'book';
    render();
  }, '', 'calendar');
  if (state.tab === 'book') navBook.ariaCurrent = 'page';

  const navLookup = makeButton('الاستعلام عن حجز', () => {
    state.tab = 'lookup';
    render();
  }, '', 'search');
  if (state.tab === 'lookup') navLookup.ariaCurrent = 'page';

  const staffLink = createEl(
    'a',
    { href: '/login.html', className: 'btn secondary compact' },
    makeIcon('shield', 14),
    'بوابة الإدارة والاستقبال'
  );

  return createEl(
    'header',
    { className: 'topbar' },
    createEl(
      'div',
      { className: 'topbar-inner' },
      createEl(
        'div',
        { className: 'brand' },
        createEl('span', { className: 'brand-mark' }, makeIcon('target', 18)),
        createEl('span', {}, state.config?.center_name || 'مركز حائل للصيد والرماية')
      ),
      createEl('nav', { className: 'nav-pills', ariaLabel: 'التنقل الرئيسي' }, navBook, navLookup),
      createEl('div', { className: 'user-actions' }, staffLink)
    )
  );
}

function renderLiveBoard() {
  if (!state.live) return null;
  const hallCards = state.live.halls.map((h) => {
    const statusKey = h.display_status || h.live_status;
    const priceRow = state.config?.show_prices
      ? createEl('div', { className: 'small muted tabular' }, `لاعب واحد: ${formatCurrency(h.price_1_player)} · لاعبان: ${formatCurrency(h.price_2_players)}`)
      : createEl('div', { className: 'small muted' }, 'الأسعار عند الوصول أو التواصل مع الاستقبال');

    return createEl(
      'div',
      { className: `panel accent-right ${statusKey === 'available' ? 'green' : statusKey === 'out_of_service' ? 'danger' : statusKey === 'closed_now' ? 'muted' : ''}`, style: 'margin:0; padding:1rem 1.1rem;' },
      createEl(
        'div',
        { className: 'card-head' },
        createEl('strong', {}, h.name_ar),
        createEl('span', { className: `badge ${statusKey}` }, HALL_STATUS_AR[statusKey] || statusKey)
      ),
      createEl('div', { className: 'small mt-1' }, h.outside_hours ? 'الحالة: ' : 'الانتظار التقديري: ', createEl('strong', { className: 'tabular' }, h.outside_hours ? (h.next_available_slot ? `يفتح ${h.next_available_slot.start_time}` : 'مغلق حاليًا') : formatWaitMinutes(h.estimated_wait_minutes))),
      createEl('div', { className: 'small muted' }, h.wait_note_ar),
      priceRow
    );
  });

  return createEl(
    'section',
    { className: 'panel' },
    createEl(
      'div',
      { className: 'card-head mb-1' },
      createEl('div', {}, createEl('h3', {}, 'الحالة المباشرة للقاعات ووقت الانتظار'), createEl('p', { className: 'muted small' }, `توقيت حائل (Asia/Riyadh) · آخر تحديث: ${formatDateTimeShort(state.live.last_updated_at)}`)),
      makeButton('تحديث', async () => {
        await loadLiveStatus();
        render();
      }, 'secondary compact', 'refresh')
    ),
    createEl('div', { className: 'grid-3' }, ...hallCards)
  );
}

function renderStepper() {
  const steps = [
    [1, '1. التجربة واليوم'],
    [2, '2. القاعة والموعد'],
    [3, '3. عدد اللاعبين'],
    [4, '4. البيانات والمراجعة'],
    [5, '5. التأكيد'],
  ];
  return createEl(
    'div',
    { className: 'stepper' },
    ...steps.map(([num, label]) =>
      createEl(
        'div',
        { className: `step-pill ${state.step === num ? 'active' : state.step > num ? 'done' : ''}` },
        label
      )
    )
  );
}

async function loadAvailability() {
  state.feedback = null;
  state.availability = await apiRequest(`/api/public/availability?date=${encodeURIComponent(state.date)}&experience=${encodeURIComponent(state.experience)}`);
}

async function loadLiveStatus() {
  state.live = await apiRequest('/api/public/live-status');
}

function renderStep1() {
  const huntCard = createEl(
    'button',
    {
      type: 'button',
      className: `choice-card ${state.experience === 'hunting' ? 'selected' : ''}`,
      onclick: () => {
        state.experience = 'hunting';
        state.selectedHall = null;
        state.selectedSlot = null;
        render();
      },
    },
    createEl('span', { className: 'title' }, 'تجربة الصيد (محاكاة)'),
    createEl('span', { className: 'muted' }, 'قاعتان مستقلتان: قاعة الصيد 1 وقاعة الصيد 2 — حصرية كاملة للجلسة.')
  );

  const shootCard = createEl(
    'button',
    {
      type: 'button',
      className: `choice-card ${state.experience === 'shooting' ? 'selected' : ''}`,
      onclick: () => {
        state.experience = 'shooting';
        state.selectedHall = null;
        state.selectedSlot = null;
        render();
      },
    },
    createEl('span', { className: 'title' }, 'تجربة الرماية (محاكاة)'),
    createEl('span', { className: 'muted' }, 'قاعة الرماية المجهزة بأهداف متحركة وتقييم دقة فوري.')
  );

  const dateInput = createEl('input', {
    type: 'date',
    value: state.date,
    min: state.config.today,
    onchange: (e) => {
      state.date = e.target.value;
      state.selectedHall = null;
      state.selectedSlot = null;
    },
  });

  const nextBtn = makeButton('عرض المواعيد المتاحة', async () => {
    if (!state.date) {
      state.feedback = { type: 'error', message: 'يرجى اختيار اليوم المطلوب.' };
      return render();
    }
    try {
      await loadAvailability();
      state.step = 2;
      render();
    } catch (err) {
      state.feedback = { type: 'error', message: err.message };
      render();
    }
  });

  return createEl(
    'section',
    { className: 'panel' },
    createEl('h2', {}, 'الخطوة 1: اختر التجربة واليوم المطلوب'),
    createEl('div', { className: 'grid-2 mt-1' }, huntCard, shootCard),
    createEl(
      'div',
      { className: 'mt-2', style: 'max-width: 20rem;' },
      createEl('label', { className: 'field-label' }, 'اليوم المطلوب (توقيت حائل Asia/Riyadh)', dateInput)
    ),
    createEl('p', { className: 'muted small mt-1' }, `مدة التجربة: ${state.config.session_duration_minutes} دقيقة + ${state.config.prep_duration_minutes} دقائق تجهيز (محجوبة تلقائيًا). الدفع عند الوصول فقط.`),
    createEl('div', { className: 'action-row mt-2' }, nextBtn)
  );
}

function renderStep2() {
  const halls = state.availability?.halls || [];
  const hallBlocks = halls.map((h) => {
    const slotBtns = h.slots.length > 0
      ? h.slots.map((s) => {
          const isSelected = state.selectedHall?.id === h.id && state.selectedSlot?.start_time === s.start_time;
          return createEl(
            'button',
            {
              type: 'button',
              className: `slot-btn ${isSelected ? 'selected' : ''}`,
              onclick: () => {
                state.selectedHall = h;
                state.selectedSlot = s;
                render();
              },
            },
            createEl('span', { className: 'tabular', dir: 'ltr' }, `${s.start_time} – ${s.end_time}`),
            createEl('span', { className: 'slot-sub' }, s.shift_name_ar)
          );
        })
      : [buildNotice('لا توجد مواعيد متاحة في هذه القاعة لهذا اليوم. جرب يومًا آخر أو قاعة أخرى.', 'warn')];

    const priceBadge = state.config.show_prices
      ? createEl('span', { className: 'badge blue tabular' }, `لاعب: ${formatCurrency(h.price_1_player)} · لاعبان: ${formatCurrency(h.price_2_players)}`)
      : null;

    return createEl(
      'div',
      { className: 'panel accent-right blue', style: 'margin:0.85rem 0 0;' },
      createEl(
        'div',
        { className: 'card-head' },
        createEl('div', {}, createEl('h3', {}, h.name_ar), createEl('p', { className: 'muted small' }, h.description_ar || '')),
        createEl('div', { className: 'action-row' }, priceBadge, createEl('span', { className: `badge ${h.live_status}` }, HALL_STATUS_AR[h.live_status]))
      ),
      createEl('div', { className: h.slots.length ? 'slots-grid' : 'mt-1' }, ...slotBtns)
    );
  });

  const backBtn = makeButton('تغيير التجربة / اليوم', () => {
    state.step = 1;
    state.feedback = null;
    render();
  }, 'secondary');

  const nextBtn = makeButton('متابعة لاختيار عدد اللاعبين', () => {
    if (!state.selectedHall || !state.selectedSlot) {
      state.feedback = { type: 'error', message: 'يرجى اختيار قاعة وموعد متاح.' };
      return render();
    }
    state.feedback = null;
    state.step = 3;
    render();
  });

  return createEl(
    'section',
    { className: 'panel' },
    createEl(
      'div',
      { className: 'card-head' },
      createEl('div', {}, createEl('h2', { style: 'margin:0' }, 'الخطوة 2: اختر القاعة والموعد المتاح'), createEl('p', { className: 'muted small' }, `تجربة ${EXPERIENCE_AR[state.experience]} · يوم ${state.date} · المعروض هو وقت التجربة الفعلي (تم استبعاد وقت التجهيز والإغلاقات).`))
    ),
    ...hallBlocks,
    createEl('div', { className: 'action-row mt-2' }, nextBtn, backBtn)
  );
}

function renderStep3() {
  const showPrices = state.config.show_prices;
  const p1Card = createEl(
    'button',
    {
      type: 'button',
      className: `choice-card ${state.playerCount === 1 ? 'selected' : ''}`,
      onclick: () => {
        state.playerCount = 1;
        state.confirmKnownTogether = false;
        render();
      },
    },
    createEl('span', { className: 'title' }, 'لاعب واحد (الوضع العادي)'),
    createEl('span', { className: 'muted' }, 'تُحجز القاعة بالكامل وحصريًا لك طوال مدة الجلسة، دون أي مشارك آخر.'),
    showPrices ? createEl('strong', { className: 'tabular' }, formatCurrency(state.selectedHall.price_1_player)) : null
  );

  const p2Card = createEl(
    'button',
    {
      type: 'button',
      className: `choice-card ${state.playerCount === 2 ? 'selected' : ''}`,
      onclick: () => {
        state.playerCount = 2;
        render();
      },
    },
    createEl('span', { className: 'title' }, 'لاعبان معًا (مناسبة أو سباق)'),
    createEl('span', { className: 'muted' }, 'يُسمح بلاعبَين ضمن الحجز نفسه بشرط أن يعرفا بعضهما ويأتيا معًا (إخوة أو أصدقاء).'),
    showPrices ? createEl('strong', { className: 'tabular' }, formatCurrency(state.selectedHall.price_2_players)) : null
  );

  let twoPlayerExtra = null;
  if (state.playerCount === 2) {
    const chk = createEl('input', {
      type: 'checkbox',
      checked: state.confirmKnownTogether,
      onchange: (e) => { state.confirmKnownTogether = e.target.checked; },
    });
    const reasonInput = createEl('input', {
      type: 'text',
      value: state.twoPlayerReason,
      placeholder: 'مثال: إخوة / أصدقاء — سباق تحدي',
      oninput: (e) => { state.twoPlayerReason = e.target.value; },
    });
    twoPlayerExtra = createEl(
      'div',
      { className: 'stack mt-2' },
      createEl('label', { className: 'checkbox-row' }, chk, createEl('span', {}, 'أؤكد أن اللاعبَين يعرفان بعضهما وسيحضران معًا في المناسبة أو السباق ضمن نفس الحجز.')),
      createEl('label', { className: 'field-label' }, 'تفاصيل المناسبة / العلاقة (اختياري)', reasonInput)
    );
  }

  return createEl(
    'section',
    { className: 'panel' },
    createEl('h2', {}, 'الخطوة 3: عدد اللاعبين وحصرية القاعة'),
    buildNotice('القاعة تُحجز بالكامل للجلسة حتى مع لاعب واحد — لا يظهر أي مكان إضافي داخل قاعتك لعميل آخر.', 'info'),
    createEl('div', { className: 'grid-2' }, p1Card, p2Card),
    twoPlayerExtra,
    createEl(
      'div',
      { className: 'action-row mt-2' },
      makeButton('متابعة لبيانات العميل', () => {
        if (state.playerCount === 2 && !state.confirmKnownTogether) {
          state.feedback = { type: 'error', message: 'يرجى تأكيد أن اللاعبَين يعرفان بعضهما ويأتيان معًا.' };
          return render();
        }
        state.feedback = null;
        state.reviewMode = false;
        state.step = 4;
        render();
      }),
      makeButton('رجوع لاختيار الموعد', () => {
        state.step = 2;
        state.feedback = null;
        render();
      }, 'secondary')
    )
  );
}

function renderStep4() {
  const cfg = state.config;
  const c = state.customer;

  if (state.reviewMode) {
    const priceVal = state.playerCount === 2 ? state.selectedHall.price_2_players : state.selectedHall.price_1_player;
    const summaryItems = [
      ['التجربة', EXPERIENCE_AR[state.experience]],
      ['القاعة', state.selectedHall.name_ar],
      ['التاريخ', state.date],
      ['وقت التجربة (حائل)', `${state.selectedSlot.start_time} – ${state.selectedSlot.end_time}`],
      ['عدد اللاعبين', state.playerCount === 2 ? `لاعبان معًا (${state.twoPlayerReason || 'مناسبة/سباق'})` : 'لاعب واحد (قاعة حصرية)'],
      ['الاسم الكامل', c.full_name],
      ['رقم الهاتف', createEl('span', { className: 'ltr-inline' }, `${c.phone_country_code} ${c.phone_local}`)],
      ['البريد الإلكتروني', c.email || '—'],
      ['السن', c.age || '—'],
      ['الهوية', c.id_number ? `${ID_TYPE_AR[c.id_type]} — ${c.id_number}` : '—'],
      ['الموافقة على العروض', c.marketing_consent ? 'نعم — موافق على استلام العروض' : 'لا (لن يمنع إتمام الحجز)'],
      ['طريقة الدفع', 'الدفع في المقر عند الوصول'],
    ];
    if (cfg.show_prices) summaryItems.push(['السعر التقديري', formatCurrency(priceVal)]);

    const confirmBtn = makeButton('تأكيد الحجز وإصدار رقم الحجز', async () => {
      confirmBtn.disabled = true;
      state.feedback = null;
      try {
        const res = await apiRequest('/api/public/bookings', {
          method: 'POST',
          body: {
            hall_id: state.selectedHall.id,
            booking_date: state.date,
            start_time: state.selectedSlot.start_time,
            player_count: state.playerCount,
            two_player_reason: state.twoPlayerReason,
            confirm_known_together: state.confirmKnownTogether,
            customer: {
              full_name: c.full_name,
              phone_country_code: c.phone_country_code,
              phone_local: c.phone_local,
              email: c.email,
              age: c.age,
              id_type: c.id_type,
              id_number: c.id_number,
              marketing_consent: c.marketing_consent,
            },
          },
        });
        state.confirmation = res.booking;
        state.step = 5;
        await loadLiveStatus();
        render();
      } catch (err) {
        confirmBtn.disabled = false;
        state.feedback = { type: 'error', message: err.message };
        if (err.status === 409) {
          // Refresh slots so customer sees updated availability immediately!
          await loadAvailability().catch(() => {});
          state.selectedSlot = null;
        }
        render();
      }
    }, 'success', 'check');

    return createEl(
      'section',
      { className: 'panel' },
      createEl('h2', {}, 'مراجعة تفاصيل الحجز قبل التأكيد'),
      buildNotice('الدفع يتم في المقر عند الوصول فقط — لا توجد بوابة دفع إلكتروني ولا يُطلب إدخال أي بطاقة بنكية.', 'info'),
      createEl(
        'div',
        { className: 'kv-grid' },
        ...summaryItems.map(([k, v]) =>
          createEl('div', { className: 'kv-item' }, createEl('div', { className: 'kv-label' }, k), createEl('div', { className: 'kv-value' }, v))
        )
      ),
      createEl(
        'div',
        { className: 'action-row mt-2' },
        confirmBtn,
        makeButton('تعديل البيانات', () => {
          state.reviewMode = false;
          render();
        }, 'secondary'),
        state.selectedSlot === null
          ? makeButton('اختيار موعد آخر', () => {
              state.step = 2;
              render();
            }, 'secondary')
          : null
      )
    );
  }

  // Dedicated Customer Details Form (no password / account needed!)
  const nameIn = createEl('input', { type: 'text', value: c.full_name, required: true, placeholder: 'الاسم الثلاثي أو الكامل', oninput: (e) => { c.full_name = e.target.value; } });
  const ccSel = createEl(
    'select',
    { value: c.phone_country_code, onchange: (e) => { c.phone_country_code = e.target.value; } },
    ...COUNTRY_CODES.map((x) => createEl('option', { value: x.code, selected: x.code === c.phone_country_code }, x.label))
  );
  const phoneIn = createEl('input', { type: 'tel', dir: 'ltr', value: c.phone_local, required: true, placeholder: '501234567', oninput: (e) => { c.phone_local = e.target.value; } });
  const emailIn = createEl('input', { type: 'email', dir: 'ltr', value: c.email, placeholder: 'name@example.com', required: cfg.require_email, oninput: (e) => { c.email = e.target.value; } });
  const ageIn = createEl('input', { type: 'number', min: 5, max: 120, value: c.age, placeholder: 'مثال: 26', required: cfg.require_age, oninput: (e) => { c.age = e.target.value; } });
  const idTypeSel = createEl(
    'select',
    { value: c.id_type, required: cfg.require_id_document, onchange: (e) => { c.id_type = e.target.value; } },
    createEl('option', { value: '' }, 'اختر نوع الهوية'),
    ...Object.entries(ID_TYPE_AR).map(([val, lbl]) => createEl('option', { value: val, selected: c.id_type === val }, lbl))
  );
  const idNumIn = createEl('input', { type: 'text', dir: 'ltr', value: c.id_number, placeholder: 'رقم الهوية / الإقامة / الجواز', required: cfg.require_id_document, oninput: (e) => { c.id_number = e.target.value; } });
  const mktChk = createEl('input', {
    type: 'checkbox',
    checked: c.marketing_consent,
    onchange: (e) => { c.marketing_consent = e.target.checked; },
  });

  const form = createEl(
    'form',
    {
      className: 'stack',
      noValidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const nameTrim = c.full_name.trim();
        if (nameTrim.length < 2) {
          state.feedback = { type: 'error', message: 'الاسم الكامل إلزامي (حرفان على الأقل).' };
          return render();
        }
        const digits = String(c.phone_local || '').replace(/[^\d]/g, '').replace(/^0+/, '');
        if (digits.length < 7 || digits.length > 13) {
          state.feedback = { type: 'error', message: 'يرجى إدخال رقم هاتف صحيح (7 إلى 13 رقمًا).' };
          return render();
        }
        if (c.phone_country_code === '+966' && (digits.length !== 9 || !digits.startsWith('5'))) {
          state.feedback = { type: 'error', message: 'رقم الجوال السعودي يجب أن يتكون من 9 أرقام تبدأ بـ 5 (مثال: 501234567).' };
          return render();
        }
        if (cfg.require_email && !c.email.trim()) {
          state.feedback = { type: 'error', message: 'البريد الإلكتروني مطلوب حسب إعدادات المركز الحالية.' };
          return render();
        }
        if (c.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email.trim())) {
          state.feedback = { type: 'error', message: 'صيغة البريد الإلكتروني غير صحيحة.' };
          return render();
        }
        if (cfg.require_age && !String(c.age).trim()) {
          state.feedback = { type: 'error', message: 'حقل السن مطلوب حسب إعدادات المركز الحالية.' };
          return render();
        }
        if (cfg.require_id_document && (!c.id_type || !c.id_number.trim())) {
          state.feedback = { type: 'error', message: 'نوع ورقم الهوية مطلوبان حسب إعدادات المركز الحالية.' };
          return render();
        }
        state.feedback = null;
        state.reviewMode = true;
        render();
      },
    },
    createEl(
      'div',
      { className: 'grid-2' },
      createEl('label', { className: 'field-label' }, createEl('span', {}, 'الاسم الكامل ', createEl('span', { className: 'req-star' }, '*')), nameIn),
      createEl('label', { className: 'field-label' }, createEl('span', {}, 'رقم الهاتف مع مفتاح الدولة ', createEl('span', { className: 'req-star' }, '*')), createEl('div', { className: 'phone-group' }, ccSel, phoneIn))
    ),
    createEl(
      'div',
      { className: 'grid-2' },
      createEl('label', { className: 'field-label' }, createEl('span', {}, 'البريد الإلكتروني ', cfg.require_email ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), emailIn),
      createEl('label', { className: 'field-label' }, createEl('span', {}, 'السن ', cfg.require_age ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), ageIn)
    ),
    createEl(
      'div',
      { className: 'grid-2' },
      createEl('label', { className: 'field-label' }, createEl('span', {}, 'نوع الهوية ', cfg.require_id_document ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), idTypeSel),
      createEl('label', { className: 'field-label' }, createEl('span', {}, 'رقم الهوية ', cfg.require_id_document ? createEl('span', { className: 'req-star' }, '*') : '(اختياري)'), idNumIn)
    ),
    createEl(
      'label',
      { className: 'checkbox-row' },
      mktChk,
      createEl('span', {}, 'أوافق على استقبال العروض والخصومات والباقات التسويقية (اختياري وغير محدد مسبقًا — عدم الموافقة لا يمنع إتمام الحجز).')
    ),
    createEl('p', { className: 'muted small' }, 'لا يلزم إنشاء حساب أو كلمة مرور لإتمام الحجز. تُحفظ بيانات الهوية للاستخدام الإداري فقط ولا تُشارك في قوائم الحملات التسويقية.'),
    createEl(
      'div',
      { className: 'action-row mt-1' },
      createEl('button', { type: 'submit' }, 'مراجعة تفاصيل الحجز'),
      makeButton('رجوع لاختيار اللاعبين', () => {
        state.step = 3;
        render();
      }, 'secondary')
    )
  );

  return createEl(
    'section',
    { className: 'panel' },
    createEl('h2', {}, 'الخطوة 4: بيانات العميل'),
    form
  );
}

function renderStep5() {
  const b = state.confirmation;
  const items = [
    ['العميل', b.customer_name],
    ['القاعة', b.hall_name],
    ['التجربة', EXPERIENCE_AR[b.experience_type]],
    ['اليوم', b.booking_date],
    ['وقت التجربة (حائل)', `${b.start_time} – ${b.end_time}`],
    ['عدد اللاعبين', b.player_count === 2 ? `لاعبان معًا` : 'لاعب واحد (قاعة حصرية)'],
    ['طريقة الدفع', 'الدفع في المقر عند الوصول'],
  ];
  if (b.show_price && b.price != null) {
    items.push(['المبلغ المستحق عند الوصول', formatCurrency(b.price)]);
  }

  return createEl(
    'div',
    {},
    createEl(
      'div',
      { className: 'dark-banner' },
      createEl('div', { className: 'badge green' }, makeIcon('check', 14), 'تم تأكيد الحجز بنجاح'),
      createEl('div', { className: 'mt-1' }, createEl('div', { className: 'small', style: 'color:#a1a1aa' }, 'رقم الحجز الفريد'), createEl('div', { className: 'code-display' }, b.booking_code)),
      createEl('p', { className: 'banner-sub' }, 'يرجى حفظ رقم الحجز لإبرازه عند الاستقبال. الدفع يتم في المقر عند الوصول — لا يوجد سداد إلكتروني.'),
      createEl(
        'div',
        { className: 'action-row' },
        makeButton('حجز تجربة جديدة', () => {
          state.step = 1;
          state.selectedHall = null;
          state.selectedSlot = null;
          state.confirmation = null;
          state.reviewMode = false;
          state.customer.marketing_consent = false;
          render();
        }, 'secondary'),
        makeButton('طباعة الملخص', () => window.print(), 'ghost')
      )
    ),
    createEl(
      'section',
      { className: 'panel mt-1' },
      createEl('h3', {}, 'ملخص الحجز'),
      createEl(
        'div',
        { className: 'kv-grid' },
        ...items.map(([k, v]) => createEl('div', { className: 'kv-item' }, createEl('div', { className: 'kv-label' }, k), createEl('div', { className: 'kv-value' }, v)))
      )
    )
  );
}

function renderLookupTab() {
  const codeIn = createEl('input', {
    type: 'text',
    dir: 'ltr',
    value: state.lookupCode,
    placeholder: 'مثال: HL-20261227-0001',
    oninput: (e) => { state.lookupCode = e.target.value; },
  });
  const ccSel = createEl(
    'select',
    {
      value: state.lookupCountryCode,
      onchange: (e) => { state.lookupCountryCode = e.target.value; },
    },
    ...COUNTRY_CODES.map((x) => createEl('option', { value: x.code, selected: x.code === state.lookupCountryCode }, x.label))
  );
  const phoneIn = createEl('input', {
    type: 'tel',
    dir: 'ltr',
    value: state.lookupPhone,
    placeholder: '501234567',
    oninput: (e) => { state.lookupPhone = e.target.value; },
  });

  const form = createEl(
    'form',
    {
      className: 'stack',
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        state.lookupError = null;
        state.lookupResult = null;
        if (!state.lookupCode.trim() || !state.lookupPhone.trim()) {
          state.lookupError = 'يرجى إدخال رقم الحجز ورقم الهاتف المسجل.';
          return render();
        }
        try {
          const res = await apiRequest('/api/public/bookings/lookup', {
            method: 'POST',
            body: {
              booking_code: state.lookupCode,
              phone_country_code: state.lookupCountryCode,
              phone_local: state.lookupPhone,
            },
          });
          state.lookupResult = res.booking;
        } catch (err) {
          state.lookupError = err.message;
        }
        render();
      },
    },
    createEl(
      'div',
      { className: 'grid-2' },
      createEl('label', { className: 'field-label' }, 'رقم الحجز', codeIn),
      createEl('label', { className: 'field-label' }, 'رقم الهاتف المسجل في الحجز', createEl('div', { className: 'phone-group' }, ccSel, phoneIn))
    ),
    createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit' }, makeIcon('search', 15), 'استعلام عن الحجز'))
  );

  let resultNode = null;
  if (state.lookupResult) {
    const b = state.lookupResult;
    const rows = [
      ['رقم الحجز', b.booking_code],
      ['الحالة', BOOKING_STATUS_AR[b.status] || b.status],
      ['القاعة', b.hall_name],
      ['التجربة', EXPERIENCE_AR[b.experience_type]],
      ['اليوم', b.booking_date],
      ['الوقت (حائل)', `${b.start_time} – ${b.end_time}`],
      ['عدد اللاعبين', b.player_count === 2 ? 'لاعبان معًا' : 'لاعب واحد'],
      ['طريقة الدفع', b.payment_method_label],
    ];
    if (b.show_price && b.price != null) rows.push(['السعر عند الوصول', formatCurrency(b.price)]);

    resultNode = createEl(
      'div',
      { className: 'panel accent-right green mt-2' },
      createEl('div', { className: 'card-head' }, createEl('h3', {}, `تفاصيل الحجز: ${b.booking_code}`), createEl('span', { className: `badge ${b.status}` }, BOOKING_STATUS_AR[b.status])),
      createEl('div', { className: 'kv-grid' }, ...rows.map(([k, v]) => createEl('div', { className: 'kv-item' }, createEl('div', { className: 'kv-label' }, k), createEl('div', { className: 'kv-value' }, v))))
    );
  }

  return createEl(
    'div',
    {},
    buildHero('الاستعلام الآمن', 'تابع تفاصيل حجزك', 'أدخل رقم الحجز ورقم الهاتف المسجل لعرض ملخص حجزك وحالته الحالية (لحماية خصوصية العملاء).'),
    state.lookupError ? buildNotice(state.lookupError, 'error') : null,
    createEl('section', { className: 'panel' }, form),
    resultNode
  );
}

function render() {
  const topbar = renderTopbar();
  let bodyContent;

  if (state.tab === 'lookup') {
    bodyContent = [renderLookupTab()];
  } else {
    const hero = buildHero(
      'حائل · توقيت Asia/Riyadh',
      'احجز قاعة المحاكاة الخاصة بك',
      'تجارب محاكاة الصيد والرماية بحجز حصري للقاعة — الدفع في المقر عند الوصول بدون أي بطاقة بنكية.'
    );
    const metrics = buildMetricsStrip([
      ['مدة التجربة', `${state.config.session_duration_minutes} دقيقة`, 'وقت اللعب الفعلي'],
      ['فترة التجهيز', `${state.config.prep_duration_minutes} دقائق`, 'محجوبة تلقائيًا بعد الجلسة'],
      ['أقصر انتظار حالي', formatWaitMinutes(state.live?.shortest_wait_minutes), 'وفق الحالة الفعلية للقاعات'],
      ['طريقة الدفع', 'عند الوصول', 'لا يوجد دفع إلكتروني'],
    ]);

    let stepNode;
    if (state.step === 1) stepNode = renderStep1();
    else if (state.step === 2) stepNode = renderStep2();
    else if (state.step === 3) stepNode = renderStep3();
    else if (state.step === 4) stepNode = renderStep4();
    else stepNode = renderStep5();

    bodyContent = [
      hero,
      metrics,
      renderLiveBoard(),
      renderStepper(),
      state.feedback ? buildNotice(state.feedback.message, state.feedback.type) : null,
      stepNode,
    ];
  }

  const footer = createEl('p', { className: 'footer-note' }, 'مركز حائل لمحاكاة الصيد والرماية · جميع المواعيد بتوقيت حائل (Asia/Riyadh) · جميع الحقوق محفوظة');
  app.replaceChildren(topbar, createEl('div', { className: 'container' }, ...bodyContent, footer));
}

async function init() {
  try {
    const [config, live] = await Promise.all([
      apiRequest('/api/public/config'),
      apiRequest('/api/public/live-status'),
    ]);
    state.config = config;
    state.live = live;
    state.date = config.today;
    render();
  } catch (err) {
    app.replaceChildren(createEl('div', { className: 'container' }, buildNotice(`تعذر تحميل النظام: ${err.message}`, 'error')));
  }
}

init();
