const path = require('path');
const express = require('express');
const session = require('express-session');
const config = require('./config');
const { errorMiddleware } = require('./utils/http');

const publicRoutes = require('./routes/public');
const authRoutes = require('./routes/auth');
const operationsRoutes = require('./routes/operations');
const adminRoutes = require('./routes/admin');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));

  app.use(session({
    name: 'hail.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 10, // 10 hours
    },
  }));

  // API Routes
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timezone: config.timezone });
  });
  app.use('/api/public', publicRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/ops', operationsRoutes);
  app.use('/api/admin', adminRoutes);

  // Unknown API route
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
  });

  // Static Frontend (Vanilla HTML/CSS/ES Modules — matching D:\HR3 reference)
  app.use(express.static(path.join(config.rootDir, 'public')));

  // Clean page aliases
  app.get('/login', (req, res) => res.sendFile(path.join(config.rootDir, 'public', 'login.html')));
  app.get('/admin', (req, res) => res.sendFile(path.join(config.rootDir, 'public', 'admin.html')));

  app.use(errorMiddleware);
  return app;
}

module.exports = { createApp };
