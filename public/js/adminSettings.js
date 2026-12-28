import { apiRequest } from './api.js';
import { createEl, buildHero, buildNotice } from './dom.js';
import { EXPERIENCE_AR } from './constants.js';

export async function renderAdminSettings(ctx) {
  const [settingsRes, hallsRes] = await Promise.all([
    apiRequest('/api/admin/settings'),
    apiRequest('/api/admin/halls'),
  ]);
  const s = settingsRes.settings;
  const halls = hallsRes.halls || [];

  const centerNameIn = createEl('input', { type: 'text', value: s.center_name, required: true });
  const sessIn = createEl('input', { type: 'number', min: 15, max: 240, value: s.session_duration_minutes, required: true });
  const prepIn = createEl('input', { type: 'number', min: 0, max: 120, value: s.prep_duration_minutes, required: true });
  const showPricesChk = createEl('input', { type: 'checkbox', checked: s.show_prices });
  const reqEmailChk = createEl('input', { type: 'checkbox', checked: s.require_email });
  const reqAgeChk = createEl('input', { type: 'checkbox', checked: s.require_age });
  const reqIdChk = createEl('input', { type: 'checkbox', checked: s.require_id_document });

  const settingsForm = createEl(
    'form',
    {
      className: 'panel stack',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const res = await apiRequest('/api/admin/settings', {
            method: 'PUT',
            body: {
              center_name: centerNameIn.value,
              session_duration_minutes: Number(sessIn.value),
              prep_duration_minutes: Number(prepIn.value),
              show_prices: showPricesChk.checked,
              require_email: reqEmailChk.checked,
              require_age: reqAgeChk.checked,
              require_id_document: reqIdChk.checked,
            },
          });
          const extra = res.alerts_created ? ` وتم إنشاء ${res.alerts_created} تنبيه للمراجعة.` : '';
          ctx.setFeedback(`تم حفظ إعدادات النظام بنجاح وتحديث المواعيد تلقائيًا دون تعديل الكود${extra}`, res.alerts_created ? 'warn' : 'success');
          ctx.refresh();
        } catch (err) {
          ctx.setFeedback(err.message, 'error');
          ctx.refresh();
        }
      },
    },
    createEl('h2', {}, 'إعدادات الجلسة والأسعار وحقول نموذج العميل'),
    createEl('label', { className: 'field-label' }, 'اسم المركز', centerNameIn),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'مدة التجربة (بالدقائق)', sessIn), createEl('label', { className: 'field-label' }, 'وقت التجهيز المحجوب (بالدقائق)', prepIn)),
    createEl('label', { className: 'checkbox-row' }, showPricesChk, createEl('span', {}, 'إظهار الأسعار على موقع الحجز للعملاء (عند الإيقاف تختفي الأسعار مع بقائها محفوظة للإدارة)')),
    createEl('h3', { className: 'mt-1' }, 'التحكم في إلزام حقول بيانات العميل (الاسم والهاتف إلزاميان دائمًا)'),
    createEl('div', { className: 'grid-3' },
      createEl('label', { className: 'checkbox-row' }, reqEmailChk, createEl('span', {}, 'البريد الإلكتروني إلزامي')),
      createEl('label', { className: 'checkbox-row' }, reqAgeChk, createEl('span', {}, 'السن إلزامي')),
      createEl('label', { className: 'checkbox-row' }, reqIdChk, createEl('span', {}, 'نوع ورقم الهوية إلزاميان'))
    ),
    buildNotice('إخفاء حقل من الإلزام يبقيه ظاهرًا كحقل اختياري في نموذج بيانات العميل ولا يلغي وجوده في قاعدة البيانات.', 'info'),
    createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit' }, 'حفظ الإعدادات'))
  );

  const hallForms = halls.map((h) => {
    const nameIn = createEl('input', { type: 'text', value: h.name_ar, required: true });
    const descIn = createEl('input', { type: 'text', value: h.description_ar || '' });
    const p1In = createEl('input', { type: 'number', min: 0, step: '0.01', value: h.price_1_player, required: true });
    const p2In = createEl('input', { type: 'number', min: 0, step: '0.01', value: h.price_2_players, required: true });
    const activeChk = createEl('input', { type: 'checkbox', checked: h.is_active });

    return createEl(
      'form',
      {
        className: 'panel accent-right blue stack',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const res = await apiRequest(`/api/admin/halls/${h.id}`, {
              method: 'PUT',
              body: {
                name_ar: nameIn.value,
                description_ar: descIn.value,
                price_1_player: Number(p1In.value),
                price_2_players: Number(p2In.value),
                is_active: activeChk.checked,
              },
            });
            const extra = res.alerts_created ? ` (تم إنشاء ${res.alerts_created} تنبيه!)` : '';
            ctx.setFeedback(`تم تحديث ${nameIn.value} بنجاح${extra}.`, res.alerts_created ? 'warn' : 'success');
            ctx.refresh();
          } catch (err) {
            ctx.setFeedback(err.message, 'error');
            ctx.refresh();
          }
        },
      },
      createEl('div', { className: 'card-head' }, createEl('h3', {}, `${h.name_ar} (${EXPERIENCE_AR[h.experience_type]})`), createEl('span', { className: 'badge neutral', dir: 'ltr' }, h.code)),
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'اسم القاعة', nameIn), createEl('label', { className: 'field-label' }, 'الوصف المختصر', descIn)),
      createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'سعر اللاعب الواحد (ر.س)', p1In), createEl('label', { className: 'field-label' }, 'سعر اللاعبَين معًا (ر.س)', p2In)),
      createEl('label', { className: 'checkbox-row' }, activeChk, createEl('span', {}, 'القاعة مفعّلة ومتاحة في الحجز')),
      createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit', className: 'compact' }, 'حفظ القاعة والأسعار'))
    );
  });

  return [
    buildHero('إدارة الأدمن', 'القاعات والأسعار وإعدادات الجلسة', 'تعديل جميع الإعدادات التشغيلية والأسعار وإظهارها ومدة التجربة ووقت التجهيز دون الحاجة لتعديل أي كود.'),
    settingsForm,
    createEl('h2', { className: 'mt-2' }, 'إدارة القاعات والأسعار'),
    ...hallForms,
  ];
}
