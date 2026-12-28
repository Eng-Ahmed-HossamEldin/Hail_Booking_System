# مرجع واجهات البرمجة (API Reference)

جميع الاستجابات بصيغة `JSON` (باستثناء تصدير `CSV`). التوقيت المعتمد: `Asia/Riyadh`.

## 1. الواجهات العامة للعملاء (`/api/public`) — لا تتطلب تسجيل دخول

> **حماية الخصوصية:** لا تُرجع هذه الواجهات أي أرقام هواتف أو بريد إلكتروني أو أرقام هوية أو قوائم عملاء.

| Method | Path | الوصف |
|---|---|---|
| `GET` | `/api/health` | فحص صحة الخادم |
| `GET` | `/api/public/config` | الإعدادات العامة (اسم المركز، التوقيت، المدة، التجهيز، إظهار الأسعار، إلزام الحقول) |
| `GET` | `/api/public/live-status` | الحالة المباشرة لكل قاعة + وقت الانتظار التقديري + آخر تحديث |
| `GET` | `/api/public/availability?date=YYYY-MM-DD&experience=hunting|shooting` | المواعيد المتاحة تلقائيًا (مستبعدًا منها الإغلاقات والحجوزات ووقت التجهيز والماضي) |
| `POST` | `/api/public/bookings` | تأكيد حجز أونلاين داخل معاملة `SERIALIZABLE` (لا يوجد دفع إلكتروني) |
| `POST` | `/api/public/bookings/lookup` | استعلام آمن عن حجز — يتطلب **رقم الحجز + رقم الهاتف المطابق** |

### مثال طلب `POST /api/public/bookings`:
```json
{
  "hall_id": 1,
  "booking_date": "2027-01-01",
  "start_time": "16:00",
  "player_count": 2,
  "confirm_known_together": true,
  "two_player_reason": "إخوة — سباق تحدي",
  "customer": {
    "full_name": "عبدالله العنزي",
    "phone_country_code": "+966",
    "phone_local": "501234567",
    "email": "abdullah@example.sa",
    "age": 29,
    "id_type": "national_id",
    "id_number": "1087654321",
    "marketing_consent": false
  }
}
```
- **نجاح (`201 Created`):** يعيد `booking_code` الفريد (`HL-YYYYMMDD-NNNN`) وعبارة `الدفع في المقر عند الوصول`.
- **تعارض تزامن (`409 Conflict`):** `عذرًا، لم يعد هذا الموعد متاحًا؛ فقد تم حجز القاعة بالفعل...`.

---

## 2. المصادقة (`/api/auth`)

| Method | Path | الصلاحية | الوصف |
|---|---|---|---|
| `GET` | `/api/auth/demo-accounts` | عام (للـ Demo) | عرض بيانات البوابات التجريبية لصفحة الدخول |
| `POST` | `/api/auth/login` | عام | تسجيل دخول موظف وإنشاء جلسة `hail.sid` |
| `POST` | `/api/auth/logout` | مسجّل | تسجيل خروج ومسح الجلسة |
| `GET` | `/api/auth/me` | مسجّل | بيانات المستخدم الحالي ودوره |

---

## 3. عمليات الاستقبال والأدمن (`/api/ops`) — `reception` أو `admin`

| Method | Path | الوصف |
|---|---|---|
| `GET` | `/api/ops/dashboard-summary` | ملخص اليوم، عدادات الحالات، عدد التنبيهات المفتوحة، والحالة المباشرة |
| `GET` | `/api/ops/schedule?date=YYYY-MM-DD` | الجدول اليومي الكامل لكل قاعة (المتاح والمحجوز والإغلاقات والحجوزات خارج الشبكة) |
| `GET` | `/api/ops/bookings?date=&hall_id=&status=&search=` | البحث والتصفية في الحجوزات |
| `POST` | `/api/ops/bookings/walk-in` | إضافة حجز مباشر (نفس قواعد التوافر ومنع التعارض) |
| `PATCH` | `/api/ops/bookings/:id/status` | تحديث حالة الحجز (`confirmed`/`arrived`/`in_progress`/`completed`/`cancelled`/`no_show`) مع تسجيل أوقات الوصول والبدء والنهاية تلقائيًا |
| `PUT` | `/api/ops/bookings/:id` | تعديل/إعادة جدولة حجز مع التحقق من التزامن وتسجيل التعديل |
| `PATCH` | `/api/ops/halls/:id/live-status` | تحديث حالة القاعة يدويًا (`available`/`busy`/`prep`/`out_of_service`) |
| `GET` | `/api/ops/alerts?include_resolved=false` | عرض تنبيهات التأثر المفتوحة أو الكل |
| `POST` | `/api/ops/alerts/:id/resolve` | إغلاق تنبيه مع ملاحظة معالجة |
| `GET` | `/api/ops/customers?search=&experience=&consent=&last_visit_from=` | البحث والتصفية في ملفات العملاء |
| `GET` | `/api/ops/customers/:id` | ملف عميل كامل + سجل حجوزاته |
| `PUT` | `/api/ops/customers/:id` | تصحيح بيانات عميل (يُسجَّل في `audit_logs`) |

---

## 4. إدارة الأدمن الحصرية (`/api/admin`) — `admin` فقط (`403` للاستقبال)

| Method | Path | الوصف |
|---|---|---|
| `GET` / `PUT` | `/api/admin/settings` | قراءة/تحديث اسم المركز، مدة الجلسة، وقت التجهيز، إظهار الأسعار، وإلزام البريد/السن/الهوية |
| `GET` / `PUT` | `/api/admin/halls` / `/api/admin/halls/:id` | إدارة القاعات والأسعار وتفعيل/إيقاف القاعة |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/admin/working-hours` | إدارة فترات العمل المتعددة في اليوم (يولّد تنبيهات إن تضررت حجوزات قائمة) |
| `GET` / `POST` / `DELETE` | `/api/admin/closures` | إدارة العطلات الرسمية وأيام الإغلاق والراحة والصيانة |
| `GET` | `/api/admin/customers/export-marketing` | تصدير `CSV` (بترميز UTF-8 BOM) **للموافقين على العروض فقط وبدون بيانات الهوية** |
| `GET` / `POST` | `/api/admin/users` | عرض وإنشاء حسابات الموظفين |
| `PATCH` | `/api/admin/users/:id/toggle-active` | تفعيل/تعطيل حساب موظف |
| `GET` | `/api/admin/audit-logs?limit=100` | سجل التعديلات الكامل |
| `GET` / `POST` | `/api/admin/backups` | عرض وإنشاء نسخ احتياطية (`json_snapshot` أو `sql_bak`) |
| `POST` | `/api/admin/backups/restore` | استعادة قاعدة البيانات من نسخة JSON احتياطية |
