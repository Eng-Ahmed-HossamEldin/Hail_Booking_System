class AppError extends Error {
  constructor(status, message, code = 'APP_ERROR', details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(400, message, 'VALIDATION_ERROR', details);
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'يرجى تسجيل الدخول للمتابعة.') {
    super(401, message, 'UNAUTHORIZED');
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء.') {
    super(403, message, 'FORBIDDEN');
  }
}

class NotFoundError extends AppError {
  constructor(message = 'السجل المطلوب غير موجود.') {
    super(404, message, 'NOT_FOUND');
  }
}

class ConflictError extends AppError {
  constructor(message, code = 'CONFLICT') {
    super(409, message, code);
  }
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function errorMiddleware(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      details: err.details || undefined,
    });
  }

  // Malformed JSON body (Express body-parser SyntaxError)
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && (err.status === 400 || err.statusCode === 400))) {
    return res.status(400).json({
      error: 'صيغة البيانات المرسلة (JSON) غير صالحة.',
      code: 'INVALID_JSON',
    });
  }

  // SQL Server unique constraint / index violation (2601, 2627)
  const sqlNum = err?.number || err?.originalError?.number;
  if (sqlNum === 2601 || sqlNum === 2627) {
    return res.status(409).json({
      error: 'عذرًا، تم تسجيل نفس الموعد أو القيمة بالفعل.',
      code: 'DUPLICATE_CONFLICT',
    });
  }

  // SQL Server deadlock (1205) / lock timeout (1222) / ODBC query timeout
  if (sqlNum === 1205 || sqlNum === 1222 || err?.code === 'ETIMEOUT') {
    return res.status(409).json({
      error: 'تزامن طلب حجز آخر في اللحظة نفسها، يرجى المحاولة مرة أخرى.',
      code: 'CONCURRENCY_RETRY',
    });
  }

  console.error('[SERVER ERROR]', err);
  return res.status(500).json({
    error: 'حدث خطأ داخلي في الخادم، يرجى المحاولة لاحقًا.',
    code: 'INTERNAL_ERROR',
  });
}

module.exports = {
  AppError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  asyncHandler,
  errorMiddleware,
};
