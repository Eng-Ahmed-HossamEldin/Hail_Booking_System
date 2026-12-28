# توثيق قاعدة البيانات (SQL Server Schema — `HailBookingDb`)

الملف التنفيذي الكامل: [`src/db/schema.sql`](../src/db/schema.sql)

## 1. مخطط العلاقات (ERD)

```mermaid
erDiagram
    users ||--o{ system_settings : updates
    users ||--o{ halls : updates_live_status
    users ||--o{ calendar_closures : creates
    users ||--o{ bookings : creates_walkin
    users ||--o{ impact_alerts : resolves
    users ||--o{ audit_logs : performs
    users ||--o{ backup_records : runs
    halls ||--o{ calendar_closures : optional_scope
    halls ||--o{ bookings : hosts
    customers ||--o{ bookings : makes
    bookings ||--o{ impact_alerts : triggers
```

## 2. قاموس الجداول العشرة

### 2.1 `dbo.users` (حسابات الموظفين)
| العمود | النوع | الوصف والقيود |
|---|---|---|
| `id` | `INT IDENTITY PK` | المعرف الفريد |
| `full_name` | `NVARCHAR(120)` | اسم الموظف الكامل |
| `email` | `NVARCHAR(180) UNIQUE` | البريد الإلكتروني للدخول |
| `password_hash` | `NVARCHAR(255)` | كلمة المرور مشفرة بـ `bcrypt` |
| `role` | `VARCHAR(20)` | `CHECK IN ('admin', 'reception')` |
| `is_active` | `BIT` | تفعيل/تعطيل الحساب |
| `created_at` | `DATETIME2(0)` | تاريخ الإنشاء |

### 2.2 `dbo.system_settings` (إعدادات النظام — صف واحد `id = 1`)
| العمود | النوع | القيمة الافتراضية | الوصف |
|---|---|---|---|
| `id` | `INT PK` | `1` | `CHECK (id = 1)` لضمان صف إعدادات وحيد |
| `center_name` | `NVARCHAR(150)` | مركز حائل لمحاكاة الصيد والرماية | الاسم المعروض |
| `timezone` | `VARCHAR(64)` | `Asia/Riyadh` | المنطقة الزمنية لجميع المواعيد |
| `session_duration_minutes` | `INT` | `50` | مدة التجربة (15..240) |
| `prep_duration_minutes` | `INT` | `10` | وقت التجهيز المحجوب بعد كل جلسة (0..120) |
| `show_prices` | `BIT` | `1` | إظهار/إخفاء الأسعار على موقع العملاء |
| `require_email` | `BIT` | `0` | إلزام البريد الإلكتروني في نموذج العميل |
| `require_age` | `BIT` | `0` | إلزام السن في نموذج العميل |
| `require_id_document` | `BIT` | `0` | إلزام نوع ورقم الهوية في نموذج العميل |

### 2.3 `dbo.halls` (القاعات المستقلة)
| العمود | النوع | الوصف |
|---|---|---|
| `id` | `INT IDENTITY PK` | المعرف |
| `code` | `VARCHAR(40) UNIQUE` | `HUNT-1`, `HUNT-2`, `SHOOT-1` |
| `name_ar` | `NVARCHAR(120)` | قاعة الصيد 1 / قاعة الصيد 2 / قاعة الرماية |
| `experience_type` | `VARCHAR(20)` | `hunting` أو `shooting` |
| `price_1_player` | `DECIMAL(10,2)` | سعر الجلسة للاعب واحد |
| `price_2_players` | `DECIMAL(10,2)` | سعر الجلسة للاعبَين معًا |
| `live_status` | `VARCHAR(25)` | `available` / `busy` / `prep` / `out_of_service` |
| `live_status_updated_at` | `DATETIME2(0)` | وقت آخر تحديث لحالة القاعة |
| `is_active` | `BIT` | تفعيل/إيقاف القاعة |

### 2.4 `dbo.working_hours` (جدول العمل متعدد الفترات)
| العمود | النوع | الوصف |
|---|---|---|
| `id` | `INT IDENTITY PK` | المعرف |
| `day_of_week` | `TINYINT` | `0` = الأحد حتى `6` = السبت |
| `shift_name_ar` | `NVARCHAR(80)` | اسم الفترة (مثلاً: الفترة الصباحية / المسائية) |
| `start_time` | `TIME(0)` | بداية الفترة |
| `end_time` | `TIME(0)` | نهاية الفترة (`CHECK end_time > start_time`) |
| `is_active` | `BIT` | تفعيل/إيقاف الفترة |

### 2.5 `dbo.calendar_closures` (العطلات والإغلاقات والصيانة)
- `hall_id` (`NULL` = المركز بالكامل، أو معرف قاعة محددة)
- `closure_type`: `holiday` / `closed_day` / `break` / `maintenance`
- `start_datetime`, `end_datetime` مع `CHECK (end_datetime > start_datetime)`

### 2.6 `dbo.customers` (ملفات العملاء)
- `phone_normalized` (`UNIQUE`) — يُستخدم لربط كل حجوزات العميل تلقائيًا بملف واحد!
- `id_type` (`national_id` / `iqama` / `passport`) و `id_number`: **للاستخدام الإداري فقط وممنوعة نهائيًا في التصدير التسويقي والعرض العام.**
- `marketing_consent` (`BIT DEFAULT 0`): غير محددة مسبقًا.

### 2.7 `dbo.bookings` (الحجوزات الحصرية)
- يحفظ `booking_code` فريد (`HL-YYYYMMDD-NNNN`).
- يحفظ `start_time`، `end_time` (نهاية التجربة)، و `prep_end_time` (نهاية وقت التجهيز).
- يحفظ `cycle_start_dt` و `cycle_end_dt` لتمكين فحص التداخل الدقيق بالثانية.
- يحفظ لقطة السعر (`price_snapshot`) والمدة (`experience_duration_min`, `prep_duration_min`) وقت الحجز حتى لا تتغير الحجوزات السابقة بصمت.
- **حالة الحجز (`status`):** `confirmed` / `arrived` / `in_progress` / `completed` / `cancelled` / `no_show`.
- **تتبع الدخول المستقل:** `arrived_at`, `actual_start_at`, `actual_end_at`.

### 2.8 `dbo.impact_alerts` (تنبيهات التأثر)
تُسجَّل تلقائيًا عند إضافة إغلاق/صيانة أو تعديل ساعات العمل أو تعطيل قاعة أو تغيير المدة بما يمس حجزًا قائمًا.

### 2.9 `dbo.audit_logs` (سجل التعديلات)
يُسجّل كل إجراء حساس مع الفاعل (`actor_user_id`, `actor_name`, `actor_role`) والنوع والكيان والملخص والتفاصيل (`details_json`).

### 2.10 `dbo.backup_records` (سجل النسخ الاحتياطية)
يُسجّل كل عملية نسخ احتياطي (`json_snapshot` أو `sql_bak`) مع المسار والحجم والحالة.

---

## 3. آلية منع الحجز المزدوج عند التزامن (Concurrency Strategy)

تطبّق طبقتا حماية متكاملتان في SQL Server:

1. **معاملة `SERIALIZABLE` + أقفال `UPDLOCK, HOLDLOCK`:**
   عند تأكيد أي حجز (أونلاين أو مباشر)، يُفتح Transaction بمستوى عزل `SERIALIZABLE` ويُقفل سجل القاعة ونطاق حجوزاتها الفعالة لفحص:
   ```sql
   SELECT TOP 1 id, booking_code
   FROM dbo.bookings WITH (UPDLOCK, HOLDLOCK)
   WHERE hall_id = @hall_id
     AND status IN ('confirmed', 'arrived', 'in_progress', 'completed')
     AND cycle_start_dt < @new_cycle_end
     AND cycle_end_dt > @new_cycle_start
   ```
   هذا يمنع أي تداخل كلي أو جزئي حتى لو تغيرت مدة الجلسة!

2. **فهرس فريد مفلتر على مستوى القاعدة (`UX_bookings_active_hall_start`):**
   ```sql
   CREATE UNIQUE INDEX UX_bookings_active_hall_start
     ON dbo.bookings (hall_id, cycle_start_dt)
     WHERE status IN ('confirmed', 'arrived', 'in_progress', 'completed');
   ```
   ضمان صلب على مستوى محرك SQL Server نفسه، بحيث إذا تزامن طلبان بالمللي ثانية نفسه: يُقبل **حجز واحد فقط (`201`)** ويرفض الآخر برسالة عربية واضحة (`409 Conflict`).
