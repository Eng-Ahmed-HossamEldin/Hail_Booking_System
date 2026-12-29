import { apiRequest } from './api.js';
import { createEl, makeIcon, makeButton, buildNotice } from './dom.js';

const app = document.getElementById('app');

async function performLogin(email, password, errorNode, submitBtn) {
  errorNode.textContent = '';
  if (submitBtn) submitBtn.disabled = true;
  try {
    await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    window.location.href = '/admin.html';
  } catch (err) {
    if (submitBtn) submitBtn.disabled = false;
    errorNode.textContent = err.message;
  }
}

async function init() {
  // If already signed in, redirect straight to staff portal
  try {
    await apiRequest('/api/auth/me');
    window.location.href = '/admin.html';
    return;
  } catch {
    // not logged in — show login screen
  }

  let demo = { portals: [], customer_portal: { url: '/' } };
  try {
    demo = await apiRequest('/api/auth/demo-accounts');
  } catch {
    // ignore
  }

  const emailIn = createEl('input', {
    type: 'email',
    dir: 'ltr',
    placeholder: 'admin@hail-sim.sa',
    required: true,
    autocomplete: 'username',
  });
  const passIn = createEl('input', {
    type: 'password',
    dir: 'ltr',
    placeholder: '••••••••',
    required: true,
    autocomplete: 'current-password',
  });
  const errorNode = createEl('p', { className: 'error-inline', role: 'alert' });
  const submitBtn = createEl('button', { type: 'submit', style: 'width:100%; height:44px;' }, 'تسجيل الدخول إلى لوحة التحكم');

  const form = createEl(
    'form',
    {
      className: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        performLogin(emailIn.value, passIn.value, errorNode, submitBtn);
      },
    },
    createEl('label', { className: 'field-label' }, 'البريد الإلكتروني', emailIn),
    createEl('label', { className: 'field-label' }, 'كلمة المرور', passIn),
    errorNode,
    submitBtn
  );

  const loginCard = createEl(
    'div',
    { className: 'login-card' },
    createEl('h2', { style: 'margin-bottom:0.35rem' }, 'دخول الموظفين والإدارة'),
    createEl('p', { className: 'muted small mb-1' }, 'العملاء لا يحتاجون إلى حساب لإتمام الحجز أونلاين.'),
    form
  );

  const demoCards = demo.portals.map((p) => {
    const isReception = p.role === 'reception';
    const enterBtn = makeButton(
      `دخول سريع كـ ${isReception ? 'استقبال' : 'أدمن'}`,
      () => {
        emailIn.value = p.email;
        passIn.value = p.password;
        performLogin(p.email, p.password, errorNode, submitBtn);
      },
      isReception ? 'success compact' : 'compact',
      'shield'
    );
    const fillBtn = makeButton('تعبئة الحقول فقط', () => {
      emailIn.value = p.email;
      passIn.value = p.password;
      errorNode.textContent = '';
    }, 'secondary compact');

    return createEl(
      'div',
      { className: `demo-card ${p.role}` },
      createEl('div', { className: 'card-head' }, createEl('strong', {}, p.title_ar), createEl('span', { className: `badge ${isReception ? 'green' : 'blue'}` }, p.role === 'admin' ? 'Admin' : 'Reception')),
      createEl('p', { className: 'muted small', style: 'margin:0' }, p.description_ar),
      createEl('div', { className: 'cred-box' }, createEl('span', {}, `Email: ${p.email}`), createEl('span', {}, `Pass: ${p.password}`)),
      createEl('div', { className: 'action-row' }, enterBtn, fillBtn)
    );
  });

  const customerCard = createEl(
    'div',
    { className: 'demo-card customer' },
    createEl('div', { className: 'card-head' }, createEl('strong', {}, 'بوابة العملاء (عامة)'), createEl('span', { className: 'badge neutral' }, 'بدون تسجيل دخول')),
    createEl('p', { className: 'muted small', style: 'margin:0' }, 'تصفح المواعيد المتاحة، حالة القاعات المباشرة والانتظار، وحجز جلسة صيد أو رماية مع دفع عند الوصول.'),
    createEl('div', { className: 'action-row' }, createEl('a', { href: '/', className: 'btn secondary compact' }, makeIcon('target', 14), 'فتح موقع الحجز للعملاء'))
  );

  const demoColumn = createEl(
    'div',
    { className: 'stack' },
    buildNotice('بيانات تجريبية مخصصة لاستعراض جميع بوابات النظام بنقرة واحدة:', 'info'),
    ...demoCards,
    customerCard
  );

  const shell = createEl(
    'div',
    { className: 'login-shell' },
    createEl(
      'div',
      { className: 'login-box' },
      createEl(
        'div',
        { className: 'login-header' },
        createEl('div', { className: 'login-logo' }, makeIcon('target', 26)),
        createEl('h1', {}, 'مركز حائل لمحاكاة الصيد والرماية'),
        createEl('p', { className: 'muted' }, 'بوابات الدخول التجريبية — الإدارة · الاستقبال · العملاء')
      ),
      createEl('div', { className: 'login-layout' }, loginCard, demoColumn)
    )
  );

  app.replaceChildren(shell);
}

init();
