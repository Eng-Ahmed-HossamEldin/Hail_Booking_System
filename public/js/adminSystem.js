import { apiRequest, formatDateTimeShort } from './api.js';
import { createEl, makeButton, buildHero, buildNotice } from './dom.js';
import { ROLE_AR } from './constants.js';

export async function renderAdminSystem(ctx) {
  const [usersRes, backupsRes, logsRes] = await Promise.all([
    apiRequest('/api/admin/users'),
    apiRequest('/api/admin/backups'),
    apiRequest('/api/admin/audit-logs?limit=80'),
  ]);
  const users = usersRes.users || [];
  const backups = backupsRes.backups || [];
  const logs = logsRes.logs || [];

  // 1. Backups & Restore
  const backupJsonBtn = makeButton('إنشاء نسخة احتياطية فورية (JSON)', async () => {
    try {
      const res = await apiRequest('/api/admin/backups', { method: 'POST', body: { mode: 'json_snapshot' } });
      ctx.setFeedback(`تم إنشاء النسخة الاحتياطية: ${res.backup.file_name}`, 'success');
      ctx.refresh();
    } catch (err) {
      ctx.setFeedback(err.message, 'error');
      ctx.refresh();
    }
  }, '', 'db');

  const backupSqlBtn = makeButton('نسخة SQL Server (.bak)', async () => {
    try {
      const res = await apiRequest('/api/admin/backups', { method: 'POST', body: { mode: 'sql_bak' } });
      ctx.setFeedback(res.backup.warning || `تم إنشاء نسخة SQL Server بنجاح: ${res.backup.file_name}`, res.backup.warning ? 'warn' : 'success');
      ctx.refresh();
    } catch (err) {
      ctx.setFeedback(err.message, 'error');
      ctx.refresh();
    }
  }, 'secondary', 'download');

  const backupRows = backups.map((b) =>
    createEl(
      'tr',
      {},
      createEl('td', { dir: 'ltr', style: 'font-size:0.82rem;' }, b.file_name),
      createEl('td', {}, createEl('span', { className: `badge ${b.backup_type === 'sql_bak' ? 'blue' : 'green'}` }, b.backup_type === 'sql_bak' ? 'SQL .bak' : 'JSON Snapshot')),
      createEl('td', { className: 'tabular small' }, b.size_bytes ? `${Math.max(1, Math.round(b.size_bytes / 1024))} KB` : '—'),
      createEl('td', { className: 'tabular small' }, formatDateTimeShort(b.created_at)),
      createEl('td', {},
        b.backup_type === 'json_snapshot' && b.file_exists
          ? makeButton('استعادة', async () => {
              if (!confirm(`تحذير: سيتم استبدال البيانات الحالية بمحتوى النسخة "${b.file_name}". هل تريد المتابعة؟`)) return;
              try {
                await apiRequest('/api/admin/backups/restore', { method: 'POST', body: { file_name: b.file_name } });
                ctx.setFeedback(`تمت استعادة البيانات بنجاح من ${b.file_name}.`, 'success');
                ctx.refresh();
              } catch (err) {
                ctx.setFeedback(err.message, 'error');
                ctx.refresh();
              }
            }, 'danger compact')
          : createEl('span', { className: 'small muted' }, b.backup_type === 'sql_bak' ? 'تُستعاد عبر SSMS' : '—')
      )
    )
  );

  // 2. Staff Users
  const uNameIn = createEl('input', { type: 'text', placeholder: 'اسم الموظف', required: true });
  const uEmailIn = createEl('input', { type: 'email', dir: 'ltr', placeholder: 'staff@hail-sim.sa', required: true });
  const uPassIn = createEl('input', { type: 'password', dir: 'ltr', placeholder: 'كلمة المرور (6+ أحرف)', required: true });
  const uRoleSel = createEl('select', {}, createEl('option', { value: 'reception' }, 'موظف استقبال'), createEl('option', { value: 'admin' }, 'مدير نظام (أدمن)'));

  const addUserForm = createEl(
    'form',
    {
      className: 'panel stack mt-2',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await apiRequest('/api/admin/users', {
            method: 'POST',
            body: { full_name: uNameIn.value, email: uEmailIn.value, password: uPassIn.value, role: uRoleSel.value },
          });
          ctx.setFeedback('تم إنشاء حساب الموظف بنجاح.', 'success');
          ctx.refresh();
        } catch (err) {
          ctx.setFeedback(err.message, 'error');
          ctx.refresh();
        }
      },
    },
    createEl('h2', {}, 'إدارة حسابات الموظفين والصلاحيات'),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'الاسم الكامل', uNameIn), createEl('label', { className: 'field-label' }, 'البريد الإلكتروني', uEmailIn)),
    createEl('div', { className: 'grid-2' }, createEl('label', { className: 'field-label' }, 'كلمة المرور', uPassIn), createEl('label', { className: 'field-label' }, 'الصلاحية', uRoleSel)),
    createEl('div', { className: 'action-row' }, createEl('button', { type: 'submit', className: 'compact' }, 'إضافة موظف'))
  );

  const userRows = users.map((u) =>
    createEl(
      'tr',
      {},
      createEl('td', {}, createEl('strong', {}, u.full_name)),
      createEl('td', { dir: 'ltr' }, u.email),
      createEl('td', {}, createEl('span', { className: `badge ${u.role === 'admin' ? 'blue' : 'green'}` }, ROLE_AR[u.role])),
      createEl('td', {}, createEl('span', { className: `badge ${u.is_active ? 'green' : 'danger'}` }, u.is_active ? 'نشط' : 'معطّل')),
      createEl('td', {},
        u.id !== ctx.user.id
          ? makeButton(u.is_active ? 'تعطيل' : 'تفعيل', async () => {
              await apiRequest(`/api/admin/users/${u.id}/toggle-active`, { method: 'PATCH' });
              ctx.setFeedback('تم تحديث حالة الحساب.', 'success');
              ctx.refresh();
            }, 'secondary compact')
          : createEl('span', { className: 'small muted' }, 'حسابك الحالي')
      )
    )
  );

  // 3. Audit Logs
  const logRows = logs.map((l) =>
    createEl(
      'tr',
      {},
      createEl('td', { className: 'tabular small', style: 'white-space:nowrap;' }, formatDateTimeShort(l.created_at)),
      createEl('td', {}, createEl('strong', {}, l.actor_name), createEl('div', { className: 'small muted' }, l.actor_role)),
      createEl('td', {}, createEl('span', { className: 'badge neutral', dir: 'ltr' }, l.action)),
      createEl('td', {}, l.summary_ar)
    )
  );

  return [
    buildHero('الأمان والاستمرارية', 'النسخ الاحتياطي والصلاحيات وسجل التعديلات', 'جميع البيانات محفوظة فعليًا في SQL Server مع إمكانية أخذ نسخة احتياطية واستعادتها، وتتبع كامل لكل عملية في سجل التعديلات.'),
    createEl('section', { className: 'panel' },
      createEl('div', { className: 'card-head mb-1' }, createEl('h2', { style: 'margin:0' }, 'النسخ الاحتياطي والاستعادة'), createEl('div', { className: 'action-row' }, backupJsonBtn, backupSqlBtn)),
      buildNotice('تُحفظ النسخ الاحتياطية في مجلد backups/. يدعم النظام استعادة فورية من ملفات JSON، كما يحاول إنشاء ملف SQL Server (.bak) قياسي.', 'info'),
      createEl('div', { className: 'table-wrap' },
        createEl('table', {},
          createEl('thead', {}, createEl('tr', {}, createEl('th', {}, 'اسم الملف'), createEl('th', {}, 'النوع'), createEl('th', {}, 'الحجم'), createEl('th', {}, 'التاريخ'), createEl('th', {}, 'إجراء'))),
          createEl('tbody', {}, backupRows.length ? backupRows : createEl('tr', {}, createEl('td', { colSpan: 5, style: 'text-align:center; padding:1rem;' }, 'لم تُنشأ نسخ احتياطية بعد.')))
        )
      )
    ),
    addUserForm,
    createEl('div', { className: 'table-wrap' },
      createEl('table', {},
        createEl('thead', {}, createEl('tr', {}, createEl('th', {}, 'الاسم'), createEl('th', {}, 'البريد'), createEl('th', {}, 'الدور'), createEl('th', {}, 'الحالة'), createEl('th', {}, 'إجراء'))),
        createEl('tbody', {}, userRows)
      )
    ),
    createEl('section', { className: 'panel mt-2' },
      createEl('h2', {}, `سجل التعديلات (آخر ${logs.length} ${logs.length >= 3 && logs.length <= 10 ? 'عمليات' : 'عملية'})`),
      createEl('div', { className: 'table-wrap' },
        createEl('table', {},
          createEl('thead', {}, createEl('tr', {}, createEl('th', {}, 'التاريخ'), createEl('th', {}, 'المنفّذ'), createEl('th', {}, 'الإجراء'), createEl('th', {}, 'التفاصيل'))),
          createEl('tbody', {}, logRows)
        )
      )
    ),
  ];
}
