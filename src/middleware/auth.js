const { UnauthorizedError, ForbiddenError } = require('../utils/http');

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return next(new UnauthorizedError('يرجى تسجيل الدخول للوصول إلى لوحة الإدارة.'));
  }
  req.user = req.session.user;
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return next(new UnauthorizedError('يرجى تسجيل الدخول للوصول إلى لوحة الإدارة.'));
    }
    if (!roles.includes(req.session.user.role)) {
      return next(new ForbiddenError('هذه الصلاحية مخصصة لمدير النظام (الأدمن) فقط.'));
    }
    req.user = req.session.user;
    return next();
  };
}

module.exports = { requireAuth, requireRole };
