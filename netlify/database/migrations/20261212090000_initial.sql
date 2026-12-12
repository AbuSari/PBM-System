-- المخطط الأولي لنظام توثيق الإجراءات (PBM).
-- يطبّقه Netlify Database تلقائياً عند النشر؛ ومحلياً: npm run db:migrate.
-- لا تعدّل هذا الملف بعد تطبيقه؛ أضف ملف ترحيل جديداً بدلاً من ذلك.

CREATE TABLE departments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        varchar(150) NOT NULL,
    code_prefix varchar(10)  NOT NULL UNIQUE,
    parent_id   uuid REFERENCES departments(id) ON DELETE RESTRICT,
    created_at  timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_departments_parent ON departments (parent_id);

CREATE TABLE users (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name                 varchar(150) NOT NULL,
    email                varchar(254) NOT NULL UNIQUE,
    password_hash        text         NOT NULL,
    department_id        uuid REFERENCES departments(id) ON DELETE RESTRICT,
    job_title            varchar(150),
    is_active            boolean      NOT NULL DEFAULT true,
    must_change_password boolean      NOT NULL DEFAULT false,
    failed_logins        integer      NOT NULL DEFAULT 0,
    locked_until         timestamptz,
    last_login_at        timestamptz,
    created_at           timestamptz  NOT NULL DEFAULT now(),
    updated_at           timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_users_department ON users (department_id);

CREATE TABLE user_roles (
    user_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role    varchar(30) NOT NULL,
    PRIMARY KEY (user_id, role)
);

CREATE TABLE categories (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        varchar(150) NOT NULL UNIQUE,
    description varchar(500),
    created_at  timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE procedures (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code                varchar(30)  NOT NULL UNIQUE,
    title               varchar(200) NOT NULL,
    department_id       uuid         NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    category_id         uuid REFERENCES categories(id) ON DELETE SET NULL,
    owner_id            uuid         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    -- draft | published | archived
    status              varchar(20)  NOT NULL DEFAULT 'draft',
    -- الإصدار المنشور الحالي (بلا مفتاح أجنبي لتفادي الاعتماد الدائري بين الجدولين).
    current_version_id  uuid,
    review_cycle_months integer      NOT NULL DEFAULT 12,
    next_review_at      date,
    created_at          timestamptz  NOT NULL DEFAULT now(),
    updated_at          timestamptz  NOT NULL DEFAULT now(),
    archived_at         timestamptz
);
CREATE INDEX ix_procedures_department ON procedures (department_id);
CREATE INDEX ix_procedures_category ON procedures (category_id);
CREATE INDEX ix_procedures_owner ON procedures (owner_id);
CREATE INDEX ix_procedures_status ON procedures (status);

CREATE TABLE procedure_versions (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    procedure_id     uuid         NOT NULL REFERENCES procedures(id) ON DELETE CASCADE,
    version_no       integer      NOT NULL,
    title            varchar(200) NOT NULL,
    purpose          text         NOT NULL DEFAULT '',
    scope            text         NOT NULL DEFAULT '',
    definitions      text         NOT NULL DEFAULT '',
    responsibilities text         NOT NULL DEFAULT '',
    "references"     text         NOT NULL DEFAULT '',
    change_summary   text         NOT NULL DEFAULT '',
    -- draft | in_review | pending_approval | published | superseded
    status           varchar(20)  NOT NULL DEFAULT 'draft',
    effective_date   date,
    created_by_id    uuid         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    submitted_at     timestamptz,
    published_at     timestamptz,
    approved_by_id   uuid REFERENCES users(id) ON DELETE RESTRICT,
    created_at       timestamptz  NOT NULL DEFAULT now(),
    updated_at       timestamptz  NOT NULL DEFAULT now(),
    -- بحث نصي بإعداد 'simple' لأنه يعمل مع العربية دون تجذيع خاطئ.
    search_vector    tsvector GENERATED ALWAYS AS (
        to_tsvector('simple'::regconfig,
            title || ' ' || purpose || ' ' || scope || ' ' || definitions || ' ' || responsibilities || ' ' || "references")
    ) STORED,
    UNIQUE (procedure_id, version_no)
);
CREATE INDEX ix_versions_status ON procedure_versions (status);
CREATE INDEX ix_versions_created_by ON procedure_versions (created_by_id);
CREATE INDEX ix_versions_approved_by ON procedure_versions (approved_by_id);
CREATE INDEX ix_versions_search ON procedure_versions USING gin (search_vector);

CREATE TABLE procedure_steps (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id  uuid         NOT NULL REFERENCES procedure_versions(id) ON DELETE CASCADE,
    seq         integer      NOT NULL,
    title       varchar(300) NOT NULL,
    description text         NOT NULL DEFAULT '',
    responsible text         NOT NULL DEFAULT '',
    duration    text         NOT NULL DEFAULT '',
    inputs      text         NOT NULL DEFAULT '',
    outputs     text         NOT NULL DEFAULT ''
);
CREATE INDEX ix_steps_version_seq ON procedure_steps (version_id, seq);

-- محتوى الملفات مشترك بين الإصدارات المنسوخة، فلا يتكرر الملف.
CREATE TABLE attachment_contents (
    id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    data   bytea       NOT NULL,
    sha256 varchar(64) NOT NULL
);

CREATE TABLE attachments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id     uuid         NOT NULL REFERENCES procedure_versions(id) ON DELETE CASCADE,
    -- form | template | reference
    kind           varchar(20)  NOT NULL,
    file_name      varchar(255) NOT NULL,
    content_type   varchar(150) NOT NULL,
    size           bigint       NOT NULL,
    content_id     uuid         NOT NULL REFERENCES attachment_contents(id) ON DELETE RESTRICT,
    uploaded_by_id uuid         NOT NULL,
    created_at     timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_attachments_version ON attachments (version_id);
CREATE INDEX ix_attachments_content ON attachments (content_id);

CREATE TABLE approvals (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id uuid        NOT NULL REFERENCES procedure_versions(id) ON DELETE CASCADE,
    -- submit | review | approval | withdraw
    stage      varchar(20) NOT NULL,
    -- submitted | approved | rejected | withdrawn
    decision   varchar(20) NOT NULL,
    comment    varchar(2000),
    user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_approvals_version ON approvals (version_id);
CREATE INDEX ix_approvals_user ON approvals (user_id);

CREATE TABLE notifications (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      varchar(300) NOT NULL,
    body       text         NOT NULL DEFAULT '',
    link       varchar(500),
    read_at    timestamptz,
    created_at timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_notifications_user_read ON notifications (user_id, read_at);

CREATE TABLE audit_logs (
    id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    actor_id    uuid,
    actor_name  varchar(150),
    action      varchar(60) NOT NULL,
    entity_type varchar(40) NOT NULL,
    entity_id   varchar(64),
    details     jsonb,
    ip          varchar(64),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_created ON audit_logs (created_at);
CREATE INDEX ix_audit_entity ON audit_logs (entity_type, entity_id);

-- الجلسات: يُخزَّن SHA-256 للرمز فقط، والرمز نفسه في كوكي HttpOnly.
CREATE TABLE sessions (
    id           varchar(64) PRIMARY KEY,
    user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    ip           varchar(64),
    user_agent   varchar(300)
);
CREATE INDEX ix_sessions_user ON sessions (user_id);
CREATE INDEX ix_sessions_expires ON sessions (expires_at);

CREATE TABLE app_settings (
    key   varchar(60) PRIMARY KEY,
    value varchar(2000) NOT NULL
);

-- حدّ محاولات الدخول والتهيئة لكل عنوان (نافذة دقيقة)، لأن الدوال لا تتشارك الذاكرة.
CREATE TABLE rate_limits (
    key          varchar(200) PRIMARY KEY,
    window_start timestamptz  NOT NULL,
    count        integer      NOT NULL
);
