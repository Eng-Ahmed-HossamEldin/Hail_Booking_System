import { apiRequest } from './api.js';
import { createEl, makeButton, makeIcon, buildNotice } from './dom.js';
import { ROLE_AR } from './constants.js';
import { renderOpsSchedule } from './opsSchedule.js';
import { renderOpsBookings } from './opsBookings.js';
import { renderOpsCustomers } from './opsCustomers.js';
import { renderOpsAlerts } from './opsAlerts.js';
import { renderAdminSettings } from './adminSettings.js';
import { renderAdminCalendar } from './adminCalendar.js';
import { renderAdminSystem } from './adminSystem.js';

const app = document.getElementById('app');

const state = {
  user: null,
  tab: 'schedule',
  openAlertsCount: 0,
  feedback: null,
  selectedDate: '',
};

function setFeedback(message, type = 'info') {
  state.feedback = message ? { message, type } : null;
}

function getCtx() {
  return {
    user: state.user,
    isAdmin: state.user?.role === 'admin',
    selectedDate: state.selectedDate,
    setSelectedDate: (d) => { state.selectedDate = d; },
    setFeedback,
    refresh: () => renderCurrentTab(),
  };
}

function renderTopbar() {
  const isAdmin = state.user.role === 'admin';
  const tabs = [
    ['schedule', 'الجدول اليومي', 'calendar', null],
    ['bookings', 'الحجوزات', 'clipboard', null],
    ['customers', 'العملاء', 'users', null],
    ['alerts', 'التنبيهات', 'alert', state.openAlertsCount > 0 ? state.openAlertsCount : null],
  ];
  if (isAdmin) {
    tabs.push(
      ['calendar', 'تقويم العمل', 'clock', null],
      ['settings', 'القاعات والأسعار', 'settings', null],
      ['system', 'السجل والنسخ', 'db', null]
    );
  }

  const navBtns = tabs.map(([id, label, icon, badge]) => {
    const kids = [makeIcon(icon, 14), label];
    if (badge) kids.push(createEl('span', { className: 'nav-badge' }, String(badge)));
    const btn = createEl(
      'button',
      {
        type: 'button',
        onclick: () => {
          state.tab = id;
          state.feedback = null;
          renderCurrentTab();
        },
      },
      ...kids
    );
    if (state.tab === id) btn.ariaCurrent = 'page';
    return btn;
  });

  const logoutBtn = makeButton('خروج', async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login.html';
  }, 'ghost compact', 'logout');

  const publicLink = createEl('a', { href: '/', className: 'btn secondary compact' }, 'موقع العملاء');

  return createEl(
    'header',
    { className: 'topbar' },
    createEl(
      'div',
      { className: 'topbar-inner' },
      createEl('div', { className: 'brand' }, createEl('span', { className: 'brand-mark' }, makeIcon('target', 16)), 'لوحة الإدارة'),
      createEl('nav', { className: 'nav-pills', ariaLabel: 'أقسام لوحة التحكم' }, ...navBtns),
      createEl(
        'div',
        { className: 'user-actions' },
        createEl('span', { className: 'user-pill' }, createEl('strong', {}, state.user.full_name), ` · ${ROLE_AR[state.user.role] || state.user.role}`),
        publicLink,
        logoutBtn
      )
    )
  );
}

async function renderCurrentTab() {
  try {
    const summary = await apiRequest('/api/ops/dashboard-summary');
    state.openAlertsCount = summary.open_alerts || 0;
    if (!state.selectedDate) state.selectedDate = summary.today;

    const ctx = getCtx();
    let contentNodes = [];
    if (state.tab === 'schedule') contentNodes = await renderOpsSchedule(ctx, summary);
    else if (state.tab === 'bookings') contentNodes = await renderOpsBookings(ctx);
    else if (state.tab === 'customers') contentNodes = await renderOpsCustomers(ctx);
    else if (state.tab === 'alerts') contentNodes = await renderOpsAlerts(ctx);
    else if (state.tab === 'calendar') contentNodes = await renderAdminCalendar(ctx);
    else if (state.tab === 'settings') contentNodes = await renderAdminSettings(ctx);
    else if (state.tab === 'system') contentNodes = await renderAdminSystem(ctx);

    const feedbackNode = state.feedback ? buildNotice(state.feedback.message, state.feedback.type) : null;
    app.replaceChildren(
      renderTopbar(),
      createEl('div', { className: 'container' }, feedbackNode, ...contentNodes)
    );
  } catch (err) {
    if (err.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    app.replaceChildren(
      renderTopbar(),
      createEl('div', { className: 'container' }, buildNotice(err.message, 'error'))
    );
  }
}

async function init() {
  try {
    const me = await apiRequest('/api/auth/me');
    state.user = me.user;
    await renderCurrentTab();
  } catch {
    window.location.href = '/login.html';
  }
}

init();
