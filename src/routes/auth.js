const express = require('express');
const bcrypt = require('bcryptjs');
const { sql, getPool } = require('../db/connection');
const { asyncHandler, ValidationError, UnauthorizedError } = require('../utils/http');
const config = require('../config');
const { logAudit } = require('../services/auditService');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Demo portal accounts for reviewer convenience (disabled automatically when NODE_ENV=production)
router.get('/demo-accounts', (req, res) => {
  if (config.nodeEnv === 'production') {
    return res.status(404).json({ error: 'غير متوفر في بيئة الإنتاج.' });
  }
  return res.json({
    portals: [
      {
        role: 'admin',
        title_ar: 'بوابة مدير النظام (Admin)',
        description_ar: 'صلاحيات كاملة: القاعات، الأسعار وإظهارها، جدول العمل والفترات، الإغلاقات، المدد، التصدير، سجل التعديلات، والنسخ الاحتياطي.',
        email: 'admin@hail-sim.sa',
        password: 'Admin@123',
      },
      {
        role: 'reception',
        title_ar: 'بوابة موظف الاستقبال (Reception)',
        description_ar: 'الجدول اليومي لكل قاعة، الحجز المباشر، تسجيل الوصول والدخول والانتهاء، تحديث حالة القاعة، ملفات العملاء، والتنبيهات.',
        email: 'reception@hail-sim.sa',
        password: 'Recep@123',
      },
    ],
    customer_portal: {
      url: '/',
      title_ar: 'بوابة العملاء (حجز أونلاين بدون تسجيل دخول)',
      sample_lookup: {
        phone_country_code: '+966',
        phone_local: '501234567',
      },
    },
  });
});

router.post('/login', asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  if (!email || !password) {
    throw new ValidationError('يرجى إدخال البريد الإلكتروني وكلمة المرور.');
  }

  const pool = await getPool();
  const user = (await pool.request()
    .input('email', sql.NVarChar(180), email)
    .query('SELECT id, full_name, email, password_hash, role, is_active FROM dbo.users WHERE LOWER(email) = @email')
  ).recordset[0];

  if (!user || !user.is_active) {
    throw new UnauthorizedError('بيانات الدخول غير صحيحة أو الحساب معطّل.');
  }

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    throw new UnauthorizedError('بيانات الدخول غير صحيحة.');
  }

  const sessionUser = {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
  };

  req.session.user = sessionUser;

  await logAudit({
    actor: sessionUser,
    action: 'STAFF_LOGIN',
    entityType: 'user',
    entityId: user.id,
    summaryAr: `تسجيل دخول ${user.role === 'admin' ? 'الأدمن' : 'الاستقبال'}: ${user.full_name}.`,
  });

  res.json({ user: sessionUser });
}));

router.post('/logout', asyncHandler(async (req, res) => {
  const actor = req.session?.user || null;
  if (actor) {
    await logAudit({
      actor,
      action: 'STAFF_LOGOUT',
      entityType: 'user',
      entityId: actor.id,
      summaryAr: `تسجيل خروج: ${actor.full_name}.`,
    }).catch(() => {});
  }
  await new Promise((resolve) => {
    if (!req.session) return resolve();
    req.session.destroy(() => resolve());
  });
  res.clearCookie('hail.sid');
  res.json({ ok: true });
}));

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
