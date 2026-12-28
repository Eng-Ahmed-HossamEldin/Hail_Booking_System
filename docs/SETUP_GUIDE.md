# دليل التثبيت والتشغيل الكامل (Setup Guide)

يشرح هذا الدليل كل خطوة من الصفر لتشغيل نظام حجز مركز حائل على أي جهاز Windows.

## 1. المتطلبات الأساسية (Prerequisites)

| البرنامج | الإصدار المطلوب / المُختبر | الغرض |
|---|---|---|
| **Node.js** | `>= 22.0` (تم الاختبار على `v24.13.1`) | تشغيل الخادم الخلفي وأوامر `npm` |
| **Microsoft SQL Server** | Express أو Standard (تم الاختبار على SQL Server 2022 Express) | قاعدة البيانات الفعلية `HailBookingDb` |
| **ODBC Driver for SQL Server** | `ODBC Driver 17 for SQL Server` (أو 18) | جسر الاتصال بين `msnodesqlv8` و SQL Server |

للتحقق من التوفر عبر PowerShell:

```powershell
node --version
sqlcmd -S "localhost\SQLEXPRESS" -E -Q "SELECT @@VERSION"
Get-OdbcDriver | Where-Object { $_.Name -match 'SQL Server' } | Select-Object Name
```

## 2. إعداد ملف البيئة (`.env`)

انسخ `.env.example` إلى `.env` (موجود وجاهز مسبقًا على هذا الجهاز):

```env
PORT=3001
NODE_ENV=development
SESSION_SECRET=hail-sim-local-session-secret-2026-x9k2
TIMEZONE=Asia/Riyadh

# اتصال Windows Authentication (بدون كلمة مرور SQL)
DB_SERVER=localhost\SQLEXPRESS
DB_NAME=HailBookingDb
DB_ODBC_DRIVER=ODBC Driver 17 for SQL Server
DB_TRUSTED_CONNECTION=true
DB_USER=
DB_PASSWORD=
DB_TRUST_SERVER_CERT=true

BACKUP_DIR=backups
```

> **في حال استخدام SQL Login (مثل `sa` أو مستخدم مخصص):** اجعل `DB_TRUSTED_CONNECTION=false` وأدخل `DB_USER` و `DB_PASSWORD`.

> **في حال استخدام ODBC Driver 18:** غيّر `DB_ODBC_DRIVER=ODBC Driver 18 for SQL Server`.

## 3. تثبيت الحزم

```powershell
cd d:\FullStack.Net\Proj_Tasks\HailBooking
npm install
```

الحزم المستخدمة:
- `express` (`^5.1.0`): خادم الـ HTTP وواجهات REST API وخدمة الملفات الثابتة.
- `express-session` (`^1.18.1`): إدارة جلسات الموظفين بملف تعريف ارتباط `HttpOnly` و `SameSite=Lax`.
- `bcryptjs` (`^3.0.2`): تشفير كلمات مرور الموظفين (salt rounds = 10).
- `mssql` (`^12.8.9`) + `msnodesqlv8` (`^6.3.1`): الاتصال المباشر بـ Microsoft SQL Server باستخدام مصادقة Windows عبر ODBC.
- `dotenv` (`^16.4.7`): قراءة إعدادات `.env`.

## 4. إنشاء قاعدة البيانات وتعبئة البيانات التجريبية

هناك طريقتان:

### الطريقة الأولى (التلقائية — الموصى بها):
```powershell
npm run db:reset
```
هذا الأمر يقوم بـ:
1. إنشاء قاعدة البيانات `HailBookingDb` تلقائيًا إذا لم تكن موجودة.
2. إنشاء جميع الجداول العشرة والفهارس والقيود من `src/db/schema.sql`.
3. تعبئة البيانات التجريبية (حسابات الأدمن والاستقبال، القاعات الثلاث، فترات العمل المتعددة، إغلاق صيانة، 5 عملاء، 9 حجوزات، وتنبيه تأثر).

### الطريقة الثانية (يدوية عبر SQL Server Management Studio - SSMS):
1. افتح الملف `src/db/schema.sql` في SSMS.
2. اضغط **Execute (F5)** لإنشاء قاعدة البيانات والجداول.
3. شغّل `npm run db:seed` لإدخال البيانات التجريبية.

## 5. تشغيل الخادم

```powershell
# تشغيل عادي (ينشئ القاعدة/الجداول تلقائيًا إن لم تكن موجودة)
npm start

# تشغيل التطوير مع إعادة التشغيل التلقائي عند تعديل الكود
npm run dev
```

الروابط المحلية بعد التشغيل:
- بوابة العملاء (عامة): `http://localhost:3001/`
- صفحة تسجيل الدخول وبطاقات التجربة: `http://localhost:3001/login.html`
- لوحة الاستقبال والأدمن: `http://localhost:3001/admin.html`

## 6. النسخ الاحتياطي والاستعادة

### من داخل لوحة الأدمن:
انتقل إلى تبويب **«السجل والنسخ»**:
- **إنشاء نسخة احتياطية فورية (JSON):** تحفظ جميع الجداول في `backups/HailBookingDb_snapshot_*.json` ويمكن استعادتها بنقرة واحدة من الواجهة.
- **نسخة SQL Server (.bak):** تنفّذ `BACKUP DATABASE` داخل SQL Server. إذا لم يمتلك حساب خدمة SQL Server صلاحية الكتابة على المجلد، يقوم النظام تلقائيًا بإنشاء نسخة JSON كاملة مع إظهار تنبيه توضيحي.

### من سطر الأوامر:
```powershell
npm run db:backup              # نسخة JSON كاملة
node src/scripts/backup.js --sql  # محاولة نسخة .bak
```

## 7. استكشاف الأخطاء الشائعة (Troubleshooting)

| المشكلة | الحل |
|---|---|
| `Failed to connect to localhost\SQLEXPRESS` | تأكد من تشغيل خدمة `SQL Server (SQLEXPRESS)` من `services.msc`. |
| `Data source name not found` | تحقق من اسم ODBC المثبت وطابق `DB_ODBC_DRIVER` في `.env`. |
| `EADDRINUSE: address already in use :::3001` | غيّر `PORT=3002` في `.env` أو أغلق العملية التي تستخدم المنفذ `3001`. |
| فشل إنشاء `.bak` بسبب الصلاحيات | امنح حساب `NT SERVICE\MSSQL$SQLEXPRESS` صلاحية كتابة على مجلد `backups\` أو اعتمد على نسخ JSON الفورية. |
| إعادة ضبط كل البيانات للبداية | أوقف الخادم ثم نفّذ `npm run db:reset`. |

## 8. توصيات النشر الإنتاجي (Production Checklist)

1. غيّر `SESSION_SECRET` إلى سلسلة عشوائية قوية (32+ حرفًا).
2. شغّل النظام خلف Reverse Proxy يدعم HTTPS (مثل IIS أو Nginx أو Caddy) مع تفعيل `cookie.secure: true`.
3. خزّن الجلسات في مخزن دائم (مثل SQL Server session store أو Redis) بدلاً من الذاكرة.
4. غيّر كلمات المرور التجريبية (`Admin@123` / `Recep@123`) وأوقف/احذف endpoint `/api/auth/demo-accounts` قبل الإطلاق الفعلي للعملاء.
5. فعّل جدولة يومية لأمر `npm run db:backup` ونقل النسخ إلى موقع تخزين خارجي.
