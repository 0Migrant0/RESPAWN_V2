// Forward-only schema for the RESPAWN portal.
// Every statement is idempotent so a fresh local D1 and a deployed D1 converge.
// Money is stored as INTEGER minor units (piastres). See the spec, section 5-10.

import { nameKey } from '../shared/names'

export const schemaVersion = '0001'

export const schemaStatements: string[] = [
  `CREATE TABLE IF NOT EXISTS staff (
    id               TEXT PRIMARY KEY,
    full_name        TEXT NOT NULL,
    role             TEXT NOT NULL CHECK (role IN ('superadmin','admin','employee')),
    login_kind       TEXT NOT NULL CHECK (login_kind IN ('email','username')),
    email            TEXT,
    username         TEXT,
    password_hash    TEXT,
    pin_hash         TEXT,
    phone            TEXT,
    hourly_rate_minor INTEGER CHECK (hourly_rate_minor IS NULL OR hourly_rate_minor >= 0),
    status           TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active','suspended','archived')),
    failed_attempts  INTEGER NOT NULL DEFAULT 0,
    locked_until     TEXT,
    last_login_at    TEXT,
    created_by       TEXT REFERENCES staff(id),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    deleted_at       TEXT,
    CHECK (
      (login_kind = 'email'    AND email    IS NOT NULL AND password_hash IS NOT NULL) OR
      (login_kind = 'username' AND username IS NOT NULL AND pin_hash      IS NOT NULL)
    )
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS staff_email_uq    ON staff(email)    WHERE email    IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS staff_username_uq ON staff(username) WHERE username IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS staff_role_idx ON staff(role, status)`,

  `CREATE TABLE IF NOT EXISTS staff_sessions (
    id           TEXT PRIMARY KEY,
    staff_id     TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    revoked_at   TEXT,
    ip           TEXT,
    user_agent   TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS staff_sessions_staff_idx ON staff_sessions(staff_id, expires_at)`,

  `CREATE TABLE IF NOT EXISTS settings (
    id                        TEXT PRIMARY KEY CHECK (id = 'default'),
    cafe_name                 TEXT NOT NULL,
    currency                  TEXT NOT NULL DEFAULT 'SYP',
    currency_symbol           TEXT NOT NULL DEFAULT 'ل.س',
    currency_decimals         INTEGER NOT NULL DEFAULT 0 CHECK (currency_decimals BETWEEN 0 AND 2),
    timezone                  TEXT NOT NULL DEFAULT 'Asia/Damascus',
    default_locale            TEXT NOT NULL DEFAULT 'ar' CHECK (default_locale IN ('ar','en')),
    tax_rate_bp               INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
    tax_inclusive             INTEGER NOT NULL DEFAULT 0 CHECK (tax_inclusive IN (0,1)),
    max_session_minutes       INTEGER NOT NULL DEFAULT 1440 CHECK (max_session_minutes BETWEEN 15 AND 1440),
    rounding_minutes          INTEGER NOT NULL DEFAULT 1 CHECK (rounding_minutes IN (1,5,10,15,30)),
    minimum_charge_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (minimum_charge_minutes BETWEEN 0 AND 240),
    closing_time              TEXT NOT NULL DEFAULT '04:00',
    approval_threshold_minor  INTEGER NOT NULL DEFAULT 500000 CHECK (approval_threshold_minor >= 0),
    receipt_number_prefix     TEXT NOT NULL DEFAULT 'RSP',
    receipt_footer            TEXT,
    ewallet_name              TEXT,
    ewallet_address           TEXT,
    ewallet_qr_r2_key         TEXT,
    updated_by                TEXT REFERENCES staff(id),
    updated_at                TEXT NOT NULL
  ) STRICT`,

  `CREATE TABLE IF NOT EXISTS shifts (
    id                 TEXT PRIMARY KEY,
    staff_id           TEXT NOT NULL REFERENCES staff(id),
    register           TEXT NOT NULL DEFAULT 'main',
    opened_at          TEXT NOT NULL,
    closed_at          TEXT,
    opening_float_minor INTEGER NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
    expected_minor      INTEGER,
    counted_minor       INTEGER,
    variance_minor      INTEGER,
    notes              TEXT,
    status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    closed_by          TEXT REFERENCES staff(id),
    CHECK ((status = 'open'   AND closed_at IS NULL)
        OR (status = 'closed' AND closed_at IS NOT NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS shifts_open_idx ON shifts(status, opened_at)`,
  `CREATE INDEX IF NOT EXISTS shifts_staff_idx ON shifts(staff_id, opened_at)`,

  `CREATE TABLE IF NOT EXISTS shift_tenders (
    shift_id       TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    method         TEXT NOT NULL CHECK (method IN ('cash','card','ewallet','transfer','other')),
    expected_minor INTEGER NOT NULL DEFAULT 0,
    counted_minor  INTEGER,
    variance_minor INTEGER,
    note           TEXT,
    PRIMARY KEY (shift_id, method)
  ) STRICT`,

  `CREATE TABLE IF NOT EXISTS device_types (
    id                TEXT PRIMARY KEY,
    code              TEXT NOT NULL UNIQUE,
    name              TEXT NOT NULL,
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor >= 0),
    min_minutes       INTEGER NOT NULL DEFAULT 0 CHECK (min_minutes BETWEEN 0 AND 240),
    sort_order        INTEGER NOT NULL DEFAULT 0,
    active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  ) STRICT`,

  `CREATE TABLE IF NOT EXISTS devices (
    id             TEXT PRIMARY KEY,
    device_type_id TEXT NOT NULL REFERENCES device_types(id),
    label          TEXT NOT NULL,
    serial         TEXT,
    status         TEXT NOT NULL DEFAULT 'available'
                     CHECK (status IN ('available','maintenance','retired')),
    notes          TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    deleted_at     TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS devices_label_uq ON devices(label) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS devices_type_idx ON devices(device_type_id, status)`,

  `CREATE TABLE IF NOT EXISTS cafe_tables (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    zone              TEXT NOT NULL DEFAULT 'main'
                        CHECK (zone IN ('main','vip','outdoor','counter')),
    seats             INTEGER NOT NULL DEFAULT 2 CHECK (seats BETWEEN 1 AND 30),
    hourly_rate_minor INTEGER CHECK (hourly_rate_minor IS NULL OR hourly_rate_minor >= 0),
    sort_order        INTEGER NOT NULL DEFAULT 0,
    active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    deleted_at        TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS cafe_tables_name_uq ON cafe_tables(name) WHERE deleted_at IS NULL`,

  `CREATE TABLE IF NOT EXISTS cafe_table_devices (
    table_id   TEXT NOT NULL REFERENCES cafe_tables(id) ON DELETE CASCADE,
    device_id  TEXT NOT NULL REFERENCES devices(id)     ON DELETE CASCADE,
    slot_label TEXT,
    PRIMARY KEY (table_id, device_id)
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS cafe_table_devices_device_uq ON cafe_table_devices(device_id)`,

  `CREATE TABLE IF NOT EXISTS product_categories (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    name_en    TEXT,
    kind       TEXT NOT NULL DEFAULT 'cafe'
                 CHECK (kind IN ('cafe','snack','service','other')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT`,

  `CREATE TABLE IF NOT EXISTS products (
    id           TEXT PRIMARY KEY,
    category_id  TEXT NOT NULL REFERENCES product_categories(id),
    name         TEXT NOT NULL,
    name_en      TEXT,
    sku          TEXT,
    price_minor  INTEGER NOT NULL CHECK (price_minor >= 0),
    cost_minor   INTEGER CHECK (cost_minor IS NULL OR cost_minor >= 0),
    taxable      INTEGER NOT NULL DEFAULT 1 CHECK (taxable IN (0,1)),
    available    INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0,1)),
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    deleted_at   TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS products_sku_uq ON products(sku) WHERE sku IS NOT NULL AND deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS products_cat_idx ON products(category_id, available)`,

  `CREATE TABLE IF NOT EXISTS bookings (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    customer_name   TEXT NOT NULL,
    customer_phone  TEXT,
    table_id        TEXT REFERENCES cafe_tables(id),
    starts_at       TEXT NOT NULL,
    ends_at         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'confirmed'
                      CHECK (status IN ('pending','confirmed','seated','completed','cancelled','no_show')),
    source          TEXT NOT NULL DEFAULT 'walk_in'
                      CHECK (source IN ('walk_in','phone','online')),
    expected_guests INTEGER NOT NULL DEFAULT 1 CHECK (expected_guests BETWEEN 1 AND 30),
    notes           TEXT,
    created_by      TEXT NOT NULL REFERENCES staff(id),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    cancelled_at    TEXT,
    cancel_reason   TEXT,
    cancelled_by    TEXT REFERENCES staff(id),
    CHECK (ends_at > starts_at)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS bookings_table_time_idx ON bookings(table_id, starts_at)`,
  `CREATE INDEX IF NOT EXISTS bookings_time_idx ON bookings(starts_at, status)`,

  `CREATE TABLE IF NOT EXISTS booking_devices (
    booking_id        TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    device_id         TEXT NOT NULL REFERENCES devices(id),
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor >= 0),
    PRIMARY KEY (booking_id, device_id)
  ) STRICT`,

  `CREATE TABLE IF NOT EXISTS play_sessions (
    id                TEXT PRIMARY KEY,
    booking_id        TEXT REFERENCES bookings(id),
    table_id          TEXT REFERENCES cafe_tables(id),
    status            TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open','closed','void')),
    started_at        TEXT NOT NULL,
    planned_end_at    TEXT,
    ended_at          TEXT,
    billed_minutes    INTEGER CHECK (billed_minutes IS NULL OR billed_minutes BETWEEN 0 AND 1440),
    time_amount_minor INTEGER NOT NULL DEFAULT 0,
    items_amount_minor INTEGER NOT NULL DEFAULT 0,
    discount_minor    INTEGER NOT NULL DEFAULT 0,
    tax_minor         INTEGER NOT NULL DEFAULT 0,
    total_minor       INTEGER NOT NULL DEFAULT 0,
    paid_minor        INTEGER NOT NULL DEFAULT 0,
    balance_minor     INTEGER NOT NULL DEFAULT 0,
    opened_by         TEXT NOT NULL REFERENCES staff(id),
    closed_by         TEXT REFERENCES staff(id),
    shift_id          TEXT REFERENCES shifts(id),
    close_reason      TEXT CHECK (close_reason IS NULL OR close_reason IN ('normal','void','system')),
    notes             TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    CHECK ((status = 'open' AND ended_at IS NULL) OR (status <> 'open' AND ended_at IS NOT NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS play_sessions_open_idx  ON play_sessions(status, table_id)`,
  `CREATE INDEX IF NOT EXISTS play_sessions_shift_idx ON play_sessions(shift_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS play_sessions_one_open_per_table
    ON play_sessions(table_id) WHERE status = 'open'`,

  `CREATE TABLE IF NOT EXISTS session_devices (
    id                TEXT PRIMARY KEY,
    session_id        TEXT NOT NULL REFERENCES play_sessions(id) ON DELETE CASCADE,
    device_id         TEXT NOT NULL REFERENCES devices(id),
    hourly_rate_minor INTEGER NOT NULL CHECK (hourly_rate_minor >= 0),
    minutes_billed    INTEGER NOT NULL DEFAULT 0 CHECK (minutes_billed BETWEEN 0 AND 1440),
    amount_minor      INTEGER NOT NULL DEFAULT 0,
    added_at          TEXT NOT NULL,
    released_at       TEXT,
    added_by          TEXT NOT NULL REFERENCES staff(id)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS session_devices_session_idx ON session_devices(session_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS session_devices_live_uq ON session_devices(device_id) WHERE released_at IS NULL`,

  `CREATE TABLE IF NOT EXISTS orders (
    id                TEXT PRIMARY KEY,
    session_id        TEXT REFERENCES play_sessions(id),
    table_id          TEXT REFERENCES cafe_tables(id),
    kind              TEXT NOT NULL CHECK (kind IN ('session','counter','takeaway')),
    status            TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open','settled','void')),
    subtotal_minor        INTEGER NOT NULL DEFAULT 0,
    item_discount_minor   INTEGER NOT NULL DEFAULT 0,
    order_discount_minor  INTEGER NOT NULL DEFAULT 0,
    tax_minor             INTEGER NOT NULL DEFAULT 0,
    total_minor           INTEGER NOT NULL DEFAULT 0,
    paid_minor            INTEGER NOT NULL DEFAULT 0,
    shift_id          TEXT REFERENCES shifts(id),
    created_by        TEXT NOT NULL REFERENCES staff(id),
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    settled_at        TEXT,
    voided_at         TEXT,
    void_reason       TEXT,
    CHECK ((kind = 'session') = (session_id IS NOT NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS orders_open_idx    ON orders(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS orders_session_idx ON orders(session_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS orders_one_open_per_session
    ON orders(session_id) WHERE status = 'open' AND session_id IS NOT NULL`,

  `CREATE TABLE IF NOT EXISTS order_items (
    id                  TEXT PRIMARY KEY,
    order_id            TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    seq                 INTEGER NOT NULL,
    product_id          TEXT REFERENCES products(id),
    name_snapshot       TEXT NOT NULL,
    category_snapshot   TEXT,
    qty                 INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
    unit_price_minor    INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    line_discount_minor INTEGER NOT NULL DEFAULT 0,
    line_total_minor    INTEGER NOT NULL,
    note                TEXT,
    status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
    void_reason         TEXT,
    voided_by           TEXT REFERENCES staff(id),
    voided_at           TEXT,
    approval_by         TEXT REFERENCES staff(id),
    added_by            TEXT NOT NULL REFERENCES staff(id),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    deleted_at          TEXT,
    CHECK (status = 'active' OR voided_at IS NOT NULL)
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS order_items_seq_uq  ON order_items(order_id, seq)`,
  `CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id, status)`,

  `CREATE TABLE IF NOT EXISTS events (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    description   TEXT,
    starts_at     TEXT NOT NULL,
    ends_at       TEXT,
    zone          TEXT,
    capacity      INTEGER NOT NULL DEFAULT 0 CHECK (capacity >= 0),
    price_minor   INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
    status        TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','published','cancelled','completed')),
    created_by    TEXT NOT NULL REFERENCES staff(id),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    cancelled_at  TEXT,
    cancel_reason TEXT,
    CHECK (ends_at IS NULL OR ends_at > starts_at)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS events_time_idx   ON events(starts_at, status)`,
  `CREATE INDEX IF NOT EXISTS events_status_idx ON events(status, starts_at)`,

  `CREATE TABLE IF NOT EXISTS event_tickets (
    id             TEXT PRIMARY KEY,
    event_id       TEXT NOT NULL REFERENCES events(id),
    code           TEXT NOT NULL UNIQUE,
    customer_name  TEXT NOT NULL,
    customer_phone TEXT,
    seats          INTEGER NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 20),
    amount_minor   INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
    status         TEXT NOT NULL DEFAULT 'reserved'
                     CHECK (status IN ('reserved','paid','checked_in','cancelled','no_show')),
    created_by     TEXT NOT NULL REFERENCES staff(id),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    checked_in_at  TEXT,
    cancelled_at   TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS event_tickets_event_idx ON event_tickets(event_id, status)`,

  `CREATE TABLE IF NOT EXISTS payments (
    id              TEXT PRIMARY KEY,
    booking_id      TEXT REFERENCES bookings(id),
    session_id      TEXT REFERENCES play_sessions(id),
    order_id        TEXT REFERENCES orders(id),
    event_ticket_id TEXT REFERENCES event_tickets(id),
    shift_id        TEXT REFERENCES shifts(id),
    amount_minor    INTEGER NOT NULL CHECK (amount_minor > 0),
    direction       INTEGER NOT NULL CHECK (direction IN (1,-1)),
    kind            TEXT NOT NULL CHECK (kind IN ('deposit','part','settle','refund','adjustment')),
    method          TEXT NOT NULL CHECK (method IN ('cash','card','ewallet','transfer','other')),
    reference       TEXT,
    note            TEXT,
    taken_by        TEXT NOT NULL REFERENCES staff(id),
    approved_by     TEXT REFERENCES staff(id),
    created_at      TEXT NOT NULL,
    voided_at       TEXT,
    void_reason     TEXT,
    CHECK ((CASE WHEN session_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN order_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN booking_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN event_ticket_id IS NOT NULL THEN 1 ELSE 0 END) >= 1),
    CHECK (kind <> 'refund' OR direction = -1)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS payments_session_idx ON payments(session_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS payments_order_idx   ON payments(order_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS payments_booking_idx ON payments(booking_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS payments_shift_idx   ON payments(shift_id, method)`,
  `CREATE INDEX IF NOT EXISTS payments_day_idx     ON payments(created_at)`,

  `CREATE TABLE IF NOT EXISTS coupons (
    id                       TEXT PRIMARY KEY,
    code                     TEXT NOT NULL,
    description              TEXT,
    scope                    TEXT NOT NULL CHECK (scope IN ('order','items','devices','all')),
    discount_type            TEXT NOT NULL CHECK (discount_type IN ('percent','fixed')),
    percent_bp               INTEGER CHECK (percent_bp BETWEEN 1 AND 10000),
    fixed_minor              INTEGER CHECK (fixed_minor > 0),
    max_uses                 INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
    used_count               INTEGER NOT NULL DEFAULT 0,
    max_uses_per_customer    INTEGER NOT NULL DEFAULT 1,
    min_subtotal_minor       INTEGER NOT NULL DEFAULT 0,
    min_qty                  INTEGER NOT NULL DEFAULT 0,
    min_devices              INTEGER NOT NULL DEFAULT 0,
    stackable                INTEGER NOT NULL DEFAULT 0 CHECK (stackable IN (0,1)),
    applies_to_device_type_id TEXT REFERENCES device_types(id),
    applies_to_category_id    TEXT REFERENCES product_categories(id),
    valid_from               TEXT,
    valid_to                 TEXT,
    active                   INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    created_by               TEXT NOT NULL REFERENCES staff(id),
    created_at               TEXT NOT NULL,
    updated_at               TEXT NOT NULL,
    deleted_at               TEXT,
    CHECK ((discount_type = 'percent' AND percent_bp IS NOT NULL AND fixed_minor IS NULL)
        OR (discount_type = 'fixed'   AND fixed_minor IS NOT NULL AND percent_bp IS NULL)),
    CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to > valid_from)
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS coupons_code_uq ON coupons(code) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS coupons_active_idx ON coupons(active, valid_to)`,

  `CREATE TABLE IF NOT EXISTS coupon_targets (
    coupon_id   TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('product','category','device','device_type')),
    target_id   TEXT NOT NULL,
    PRIMARY KEY (coupon_id, target_type, target_id)
  ) STRICT`,

  `CREATE TABLE IF NOT EXISTS coupon_redemptions (
    id              TEXT PRIMARY KEY,
    coupon_id       TEXT NOT NULL REFERENCES coupons(id),
    order_id        TEXT REFERENCES orders(id),
    session_id      TEXT REFERENCES play_sessions(id),
    event_ticket_id TEXT REFERENCES event_tickets(id),
    customer_key    TEXT,
    amount_minor    INTEGER NOT NULL CHECK (amount_minor >= 0),
    lines_json      TEXT NOT NULL,
    redeemed_by     TEXT NOT NULL REFERENCES staff(id),
    created_at      TEXT NOT NULL,
    voided_at       TEXT,
    CHECK ((CASE WHEN order_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN session_id IS NOT NULL THEN 1 ELSE 0 END)
         + (CASE WHEN event_ticket_id IS NOT NULL THEN 1 ELSE 0 END) >= 1)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_idx ON coupon_redemptions(coupon_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS coupon_redemptions_customer_idx ON coupon_redemptions(coupon_id, customer_key)`,

  `CREATE TABLE IF NOT EXISTS receipts (
    id                 TEXT PRIMARY KEY,
    kind               TEXT NOT NULL CHECK (kind IN ('session','order','event','refund','shift','z_report')),
    number             TEXT NOT NULL UNIQUE,
    seq_date           TEXT NOT NULL,
    seq_no             INTEGER NOT NULL,
    session_id         TEXT REFERENCES play_sessions(id),
    order_id           TEXT REFERENCES orders(id),
    event_ticket_id    TEXT REFERENCES event_tickets(id),
    shift_id           TEXT REFERENCES shifts(id),
    subtotal_minor     INTEGER NOT NULL DEFAULT 0,
    item_discount_minor INTEGER NOT NULL DEFAULT 0,
    order_discount_minor INTEGER NOT NULL DEFAULT 0,
    tax_minor          INTEGER NOT NULL DEFAULT 0,
    total_minor        INTEGER NOT NULL,
    paid_minor         INTEGER NOT NULL DEFAULT 0,
    refund_minor       INTEGER NOT NULL DEFAULT 0 CHECK (refund_minor >= 0),
    currency           TEXT NOT NULL,
    payload_json       TEXT NOT NULL,
    pdf_r2_key         TEXT,
    issued_by          TEXT NOT NULL REFERENCES staff(id),
    issued_at          TEXT NOT NULL,
    reprint_count      INTEGER NOT NULL DEFAULT 0,
    last_reprint_at    TEXT,
    voided_at          TEXT,
    void_reason        TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS receipts_seq_uq ON receipts(seq_date, seq_no)`,
  `CREATE INDEX IF NOT EXISTS receipts_issued_idx ON receipts(issued_at)`,
  `CREATE INDEX IF NOT EXISTS receipts_session_idx ON receipts(session_id)`,

  `CREATE TABLE IF NOT EXISTS report_runs (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('daily','weekly','monthly','shift','custom')),
    format        TEXT NOT NULL CHECK (format IN ('pdf','xlsx')),
    period_start  TEXT NOT NULL,
    period_end    TEXT NOT NULL,
    filters_json  TEXT,
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','failed')),
    r2_key        TEXT,
    bytes         INTEGER,
    error         TEXT,
    generated_by  TEXT NOT NULL REFERENCES staff(id),
    created_at    TEXT NOT NULL,
    completed_at  TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS report_runs_created_idx ON report_runs(created_at)`,

  `CREATE TABLE IF NOT EXISTS backups (
    id                 TEXT PRIMARY KEY,
    kind               TEXT NOT NULL CHECK (kind IN ('manual','scheduled','pre_migration')),
    status             TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','ready','failed','restored')),
    schema_version     INTEGER NOT NULL,
    r2_key             TEXT,
    bytes              INTEGER,
    table_counts_json  TEXT,
    checksum           TEXT,
    note               TEXT,
    created_by         TEXT REFERENCES staff(id),
    created_at         TEXT NOT NULL,
    completed_at       TEXT,
    restore_tested_at  TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS backups_created_idx ON backups(created_at)`,

  `CREATE TABLE IF NOT EXISTS audit_log (
    id          TEXT PRIMARY KEY,
    actor_id    TEXT REFERENCES staff(id),
    actor_role  TEXT,
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    before_json TEXT,
    after_json  TEXT,
    ip          TEXT,
    created_at  TEXT NOT NULL
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log(entity_type, entity_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS audit_actor_idx  ON audit_log(actor_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS audit_action_idx ON audit_log(action, created_at)`,

  `CREATE TABLE IF NOT EXISTS _schema_migrations (
    version    TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  ) STRICT`,
]

/**
 * The base CREATE TABLE statement for a table, rewritten under another name.
 * A database built by an older build keeps its table (CREATE TABLE IF NOT
 * EXISTS leaves it alone), so that statement is also the only definition of the
 * columns it is missing: create it beside the table, read the columns back, and
 * add the ones the old table lacks.
 */
export function createTableStatement(table: string, as = table): string | null {
  const prefix = `CREATE TABLE IF NOT EXISTS ${table} (`
  const found = schemaStatements.find((sql) => sql.startsWith(prefix))
  return found ? found.replace(prefix, `CREATE TABLE "${as}" (`) : null
}

// Applied after the base schema, once each, recorded in _schema_migrations.
// Migrations live in their own key namespace (`schema-migration:<n>`), separate
// from the base schema and seed numbers that also use that table, so a seed bump
// can never be skipped by a migration (or the other way round).
// The base CREATE TABLE statements stay untouched so old and new databases
// converge: a fresh database creates the table, then the migration adds the
// column exactly as an existing database gets it.
export type SchemaMigration = {
  /** Number inside the migration namespace, not the seed namespace. */
  version: string
  /** Keys earlier builds wrote into the shared numbering; adopted then removed. */
  legacyVersions?: string[]
  /** Must be safe to run more than once: check the database before changing it. */
  apply: (db: D1Database) => Promise<void>
}

export const schemaMigrations: SchemaMigration[] = [
  {
    version: '0001',
    // Builds before the namespace existed recorded this as '0003', where it sat
    // directly before the next seed number.
    legacyVersions: ['0003'],
    // A session snapshots its table's hourly rate so later price edits never
    // change a running or closed session. 0 means "table time is not billed".
    apply: async (db) => {
      const column = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM pragma_table_info('play_sessions')
            WHERE name = 'table_rate_minor'`,
        )
        .first<{ n: number }>()
      if (Number(column?.n ?? 0) > 0) return
      await db
        .prepare(
          'ALTER TABLE play_sessions ADD COLUMN table_rate_minor INTEGER NOT NULL DEFAULT 0',
        )
        .run()
    },
  },
  {
    version: '0002',
    // A browser cannot read a MAC address, so each sign-in stores the random id
    // the browser keeps for itself. It tells the owner which device an account
    // came from (and which sign-ins are new devices) without any fingerprinting.
    apply: async (db) => {
      const column = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM pragma_table_info('staff_sessions')
            WHERE name = 'device_id'`,
        )
        .first<{ n: number }>()
      if (Number(column?.n ?? 0) > 0) return
      await db.prepare('ALTER TABLE staff_sessions ADD COLUMN device_id TEXT').run()
    },
  },
  {
    version: '0003',
    // The server's own signing secret for device cookies. It never leaves the
    // database, so a browser cannot forge or swap a device id.
    apply: async (db) => {
      await db
        .prepare(
          `          CREATE TABLE IF NOT EXISTS app_secrets (
            name       TEXT PRIMARY KEY,
            value      TEXT NOT NULL,
            created_at TEXT NOT NULL
          ) STRICT`,
        )
        .run()
    },
  },
  {
    version: '0004',
    // Wrong owner passwords on an approval are counted per staff member, so an
    // admin cannot use the money-action endpoint to guess the owner password.
    apply: async (db) => {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS approval_attempts (
            staff_id        TEXT PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until    TEXT,
            updated_at      TEXT NOT NULL
          ) STRICT`,
        )
        .run()
    },
  },
  {
    version: '0005',
    // Devices are the product; a table is optional. A session can now run with
    // no table at all, so table_id becomes nullable. SQLite cannot relax a
    // column in place, so rebuild just that column and restore its indexes;
    // child rows (orders, receipts, devices) are untouched by the drop.
    apply: async (db) => {
      const column = await db
        .prepare(
          `SELECT "notnull" AS nn FROM pragma_table_info('play_sessions')
            WHERE name = 'table_id'`,
        )
        .first<{ nn: number }>()
      if (!column || Number(column.nn) === 0) return
      await db.batch([
        db.prepare('DROP INDEX IF EXISTS play_sessions_open_idx'),
        db.prepare('DROP INDEX IF EXISTS play_sessions_one_open_per_table'),
        db.prepare('ALTER TABLE play_sessions DROP COLUMN table_id'),
        db.prepare(
          'ALTER TABLE play_sessions ADD COLUMN table_id TEXT REFERENCES cafe_tables(id)',
        ),
        db.prepare(
          'CREATE INDEX IF NOT EXISTS play_sessions_open_idx ON play_sessions(status, table_id)',
        ),
        db.prepare(
          `CREATE UNIQUE INDEX IF NOT EXISTS play_sessions_one_open_per_table
             ON play_sessions(table_id) WHERE status = 'open'`,
        ),
      ])
    },
  },
  {
    version: '0006',
    // Loyalty cards: one row per customer with the balance the owner reads, and
    // an append-only ledger so every point can be explained. A receipt may earn
    // points only once (the partial unique index), which makes a double-credited
    // close impossible even if the request is retried.
    apply: async (db) => {
      await db.batch([
        db
          .prepare(
            `CREATE TABLE IF NOT EXISTS loyalty_customers (
              id                   TEXT PRIMARY KEY,
              card_code            TEXT NOT NULL UNIQUE,
              name                 TEXT NOT NULL,
              phone                TEXT,
              notes                TEXT,
              points_balance       INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
              lifetime_points      INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_points >= 0),
              lifetime_spend_minor INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_spend_minor >= 0),
              last_visit_at        TEXT,
              status               TEXT NOT NULL DEFAULT 'active'
                                     CHECK (status IN ('active','blocked')),
              created_by           TEXT REFERENCES staff(id),
              created_at           TEXT NOT NULL,
              updated_at           TEXT NOT NULL
            ) STRICT`,
          ),
        db
          .prepare(
            'CREATE INDEX IF NOT EXISTS loyalty_customers_phone_idx ON loyalty_customers(phone)',
          ),
        db
          .prepare(
            'CREATE INDEX IF NOT EXISTS loyalty_customers_name_idx ON loyalty_customers(name COLLATE NOCASE)',
          ),
        db
          .prepare(
            `CREATE TABLE IF NOT EXISTS loyalty_ledger (
              id            TEXT PRIMARY KEY,
              customer_id   TEXT NOT NULL REFERENCES loyalty_customers(id) ON DELETE CASCADE,
              kind          TEXT NOT NULL CHECK (kind IN ('earn','redeem','adjust')),
              points        INTEGER NOT NULL CHECK (points <> 0),
              balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
              value_minor   INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
              session_id    TEXT REFERENCES play_sessions(id),
              order_id      TEXT REFERENCES orders(id),
              receipt_id    TEXT REFERENCES receipts(id),
              note          TEXT,
              actor_id      TEXT REFERENCES staff(id),
              created_at    TEXT NOT NULL
            ) STRICT`,
          ),
        db
          .prepare(
            'CREATE INDEX IF NOT EXISTS loyalty_ledger_customer_idx ON loyalty_ledger(customer_id, created_at)',
          ),
        db
          .prepare(
            `CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_earn_uq
               ON loyalty_ledger(receipt_id) WHERE kind = 'earn' AND receipt_id IS NOT NULL`,
          ),
      ])

      const settingsColumns = await db
        .prepare(`SELECT name FROM pragma_table_info('settings')`)
        .all<{ name: string }>()
      const present = new Set((settingsColumns.results ?? []).map((row) => row.name))
      const settingsAdditions: [string, string][] = [
        ['loyalty_enabled', 'INTEGER NOT NULL DEFAULT 0'],
        ['loyalty_earn_rate_minor', 'INTEGER NOT NULL DEFAULT 1000'],
        ['loyalty_earn_points', 'INTEGER NOT NULL DEFAULT 1'],
        ['loyalty_point_value_minor', 'INTEGER NOT NULL DEFAULT 50'],
        ['loyalty_min_redeem_points', 'INTEGER NOT NULL DEFAULT 10'],
        ['loyalty_max_redeem_bp', 'INTEGER NOT NULL DEFAULT 5000'],
      ]
      const settingsStatements = settingsAdditions
        .filter(([name]) => !present.has(name))
        .map(([name, type]) => db.prepare(`ALTER TABLE settings ADD COLUMN ${name} ${type}`))
      if (settingsStatements.length)
        await db.batch(settingsStatements)

      const receiptColumns = await db
        .prepare(`SELECT name FROM pragma_table_info('receipts')`)
        .all<{ name: string }>()
      const receiptPresent = new Set((receiptColumns.results ?? []).map((row) => row.name))
      const receiptAdditions: [string, string][] = [
        ['loyalty_customer_id', 'TEXT REFERENCES loyalty_customers(id)'],
        ['loyalty_discount_minor', 'INTEGER NOT NULL DEFAULT 0'],
        ['loyalty_points_earned', 'INTEGER NOT NULL DEFAULT 0'],
        ['loyalty_points_redeemed', 'INTEGER NOT NULL DEFAULT 0'],
      ]
      const receiptStatements = receiptAdditions
        .filter(([name]) => !receiptPresent.has(name))
        .map(([name, type]) => db.prepare(`ALTER TABLE receipts ADD COLUMN ${name} ${type}`))
      if (receiptStatements.length)
        await db.batch(receiptStatements)
    },
  },
  {
    version: '0007',
    // The program moved from a points balance to a stamp card: one stamp per
    // honored booking, and one reward when the card fills. A points balance
    // cannot become bookings, so the two card tables are rebuilt; a card keeps
    // its identity and starts with an empty stamp row. A booking can stamp
    // only once and a receipt can spend only one reward (the partial unique
    // indexes), so a retried request can never double-count.
    apply: async (db) => {
      const stamped = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM pragma_table_info('loyalty_customers')
            WHERE name = 'stamps'`,
        )
        .first<{ n: number }>()

      if (Number(stamped?.n ?? 0) === 0) {
        await db.batch([
          db.prepare('DROP TABLE IF EXISTS loyalty_ledger'),
          db.prepare('DROP TABLE IF EXISTS loyalty_customers_stamps'),
          db
            .prepare(
              `CREATE TABLE loyalty_customers_stamps (
                id                   TEXT PRIMARY KEY,
                card_code            TEXT NOT NULL UNIQUE,
                name                 TEXT NOT NULL,
                phone                TEXT,
                notes                TEXT,
                stamps               INTEGER NOT NULL DEFAULT 0 CHECK (stamps >= 0),
                rewards              INTEGER NOT NULL DEFAULT 0 CHECK (rewards >= 0),
                lifetime_stamps      INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_stamps >= 0),
                lifetime_spend_minor INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_spend_minor >= 0),
                last_visit_at        TEXT,
                status               TEXT NOT NULL DEFAULT 'active'
                                       CHECK (status IN ('active','blocked')),
                created_by           TEXT REFERENCES staff(id),
                created_at           TEXT NOT NULL,
                updated_at           TEXT NOT NULL
              ) STRICT`,
            ),
          db
            .prepare(
              `INSERT INTO loyalty_customers_stamps
                 (id, card_code, name, phone, notes, lifetime_spend_minor,
                  last_visit_at, status, created_by, created_at, updated_at)
               SELECT id, card_code, name, phone, notes, lifetime_spend_minor,
                      last_visit_at, status, created_by, created_at, updated_at
                 FROM loyalty_customers`,
            ),
          db.prepare('DROP TABLE IF EXISTS loyalty_customers'),
          db.prepare('ALTER TABLE loyalty_customers_stamps RENAME TO loyalty_customers'),
          db
            .prepare(
              'CREATE INDEX IF NOT EXISTS loyalty_customers_phone_idx ON loyalty_customers(phone)',
            ),
          db
            .prepare(
              'CREATE INDEX IF NOT EXISTS loyalty_customers_name_idx ON loyalty_customers(name COLLATE NOCASE)',
            ),
          db
            .prepare(
              `CREATE TABLE loyalty_ledger (
                id            TEXT PRIMARY KEY,
                customer_id   TEXT NOT NULL REFERENCES loyalty_customers(id) ON DELETE CASCADE,
                kind          TEXT NOT NULL CHECK (kind IN ('stamp','reward','redeem','adjust')),
                stamps_after  INTEGER NOT NULL CHECK (stamps_after >= 0),
                rewards_after INTEGER NOT NULL CHECK (rewards_after >= 0),
                value_minor   INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
                booking_id    TEXT REFERENCES bookings(id),
                session_id    TEXT REFERENCES play_sessions(id),
                order_id      TEXT REFERENCES orders(id),
                receipt_id    TEXT REFERENCES receipts(id),
                note          TEXT,
                actor_id      TEXT REFERENCES staff(id),
                created_at    TEXT NOT NULL
              ) STRICT`,
            ),
          db
            .prepare(
              'CREATE INDEX IF NOT EXISTS loyalty_ledger_customer_idx ON loyalty_ledger(customer_id, created_at)',
            ),
          db
            .prepare(
              `CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_stamp_uq
                 ON loyalty_ledger(booking_id) WHERE kind = 'stamp' AND booking_id IS NOT NULL`,
            ),
          db
            .prepare(
              `CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_redeem_uq
                 ON loyalty_ledger(receipt_id) WHERE kind = 'redeem' AND receipt_id IS NOT NULL`,
            ),
        ])
      }

      const settingsColumns = await db
        .prepare(`SELECT name FROM pragma_table_info('settings')`)
        .all<{ name: string }>()
      const settingsPresent = new Set((settingsColumns.results ?? []).map((row) => row.name))
      const settingsAdditions: [string, string][] = [
        ['loyalty_stamp_goal', "INTEGER NOT NULL DEFAULT 80"],
        ['loyalty_stamp_trigger', "TEXT NOT NULL DEFAULT 'honored'"],
        ['loyalty_reward_kind', "TEXT NOT NULL DEFAULT 'percent'"],
        ['loyalty_reward_bp', 'INTEGER NOT NULL DEFAULT 1000'],
        ['loyalty_reward_minor', 'INTEGER NOT NULL DEFAULT 0'],
      ]
      const addSettings = settingsAdditions
        .filter(([name]) => !settingsPresent.has(name))
        .map(([name, type]) => db.prepare(`ALTER TABLE settings ADD COLUMN ${name} ${type}`))
      if (addSettings.length) await db.batch(addSettings)

      const legacySettings = [
        'loyalty_earn_rate_minor',
        'loyalty_earn_points',
        'loyalty_point_value_minor',
        'loyalty_min_redeem_points',
        'loyalty_max_redeem_bp',
      ].filter((name) => settingsPresent.has(name))
      for (const name of legacySettings)
        await db.prepare(`ALTER TABLE settings DROP COLUMN ${name}`).run()

      const receiptColumns = await db
        .prepare(`SELECT name FROM pragma_table_info('receipts')`)
        .all<{ name: string }>()
      const receiptPresent = new Set((receiptColumns.results ?? []).map((row) => row.name))
      if (!receiptPresent.has('loyalty_reward_used'))
        await db
          .prepare('ALTER TABLE receipts ADD COLUMN loyalty_reward_used INTEGER NOT NULL DEFAULT 0')
          .run()
      for (const name of ['loyalty_points_earned', 'loyalty_points_redeemed'])
        if (receiptPresent.has(name))
          await db.prepare(`ALTER TABLE receipts DROP COLUMN ${name}`).run()

      const bookingColumns = await db
        .prepare(`SELECT name FROM pragma_table_info('bookings')`)
        .all<{ name: string }>()
      const bookingPresent = new Set((bookingColumns.results ?? []).map((row) => row.name))
      if (!bookingPresent.has('loyalty_customer_id')) {
        await db.batch([
          db
            .prepare(
              'ALTER TABLE bookings ADD COLUMN loyalty_customer_id TEXT REFERENCES loyalty_customers(id)',
            ),
          db
            .prepare(
              'CREATE INDEX IF NOT EXISTS bookings_loyalty_idx ON bookings(loyalty_customer_id)',
            ),
        ])
      }
    },
  },
  {
    version: '0008',
    // Most visits are walk-ins started from the floor with no booking, so a
    // session can now carry the customer's card and earn its stamp when it
    // closes. A session stamps at most once (the partial unique index), the
    // same way a booking does, so one visit can never count twice.
    apply: async (db) => {
      const column = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM pragma_table_info('play_sessions')
            WHERE name = 'loyalty_customer_id'`,
        )
        .first<{ n: number }>()
      if (Number(column?.n ?? 0) === 0)
        await db
          .prepare(
            'ALTER TABLE play_sessions ADD COLUMN loyalty_customer_id TEXT REFERENCES loyalty_customers(id)',
          )
          .run()
      await db
        .prepare(
          `CREATE UNIQUE INDEX IF NOT EXISTS loyalty_ledger_stamp_session_uq
             ON loyalty_ledger(session_id) WHERE kind = 'stamp' AND session_id IS NOT NULL`,
        )
        .run()
    },
  },
]

// The waiting list is appended after the array above so its number follows the
// order the migrations run in. It only names tables the base schema already
// creates (staff, play_sessions, loyalty_customers), so it is safe on any
// database that reached this build.
schemaMigrations.push({
  version: '0009',
  // Walk-ins queued at the door. FIFO by created_at; the number a customer is
  // called by is computed from that order, so editing an entry never reshuffles
  // the list. An entry leaves the waiting list when a session is started for it
  // (queue_entries.session_id), and a seated row stays as history.
  apply: async (db) => {
    await db.batch([
      db.prepare(
        `CREATE TABLE IF NOT EXISTS queue_entries (
          id                   TEXT PRIMARY KEY,
          name                 TEXT NOT NULL,
          phone                TEXT,
          party_size           INTEGER NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 30),
          notes                TEXT,
          loyalty_customer_id  TEXT REFERENCES loyalty_customers(id),
          device_id            TEXT REFERENCES devices(id),
          status               TEXT NOT NULL DEFAULT 'waiting'
                                 CHECK (status IN ('waiting','seated')),
          session_id           TEXT REFERENCES play_sessions(id),
          created_by           TEXT NOT NULL REFERENCES staff(id),
          created_at           TEXT NOT NULL,
          updated_at           TEXT NOT NULL,
          seated_at            TEXT
        ) STRICT`,
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS queue_entries_status_idx ON queue_entries(status, created_at)',
      ),
    ])
  },
})

// A session now says whose visit it is: the name typed at the door, or the
// waiting-list customer it seats. Nullable, because the desk may start a
// session without a name, and additive, so old sessions keep working.
schemaMigrations.push({
  version: '0010',
  apply: async (db) => {
    const column = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM pragma_table_info('play_sessions')
          WHERE name = 'customer_name'`,
      )
      .first<{ n: number }>()
    if (Number(column?.n ?? 0) > 0) return
    await db.prepare('ALTER TABLE play_sessions ADD COLUMN customer_name TEXT').run()
  },
})

// Names are matched by a folded key so a returning customer found at the door is
// still the same person when the name is typed another way. The column is
// additive and backfilled here, and every card write keeps it current.
schemaMigrations.push({
  version: '0011',
  apply: async (db) => {
    const column = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM pragma_table_info('loyalty_customers')
          WHERE name = 'name_key'`,
      )
      .first<{ n: number }>()
    if (Number(column?.n ?? 0) === 0)
      await db.prepare('ALTER TABLE loyalty_customers ADD COLUMN name_key TEXT').run()
    // Cards issued before this migration have no key yet; fill them from the
    // name already stored on the card.
    const cards = await db
      .prepare('SELECT id, name FROM loyalty_customers WHERE name_key IS NULL')
      .all<{ id: string; name: string }>()
    const rows = cards.results ?? []
    if (rows.length)
      await db.batch(
        rows.map((row) =>
          db
            .prepare('UPDATE loyalty_customers SET name_key = ? WHERE id = ?')
            .bind(nameKey(row.name), row.id),
        ),
      )
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS loyalty_customers_name_key_idx ON loyalty_customers(name_key, status)',
      )
      .run()
  },
})

// Loyalty moved from one stamp per visit to points: a visit is worth ten points
// plus one for every started hour after the first. Balances, history and the
// owner's goal are rescaled by ten, so an eight-visit card is still eight
// visits' worth, and each card gets one ledger row that explains the change.
schemaMigrations.push({
  version: '0012',
  apply: async (db) => {
    // The settings row is seeded after migrations, so a fresh database has no
    // goal to rescale here; the column default is already in points. The old
    // goal never exceeded 50 visits, which keeps this step a single shot.
    await db
      .prepare(
        `UPDATE settings SET loyalty_stamp_goal = loyalty_stamp_goal * 10
          WHERE id = 'default' AND loyalty_stamp_goal BETWEEN 1 AND 50`,
      )
      .run()
    // Ledger rows hold the balance after each movement, so the history moves
    // with the card rather than showing figures the card no longer uses.
    await db.prepare('UPDATE loyalty_ledger SET stamps_after = stamps_after * 10').run()
    const cards = await db
      .prepare('SELECT id, stamps, rewards FROM loyalty_customers')
      .all<{ id: string; stamps: number; rewards: number }>()
    const rows = cards.results ?? []
    if (!rows.length) return
    const now = new Date().toISOString()
    await db.batch(
      rows.flatMap((row) => [
        db
          .prepare(
            `INSERT INTO loyalty_ledger
               (id, customer_id, kind, stamps_after, rewards_after, value_minor, note, created_at)
             VALUES (?, ?, 'adjust', ?, ?, 0, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            row.id,
            Number(row.stamps) * 10,
            Number(row.rewards),
            'تحويل الأختام إلى نقاط ×١٠',
            now,
          ),
        db
          .prepare(
            `UPDATE loyalty_customers
                SET stamps = stamps * 10, lifetime_stamps = lifetime_stamps * 10
              WHERE id = ?`,
          )
          .bind(row.id),
      ]),
    )
  },
})

// The audit trail gained an undo. Two nullable columns remember that an entry
// was reversed and by whom, so a second undo is refused and the log keeps both
// the original action and the reversal beside it.
schemaMigrations.push({
  version: '0013',
  apply: async (db) => {
    const columns = await db.prepare(`SELECT name FROM pragma_table_info('audit_log')`).all<{
      name: string
    }>()
    const present = new Set((columns.results ?? []).map((row) => row.name))
    const additions: [string, string][] = [
      ['undone_at', 'TEXT'],
      ['undone_by', 'TEXT'],
    ]
    for (const [name, type] of additions)
      if (!present.has(name))
        await db.prepare(`ALTER TABLE audit_log ADD COLUMN ${name} ${type}`).run()
  },
})

// A queued customer can wait for a named device, so the door knows what to free
// first and the console can preselect it. Additive: an entry without a device
// waits for anything, exactly as before.
schemaMigrations.push({
  version: '0014',
  apply: async (db) => {
    const column = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM pragma_table_info('queue_entries')
          WHERE name = 'device_id'`,
      )
      .first<{ n: number }>()
    if (Number(column?.n ?? 0) > 0) return
    await db
      .prepare('ALTER TABLE queue_entries ADD COLUMN device_id TEXT REFERENCES devices(id)')
      .run()
  },
})

// A booking can be paid at the desk or left unpaid. Unpaid bookings remind the
// desk when their session starts. Existing bookings start unpaid.
schemaMigrations.push({
  version: '0015',
  apply: async (db) => {
    const column = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM pragma_table_info('bookings')
          WHERE name = 'is_paid'`,
      )
      .first<{ n: number }>()
    if (Number(column?.n ?? 0) > 0) return
    await db
      .prepare('ALTER TABLE bookings ADD COLUMN is_paid INTEGER NOT NULL DEFAULT 0')
      .run()
  },
})

// Financial management, inventory costing and expense tracking. Everything here
// is additive: existing products stay untracked (track_stock = 0) so the sales
// flow they already use keeps working, and stock columns only join products
// that management decides to track.
async function applyFinanceInventorySchema(db: D1Database) {
    const columnsOf = async (table: string) => {
      const rows = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{
        name: string
      }>()
      return new Set((rows.results ?? []).map((row) => row.name))
    }

    const productColumns = await columnsOf('products')
    const productAdditions: [string, string][] = [
      ['track_stock', 'INTEGER NOT NULL DEFAULT 0'],
      ['stock_qty', 'INTEGER NOT NULL DEFAULT 0'],
      ['avg_cost_micros', 'INTEGER NOT NULL DEFAULT 0'],
      ['last_cost_micros', 'INTEGER NOT NULL DEFAULT 0'],
      ['low_stock_level', 'INTEGER NOT NULL DEFAULT 0'],
    ]
    const addProducts = productAdditions
      .filter(([name]) => !productColumns.has(name))
      .map(([name, type]) => db.prepare(`ALTER TABLE products ADD COLUMN ${name} ${type}`))
    if (addProducts.length) await db.batch(addProducts)

    const itemColumns = await columnsOf('order_items')
    const itemAdditions: [string, string][] = [
      ['unit_cost_micros', 'INTEGER NOT NULL DEFAULT 0'],
      ['cogs_minor', 'INTEGER NOT NULL DEFAULT 0'],
      ['stock_taken', 'INTEGER NOT NULL DEFAULT 0'],
    ]
    const addItems = itemAdditions
      .filter(([name]) => !itemColumns.has(name))
      .map(([name, type]) => db.prepare(`ALTER TABLE order_items ADD COLUMN ${name} ${type}`))
    if (addItems.length) await db.batch(addItems)

    await db.batch([
      db.prepare(
        `CREATE TABLE IF NOT EXISTS inventory_purchases (
          id                  TEXT PRIMARY KEY,
          product_id          TEXT NOT NULL REFERENCES products(id),
          supplier            TEXT,
          package_price_minor INTEGER NOT NULL CHECK (package_price_minor >= 0),
          units_per_package   INTEGER NOT NULL CHECK (units_per_package > 0),
          packages            INTEGER NOT NULL CHECK (packages > 0),
          total_units         INTEGER NOT NULL CHECK (total_units > 0),
          total_cost_minor    INTEGER NOT NULL CHECK (total_cost_minor >= 0),
          unit_cost_micros    INTEGER NOT NULL CHECK (unit_cost_micros >= 0),
          purchase_date       TEXT NOT NULL,
          expiration_date     TEXT,
          notes               TEXT,
          external_ref        TEXT,
          created_by          TEXT NOT NULL REFERENCES staff(id),
          created_at          TEXT NOT NULL,
          voided_at           TEXT,
          voided_by           TEXT REFERENCES staff(id),
          void_reason         TEXT
        ) STRICT`,
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS inventory_purchases_product_idx ON inventory_purchases(product_id, purchase_date)',
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS inventory_purchases_date_idx ON inventory_purchases(purchase_date)',
      ),
      db.prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS inventory_purchases_ref_uq
           ON inventory_purchases(external_ref) WHERE external_ref IS NOT NULL`,
      ),
      db.prepare(
        `CREATE TABLE IF NOT EXISTS inventory_movements (
          id                   TEXT PRIMARY KEY,
          product_id           TEXT NOT NULL REFERENCES products(id),
          kind                 TEXT NOT NULL CHECK (kind IN (
                                 'purchase','purchase_void','sale','void','cancel',
                                 'delete_receipt','restore','adjustment')),
          qty_delta            INTEGER NOT NULL,
          unit_cost_micros     INTEGER NOT NULL DEFAULT 0,
          value_delta_minor    INTEGER NOT NULL DEFAULT 0,
          qty_after            INTEGER NOT NULL CHECK (qty_after >= 0),
          stock_qty_before     INTEGER NOT NULL DEFAULT 0,
          avg_cost_before_micros INTEGER NOT NULL DEFAULT 0,
          avg_cost_after_micros  INTEGER NOT NULL DEFAULT 0,
          ref_type             TEXT,
          ref_id               TEXT,
          note                 TEXT,
          actor_id             TEXT REFERENCES staff(id),
          created_at           TEXT NOT NULL
        ) STRICT`,
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS inventory_movements_product_idx ON inventory_movements(product_id, created_at)',
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS inventory_movements_kind_idx ON inventory_movements(kind, created_at)',
      ),
      // One movement per kind and source row: a retried void or sale can never
      // move the same stock twice.
      db.prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_ref_uq
           ON inventory_movements(kind, ref_type, ref_id, product_id)
         WHERE ref_id IS NOT NULL`,
      ),
      db.prepare(
        `CREATE TABLE IF NOT EXISTS finance_expenses (
          id               TEXT PRIMARY KEY,
          title            TEXT NOT NULL,
          amount_minor     INTEGER NOT NULL CHECK (amount_minor > 0),
          category         TEXT NOT NULL,
          expense_date     TEXT NOT NULL,
          payment_method   TEXT NOT NULL,
          description      TEXT,
          attachment_key   TEXT,
          attachment_name  TEXT,
          attachment_type  TEXT,
          recorded_by      TEXT NOT NULL REFERENCES staff(id),
          created_at       TEXT NOT NULL,
          updated_at       TEXT NOT NULL,
          deleted_at       TEXT,
          deleted_by       TEXT REFERENCES staff(id)
        ) STRICT`,
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS finance_expenses_date_idx ON finance_expenses(expense_date, category)',
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS finance_expenses_category_idx ON finance_expenses(category)',
      ),
    ])
}

schemaMigrations.push({
  version: '0016',
  apply: applyFinanceInventorySchema,
})

// Repairs a database where 0016 was recorded without its columns and tables
// (an earlier build marked it applied before creating them). The steps are
// idempotent, so on a healthy database this only checks what already exists.
schemaMigrations.push({
  version: '0017',
  apply: applyFinanceInventorySchema,
})

// Manual entries for actions that happened outside the portal (for example a
// cash sale that was never registered). Each row records the value due and the
// amount actually received, so the dashboard and P&L can include both.
schemaMigrations.push({
  version: '0018',
  apply: async (db) => {
    await db.batch([
      db.prepare(
        `CREATE TABLE IF NOT EXISTS finance_manual_entries (
          id              TEXT PRIMARY KEY,
          entry_date      TEXT NOT NULL,
          description     TEXT NOT NULL,
          activity        TEXT NOT NULL CHECK (activity IN ('cafe','devices')),
          paid_minor      INTEGER NOT NULL CHECK (paid_minor > 0),
          received_minor  INTEGER NOT NULL CHECK (received_minor >= 0),
          recorded_by     TEXT NOT NULL REFERENCES staff(id),
          created_at      TEXT NOT NULL,
          deleted_at      TEXT,
          deleted_by      TEXT REFERENCES staff(id)
        ) STRICT`,
      ),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS finance_manual_entries_date_idx ON finance_manual_entries(entry_date, activity)',
      ),
    ])
  },
})

export const seedVersion = '0002'

/** The default settings row; OR IGNORE keeps whatever an owner has saved. */
export function defaultSettingsStatement(now: string): string {
  return `INSERT OR IGNORE INTO settings
    (id, cafe_name, currency, currency_symbol, currency_decimals, timezone,
     default_locale, max_session_minutes, tax_rate_bp, approval_threshold_minor, updated_at)
    VALUES ('default', 'Respawn PlayStation & Cafe', 'SYP', 'ل.س', 0,
     'Asia/Damascus', 'ar', 1440, 0, 500000, '${now}')`
}

// Seed runs only where a row does not already exist, so a restart never
// overwrites values an owner has edited in Settings.
export function seedStatements(now: string): string[] {
  const tables: [string, number][] = [
    ['Table 1', 1],
    ['Table 2', 2],
    ['Table 3', 3],
    ['Table 4', 4],
    ['Table 5', 5],
    ['Table 6', 6],
    ['Table 7', 7],
    ['Table 8', 8],
  ]
  const categories: [string, string, string, number][] = [
    ['مشروبات', 'Drinks', 'cafe', 1],
    ['سناكس', 'Snacks', 'snack', 2],
    ['خدمات', 'Services', 'service', 3],
  ]
  const types: [string, string, number][] = [
    ['PS5', 'PlayStation 5', 1],
    ['PS4', 'PlayStation 4', 2],
    ['VR', 'VR headset', 3],
  ]
  const statements: string[] = [defaultSettingsStatement(now)]
  for (const [name, sort] of tables)
    statements.push(
      `INSERT OR IGNORE INTO cafe_tables
        (id, name, zone, seats, sort_order, created_at, updated_at)
        VALUES ('seed-table-${sort}', '${name}', 'main', 2, ${sort}, '${now}', '${now}')`,
    )
  for (const [name, nameEn, kind, sort] of categories)
    statements.push(
      `INSERT OR IGNORE INTO product_categories
        (id, name, name_en, kind, sort_order, created_at, updated_at)
        VALUES ('seed-cat-${sort}', '${name}', '${nameEn}', '${kind}', ${sort}, '${now}', '${now}')`,
    )
  for (const [code, name, sort] of types)
    statements.push(
      `INSERT OR IGNORE INTO device_types
        (id, code, name, hourly_rate_minor, min_minutes, sort_order, created_at, updated_at)
        VALUES ('seed-type-${code.toLowerCase()}', '${code}', '${name}', 0, 0, ${sort}, '${now}', '${now}')`,
    )
  return statements
}
