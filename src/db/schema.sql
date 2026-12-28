-- ============================================================================
-- Hail Hunting & Shooting Simulation Center Booking System
-- SQL Server Schema (T-SQL) — Database: HailBookingDb
-- Timezone convention: All business dates/times stored as local Asia/Riyadh
-- ============================================================================

IF DB_ID(N'HailBookingDb') IS NULL
BEGIN
    CREATE DATABASE [HailBookingDb];
END
GO

USE [HailBookingDb];
GO

-- 1. Staff Users (Admin & Reception — customers do NOT need accounts!)
IF OBJECT_ID(N'dbo.users', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.users (
        id              INT IDENTITY(1,1) PRIMARY KEY,
        full_name       NVARCHAR(120)   NOT NULL,
        email           NVARCHAR(180)   NOT NULL,
        password_hash   NVARCHAR(255)   NOT NULL,
        role            VARCHAR(20)     NOT NULL,
        is_active       BIT             NOT NULL CONSTRAINT DF_users_active DEFAULT 1,
        created_at      DATETIME2(0)    NOT NULL CONSTRAINT DF_users_created DEFAULT SYSDATETIME(),
        CONSTRAINT UQ_users_email UNIQUE (email),
        CONSTRAINT CK_users_role CHECK (role IN ('admin', 'reception'))
    );
END
GO

-- 2. System Settings (single-row configuration edited from Admin portal)
IF OBJECT_ID(N'dbo.system_settings', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.system_settings (
        id                          INT             PRIMARY KEY,
        center_name                 NVARCHAR(150)   NOT NULL,
        timezone                    VARCHAR(64)     NOT NULL CONSTRAINT DF_settings_tz DEFAULT 'Asia/Riyadh',
        session_duration_minutes    INT             NOT NULL CONSTRAINT DF_settings_sess DEFAULT 50,
        prep_duration_minutes       INT             NOT NULL CONSTRAINT DF_settings_prep DEFAULT 10,
        show_prices                 BIT             NOT NULL CONSTRAINT DF_settings_prices DEFAULT 1,
        require_email               BIT             NOT NULL CONSTRAINT DF_settings_req_email DEFAULT 0,
        require_age                 BIT             NOT NULL CONSTRAINT DF_settings_req_age DEFAULT 0,
        require_id_document         BIT             NOT NULL CONSTRAINT DF_settings_req_id DEFAULT 0,
        updated_at                  DATETIME2(0)    NOT NULL CONSTRAINT DF_settings_updated DEFAULT SYSDATETIME(),
        updated_by                  INT             NULL,
        CONSTRAINT CK_settings_singleton CHECK (id = 1),
        CONSTRAINT CK_settings_sess_pos CHECK (session_duration_minutes BETWEEN 15 AND 240),
        CONSTRAINT CK_settings_prep_range CHECK (prep_duration_minutes BETWEEN 0 AND 120),
        CONSTRAINT FK_settings_updated_by FOREIGN KEY (updated_by) REFERENCES dbo.users(id)
    );
END
GO

-- 3. Halls (Hunting 1, Hunting 2, Shooting)
IF OBJECT_ID(N'dbo.halls', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.halls (
        id                      INT IDENTITY(1,1) PRIMARY KEY,
        code                    VARCHAR(40)     NOT NULL,
        name_ar                 NVARCHAR(120)   NOT NULL,
        experience_type         VARCHAR(20)     NOT NULL,
        description_ar          NVARCHAR(400)   NULL,
        price_1_player          DECIMAL(10,2)   NOT NULL CONSTRAINT DF_halls_p1 DEFAULT 150.00,
        price_2_players         DECIMAL(10,2)   NOT NULL CONSTRAINT DF_halls_p2 DEFAULT 240.00,
        live_status             VARCHAR(25)     NOT NULL CONSTRAINT DF_halls_live DEFAULT 'available',
        live_status_updated_at  DATETIME2(0)    NOT NULL CONSTRAINT DF_halls_live_at DEFAULT SYSDATETIME(),
        live_status_updated_by  INT             NULL,
        is_active               BIT             NOT NULL CONSTRAINT DF_halls_active DEFAULT 1,
        sort_order              INT             NOT NULL CONSTRAINT DF_halls_sort DEFAULT 1,
        CONSTRAINT UQ_halls_code UNIQUE (code),
        CONSTRAINT CK_halls_exp CHECK (experience_type IN ('hunting', 'shooting')),
        CONSTRAINT CK_halls_live CHECK (live_status IN ('available', 'busy', 'prep', 'out_of_service')),
        CONSTRAINT CK_halls_p1 CHECK (price_1_player >= 0),
        CONSTRAINT CK_halls_p2 CHECK (price_2_players >= 0),
        CONSTRAINT FK_halls_updated_by FOREIGN KEY (live_status_updated_by) REFERENCES dbo.users(id)
    );
END
GO

-- 4. Working Hours (supports multiple shifts per day!)
IF OBJECT_ID(N'dbo.working_hours', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.working_hours (
        id              INT IDENTITY(1,1) PRIMARY KEY,
        day_of_week     TINYINT         NOT NULL, -- 0 = Sunday ... 6 = Saturday
        shift_name_ar   NVARCHAR(80)    NOT NULL,
        start_time      TIME(0)         NOT NULL,
        end_time        TIME(0)         NOT NULL,
        is_active       BIT             NOT NULL CONSTRAINT DF_wh_active DEFAULT 1,
        CONSTRAINT CK_wh_dow CHECK (day_of_week BETWEEN 0 AND 6),
        CONSTRAINT CK_wh_times CHECK (end_time > start_time)
    );
END
GO

-- 5. Calendar Closures (holidays, closed days, breaks, maintenance — center or single hall)
IF OBJECT_ID(N'dbo.calendar_closures', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.calendar_closures (
        id              INT IDENTITY(1,1) PRIMARY KEY,
        hall_id         INT             NULL, -- NULL = whole center
        closure_type    VARCHAR(25)     NOT NULL,
        title_ar        NVARCHAR(150)   NOT NULL,
        start_datetime  DATETIME2(0)    NOT NULL,
        end_datetime    DATETIME2(0)    NOT NULL,
        notes           NVARCHAR(400)   NULL,
        created_by      INT             NULL,
        created_at      DATETIME2(0)    NOT NULL CONSTRAINT DF_cc_created DEFAULT SYSDATETIME(),
        CONSTRAINT CK_cc_type CHECK (closure_type IN ('holiday', 'closed_day', 'break', 'maintenance')),
        CONSTRAINT CK_cc_range CHECK (end_datetime > start_datetime),
        CONSTRAINT FK_cc_hall FOREIGN KEY (hall_id) REFERENCES dbo.halls(id),
        CONSTRAINT FK_cc_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
    );
    CREATE INDEX IX_cc_range ON dbo.calendar_closures (start_datetime, end_datetime, hall_id);
END
GO

-- 6. Customers (linked automatically by normalized phone number)
-- Note: id_type & id_number are administrative only; NEVER exported in marketing CSV!
IF OBJECT_ID(N'dbo.customers', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.customers (
        id                              INT IDENTITY(1,1) PRIMARY KEY,
        full_name                       NVARCHAR(150)   NOT NULL,
        phone_country_code              VARCHAR(8)      NOT NULL,
        phone_local                     VARCHAR(20)     NOT NULL,
        phone_normalized                VARCHAR(25)     NOT NULL,
        email                           NVARCHAR(180)   NULL,
        age                             TINYINT         NULL,
        id_type                         VARCHAR(20)     NULL,
        id_number                       NVARCHAR(40)    NULL,
        marketing_consent               BIT             NOT NULL CONSTRAINT DF_cust_mkt DEFAULT 0,
        marketing_consent_updated_at    DATETIME2(0)    NULL,
        notes                           NVARCHAR(500)   NULL,
        created_at                      DATETIME2(0)    NOT NULL CONSTRAINT DF_cust_created DEFAULT SYSDATETIME(),
        updated_at                      DATETIME2(0)    NOT NULL CONSTRAINT DF_cust_updated DEFAULT SYSDATETIME(),
        CONSTRAINT UQ_customers_phone UNIQUE (phone_normalized),
        CONSTRAINT CK_customers_age CHECK (age IS NULL OR (age BETWEEN 5 AND 120)),
        CONSTRAINT CK_customers_id_type CHECK (id_type IS NULL OR id_type IN ('national_id', 'iqama', 'passport'))
    );
    CREATE INDEX IX_customers_name ON dbo.customers (full_name);
    CREATE INDEX IX_customers_mkt ON dbo.customers (marketing_consent);
END
GO

-- 7. Bookings (Exclusive hall reservations; pay on arrival only)
IF OBJECT_ID(N'dbo.bookings', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.bookings (
        id                          INT IDENTITY(1,1) PRIMARY KEY,
        booking_code                VARCHAR(30)     NOT NULL,
        hall_id                     INT             NOT NULL,
        customer_id                 INT             NOT NULL,
        experience_type             VARCHAR(20)     NOT NULL,
        booking_date                DATE            NOT NULL,
        start_time                  TIME(0)         NOT NULL,
        end_time                    TIME(0)         NOT NULL, -- experience end
        prep_end_time               TIME(0)         NOT NULL, -- experience + prep end
        cycle_start_dt              DATETIME2(0)    NOT NULL,
        cycle_end_dt                DATETIME2(0)    NOT NULL, -- includes prep time!
        experience_duration_min     INT             NOT NULL,
        prep_duration_min           INT             NOT NULL,
        player_count                TINYINT         NOT NULL,
        two_player_reason           NVARCHAR(200)   NULL,
        price_snapshot              DECIMAL(10,2)   NOT NULL,
        price_visible_at_booking    BIT             NOT NULL CONSTRAINT DF_bk_pvis DEFAULT 1,
        source                      VARCHAR(20)     NOT NULL CONSTRAINT DF_bk_src DEFAULT 'online',
        status                      VARCHAR(20)     NOT NULL CONSTRAINT DF_bk_status DEFAULT 'confirmed',
        arrived_at                  DATETIME2(0)    NULL,
        actual_start_at             DATETIME2(0)    NULL,
        actual_end_at               DATETIME2(0)    NULL,
        notes                       NVARCHAR(500)   NULL,
        created_by                  INT             NULL,
        created_at                  DATETIME2(0)    NOT NULL CONSTRAINT DF_bk_created DEFAULT SYSDATETIME(),
        updated_at                  DATETIME2(0)    NOT NULL CONSTRAINT DF_bk_updated DEFAULT SYSDATETIME(),
        CONSTRAINT UQ_bookings_code UNIQUE (booking_code),
        CONSTRAINT CK_bk_exp CHECK (experience_type IN ('hunting', 'shooting')),
        CONSTRAINT CK_bk_players CHECK (player_count IN (1, 2)),
        CONSTRAINT CK_bk_source CHECK (source IN ('online', 'walk_in')),
        CONSTRAINT CK_bk_status CHECK (status IN ('confirmed', 'arrived', 'in_progress', 'completed', 'cancelled', 'no_show')),
        CONSTRAINT CK_bk_cycle CHECK (cycle_end_dt > cycle_start_dt),
        CONSTRAINT FK_bk_hall FOREIGN KEY (hall_id) REFERENCES dbo.halls(id),
        CONSTRAINT FK_bk_customer FOREIGN KEY (customer_id) REFERENCES dbo.customers(id),
        CONSTRAINT FK_bk_created_by FOREIGN KEY (created_by) REFERENCES dbo.users(id)
    );

    -- Hard DB-level safety net preventing identical active start time double-booking
    CREATE UNIQUE INDEX UX_bookings_active_hall_start
        ON dbo.bookings (hall_id, cycle_start_dt)
        WHERE status IN ('confirmed', 'arrived', 'in_progress', 'completed');

    CREATE INDEX IX_bookings_date_hall ON dbo.bookings (booking_date, hall_id, status);
    CREATE INDEX IX_bookings_customer ON dbo.bookings (customer_id, booking_date DESC);
    CREATE INDEX IX_bookings_hall_cycle ON dbo.bookings (hall_id, cycle_start_dt, cycle_end_dt, status);
END
GO

-- 8. Impact Alerts (created whenever calendar/closure/schedule edits touch active bookings)
IF OBJECT_ID(N'dbo.impact_alerts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.impact_alerts (
        id              INT IDENTITY(1,1) PRIMARY KEY,
        booking_id      INT             NOT NULL,
        alert_type      VARCHAR(40)     NOT NULL,
        message_ar      NVARCHAR(400)   NOT NULL,
        is_resolved     BIT             NOT NULL CONSTRAINT DF_ia_resolved DEFAULT 0,
        resolved_by     INT             NULL,
        resolved_at     DATETIME2(0)    NULL,
        resolution_note NVARCHAR(300)   NULL,
        created_at      DATETIME2(0)    NOT NULL CONSTRAINT DF_ia_created DEFAULT SYSDATETIME(),
        CONSTRAINT FK_ia_booking FOREIGN KEY (booking_id) REFERENCES dbo.bookings(id),
        CONSTRAINT FK_ia_user FOREIGN KEY (resolved_by) REFERENCES dbo.users(id)
    );
    CREATE INDEX IX_ia_open ON dbo.impact_alerts (is_resolved, created_at DESC);
END
GO

-- 9. Audit Logs (immutable change log)
IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.audit_logs (
        id              INT IDENTITY(1,1) PRIMARY KEY,
        actor_user_id   INT             NULL,
        actor_name      NVARCHAR(120)   NOT NULL,
        actor_role      VARCHAR(30)     NOT NULL,
        action          VARCHAR(60)     NOT NULL,
        entity_type     VARCHAR(40)     NOT NULL,
        entity_id       VARCHAR(60)     NULL,
        summary_ar      NVARCHAR(400)   NOT NULL,
        details_json    NVARCHAR(MAX)   NULL,
        created_at      DATETIME2(0)    NOT NULL CONSTRAINT DF_al_created DEFAULT SYSDATETIME(),
        CONSTRAINT FK_al_actor FOREIGN KEY (actor_user_id) REFERENCES dbo.users(id)
    );
    CREATE INDEX IX_al_created ON dbo.audit_logs (created_at DESC);
END
GO

-- 10. Backup Records
IF OBJECT_ID(N'dbo.backup_records', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.backup_records (
        id              INT IDENTITY(1,1) PRIMARY KEY,
        backup_type     VARCHAR(25)     NOT NULL, -- 'sql_bak' | 'json_snapshot' | 'restore'
        file_name       NVARCHAR(260)   NOT NULL,
        file_path       NVARCHAR(500)   NOT NULL,
        size_bytes      BIGINT          NULL,
        status          VARCHAR(20)     NOT NULL, -- 'success' | 'failed'
        notes           NVARCHAR(400)   NULL,
        created_by      INT             NULL,
        created_at      DATETIME2(0)    NOT NULL CONSTRAINT DF_br_created DEFAULT SYSDATETIME(),
        CONSTRAINT FK_br_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
    );
END
GO
