# RESPAWN staff portal

Arabic-first staff portal for the Respawn PlayStation & Cafe. React SPA served by a
Hono Worker on Cloudflare Sites, with D1 for data and R2 (`FILES`) reserved for the
e-wallet QR, receipts and backups.

## Run

```sh
bun install
bun run dev      # http://localhost:5173, local D1 + R2 via the Vite Cloudflare plugin
bun run typecheck
bun test
bun run build    # dist/respawn-portal Worker + dist/client assets (see deploy.json)
```

The first page is `/` and it shows the one-time owner setup until a staff row exists.
Local data lives in `.wrangler/state`; delete `.wrangler/state/v3/d1` to start over.

## Stage 0 (done)

- 27-table schema (`src/worker/schema.ts`) applied forward-only by `ensureSchema`
  (`src/worker/db.ts`), seeded with settings, 8 tables, 3 product categories and
  PS5 / PS4 / VR device types. Hourly rates are 0 until real prices are entered.
- Custom staff auth (`src/worker/auth.ts`): PBKDF2-SHA256 passwords, username + PIN
  for employees, opaque session tokens stored as SHA-256, 12-hour sliding sessions,
  5-attempt lockout, same-origin mutation checks. The origin check trusts the browser's
  `Sec-Fetch-Site` verdict and otherwise compares the `Origin` host with the forwarded
  `Host` (not the worker's own URL), so sign-in also works behind the preview/proxy host
  while foreign origins are still refused.
- The session cookie is the primary credential, but browsers that refuse to keep it
  (embedded previews, privacy modes, proxies that drop `Set-Cookie`) would otherwise
  sign in and then get `401` on every request. The login/setup response therefore also
  returns the token, and the client replays it in an `X-Session-Token` header; the worker
  accepts either. Any `401 auth` while signed in clears the stored token and returns to
  the sign-in screen with a session-expired notice.
- Roles `superadmin` / `admin` / `employee`; the superadmin is shown as **المالك**.
- `/api/session`, `/api/setup`, `/api/auth/login`, `/api/auth/logout`,
  `/api/foundation`; UI screens for setup, login and the foundation dashboard,
  with role-gated navigation for the later stages.

## Stage 1 (done)

- **Floor map** (`/api/floor`, `src/client/Floor.tsx`): tables by zone with seats,
  assigned devices, live hourly rates and unassigned stock, all from D1.
- **Devices and tables admin** (`/api/admin/*`, `src/client/Admin.tsx`): add, rename,
  set maintenance/retired, assign a device to a table, delete. Tables can be added,
  restyled by zone and seat count, given an optional **hourly table rate**, and removed only
  when no session or booking uses them. Devices lead the screen and the navigation, since they
  are the core of the business.
- **Editable settings** (`PATCH /api/settings`, `src/client/Settings.tsx`): café name,
  currency code/symbol/decimals, IANA timezone, e-wallet name and address.
- **Editable default hourly rates** (`POST /api/admin/types`): PS5 / PS4 / VR rates and
  minimum minutes are stored in `device_types` (minor units) and shown on the floor,
  in the admin list and on each device — nothing is hard-coded.
- **E-wallet QR** (`POST/GET/DELETE /api/settings/ewallet-qr`): upload PNG/JPEG/WebP
  (≤300 KB) to R2 `FILES`, preview it in Settings, serve it to signed-in staff.
- Every change writes an `audit_log` row. Employees can read the floor; only
  `admin` and `superadmin` can mutate devices, tables, settings and rates.

## Stage 2 (done)

- **Start a session from the floor** (`POST /api/sessions`): pick a table and any of
  its available devices; the server refuses a second live session on the same table
  or a device already in a live session, snapshots each device's hourly rate, and
  opens the session's order in the same `db.batch()`.
- **Session workspace** (`/api/sessions/:id`, `src/client/Session.tsx`): elapsed
  clock, devices and rates, the live item ledger, totals and a back link to the floor.
- **Items added continually** (`POST /api/sessions/:id/items`): menu items by
  `productId` for everyone, or a custom-name/custom-price line for admin+; `seq` is
  allocated in SQL (`MAX(seq)+1`) so concurrent adds stay ordered, and totals are
  recomputed inside the same request from active lines only.
- **Void an item** (`POST /api/order-items/:id/void`): admin+ only, keeps the row with
  `status = 'void'`, who/when and an optional reason, and removes it from the totals.
  Refused once the session or order is closed.
- Floor tiles now show the live session, elapsed time, device count and running items
  total, with a start-session picker on free tables.
- Menu products are still empty (menu CRUD is Stage 6 admin work), so non-admin staff
  cannot add items yet; a superadmin can use the custom-item row.

## Stage 3 (done)

- **Time billing up to a day** (`POST /api/sessions/:id/quote`, `close`): per-device
  minutes from the stored `session_devices` rows, settings rounding / minimum charge
  / `max_session_minutes` (1440), rate snapshots and integer minor-unit amounts.
  Manual entry accepts 1–1440 minutes; 1441 is rejected.
- **Table time for café/restaurant tables** (schema migration `schema-migration:0001`,
  `table_rate_minor`; migrations are keyed in their own namespace so they never take a seed
  number): a table
  can sell its time without any device. The rate is copied onto the session when it opens, so
  editing the price never changes a running or closed session; at quote/close the table is
  billed like a device (elapsed or manual minutes, rounding, minimum charge) and added to
  `time_amount_minor` alongside the devices. A table without a rate keeps the older
  items-only behaviour, and a device table with a rate bills both, so the rate is opt-in.
- **Payments during the session** (`POST /api/sessions/:id/payments`): cash, e-wallet,
  card, transfer or other, with a reference; paid and balance are recomputed and
  persisted, and the e-wallet address + uploaded QR appear when that tender is chosen.
  Because time is billed only at close, a payment above the current items total is
  kept as **prepaid credit** (`creditMinor`, balance floored at zero), never shown as
  a refund; the close quote is the only place an overpayment becomes a refund.
- **Close with remaining or refund** (`POST /api/sessions/:id/close`): the close dialog
  quotes on the server, then optionally collects the remaining amount or pays back an
  overpayment. Session close, device release, final payment, order settlement and the
  receipt are written in one `db.batch()` so a close can never half-apply.
- **Printable receipt** (`GET /api/receipts/:id`, `src/client/Receipt.tsx`): receipt
  numbers `PREFIX-YYYYMMDD-NNNN`, an immutable `payload_json` snapshot with devices,
  table time, minutes, items, totals, payments and remaining/refund, rendered A4/80 mm friendly
  with a print stylesheet (`window.print`) and Arabic RTL layout.
- Session totals are reused from Stage 2 (`items_amount_minor`, `discount_minor`,
  `tax_minor`); close adds `time_amount_minor` and persists `total_minor`,
  `paid_minor` and `balance_minor`. Closed sessions show the receipt link and no
  longer allow items, voids or payments.

## Stage 4 (done)

- **Bookings with customer details** (`src/worker/bookings.ts`, `src/client/Bookings.tsx`):
  customer name, phone (tap-to-call), party size, source (walk-in / phone / online),
  notes, table and optional devices, plus a `BK-YYYYMMDD-NNNN` code per booking.
- **Time slots** (`POST/PATCH /api/bookings`): start + duration (15–1440 minutes),
  stored as UTC ISO and filtered by business-time-zone day. Overlapping time on the
  same table or the same device is refused with the clashing booking code (`409 clash`).
  Devices must also be in service: a maintenance (or retired) device is refused when
  the booking is created or edited (`409 device_unavailable`), not discovered at seat
  time when the session would be refused.
- **Status flow** (`POST /api/bookings/:id/status`): `pending → confirmed → seated →
  completed`, with `cancelled` (reason kept) and `no_show`; illegal transitions are
  refused. Seating is blocked while the table has an open play session.
- **Floor reserved state** (`/api/floor` + `src/client/Floor.tsx`): every tile carries
  its next live bookings with slot, customer, phone and status; a tile is amber
  `reserved` while a booking is happening now and `reserved-soon` when one is coming,
  and the hero shows today's booking count and the next slot time.
- **Bookings list**: day navigation (previous/next/today), status filters, today's
  counts, and actions (confirm, seat, complete, no-show, cancel, edit) on each card.
- Booking creation is open to every role; edits and status changes are audited.

## Staff accounts (done)

- **Owner-managed accounts** (`/api/admin/staff`, `src/client/Staff.tsx`): the owner adds
  admins (e-mail + password) and floor employees (username + PIN), so nobody needs to share
  the owner login and every void, payment and booking change is attributed to its real author.
- **Editable access**: rename, change role, reset a password or PIN, suspend or archive.
  The role decides the login kind, so promoting an employee to admin requires the new
  e-mail + password and demoting an admin requires the username + PIN.
- **Immediate lockout**: resetting a secret, changing the role or suspending/archiving an
  account revokes every live session for that person, and a reset also clears the
  failed-attempt/lock counters.
- **Guards**: only `superadmin` can read or change accounts, and the owner row cannot be
  changed through these routes, so the portal cannot lock itself out. E-mail and username
  stay unique. Every change writes `staff.create` / `staff.update` / `staff.reset` to
  `audit_log` with no secret or hash in the payload.
- The list shows role, login identifier, status, last sign-in, live sessions and lockout;
  «الموظفون» appears in the nav for the owner only.

## Receipts desk (done)

- **Find any receipt** (`GET /api/receipts`, `src/client/Receipts.tsx`): filter by business
  date, receipt number (partial, case-insensitive), table name and exact total, newest first,
  up to 100 rows. Each row shows number, time, table, total, paid/refund, who issued it,
  the printed-copy count and a void badge. «اليوم» filters to the current business date.
- **Open and reprint** (`POST /api/receipts/:id/reprint`): opening a receipt uses the existing
  payload route, and printing it from the portal records a copy — `reprint_count` and
  `last_reprint_at` are bumped and `receipt.reprint` is written to `audit_log` with the
  staff member, so duplicate prints are traceable. Void receipts cannot be reprinted.
- The «الفواتير» nav item now opens this desk instead of the placeholder.

## Menu and products (done)

- **Product management** (`/api/admin/menu`, `/api/admin/products`, `src/client/Menu.tsx`):
  admins add items per category, rename them, change the price, switch availability and
  delete them. Prices are stored as INTEGER minor units (`products.price_minor`) and entered
  in the currency decimals from Settings; the list shows the formatted price as you type.
- **Availability**: an unavailable product stays in the menu for admins but disappears from
  the employee's session menu (`available = 1`), so it cannot be added to an order.
- **Delete is soft** (`deleted_at`, `available = 0`): the product leaves the menu, while
  existing order lines and receipts keep their name/price snapshot. Every change writes
  `product.create` / `product.update` / `product.delete` to `audit_log`.
- Products created here are immediately orderable by every role through the session item
  routes, which is what made café billing usable end to end.

## Orders desk (done)

- **Counter and takeaway orders** (`/api/orders`, `src/client/Orders.tsx`): a counter or
  takeaway order is an `orders` row with no play session. The desk lists every open order,
  opens new ones (a counter order can name a free table; a takeaway never holds one), adds
  menu items or an admin-only custom line, and shows live totals in the settings currency.
- **Coupon on the order** (`POST /api/orders/:id/coupon`, `…/coupon/remove`): one coupon per
  order. The discount is computed on the server from the active lines and the coupon's
  rules, stored in `coupon_redemptions` with the discounted lines, and re-evaluated
  whenever a line is added or voided; a coupon that no longer qualifies is released rather
  than over-discounting. Applying reserves one use, removing gives it back.
- **Settle and print** (`POST /api/orders/:id/settle`): pick a tender (cash, card, e-wallet,
  transfer, other) and an optional reference. The order becomes `settled`, a `payments` row
  is written, and an `order` receipt (`RSP-YYYYMMDD-NNNN`) with its own printable payload is
  created in the same `db.batch()`. The receipt appears in the receipts desk and on the
  orders desk for the day.
- **Voiding**: an admin can void a single line (kept with who/when/why) or the whole order
  (lines voided, coupon released), and every action is written to `audit_log`.

## Coupons (done)

- **Catalogue** (`/api/coupons`, `src/client/Coupons.tsx`): admins create percent (1–100%)
  or fixed-amount coupons with a unique uppercase code, description, scope (whole order,
  items or all), minimum subtotal, minimum item count, a total usage limit (a redemption is
  keyed to the order, and counter orders carry no customer identity, so the coupon promises
  no per-customer rule), an active switch and a start/end business date.
- **Targets** (`coupon_targets`): a coupon can be limited to any mix of product categories
  and products; nothing selected means the whole order. The same coupon can be edited,
  paused, resumed or deleted (soft delete, so old receipts keep their discount).
- **Status** is computed for the list: سارٍ / موقوف / لم يبدأ / منتهٍ / استُنفد, alongside the
  used-versus-allowed count. Percent values are stored as basis points, amounts as integer
  minor units, and every change writes `coupon.create` / `coupon.update` / `coupon.delete`
  to `audit_log`.
- **Device-time coupons are hidden for now.** No screen can redeem them (session time is
  billed at close, not by coupon), so the editor offers neither the device-time scope nor
  device-type targets and the API refuses both with a clear message. The same goes for
  per-customer limits: the editor does not promise rules the redemption path cannot check.

## Reports (done)

- **Sales report** (`GET /api/reports/sales`, `src/client/Reports.tsx`): one business-date
  range (today, last 7 days, this month or a custom from/to in the settings time zone),
  aggregated on the server from the real tables — no sample rows. Revenue comes from issued
  receipts (`session` + `order`), tenders net of refunds from `payments`, items and categories
  from active `order_items` of settled orders, bookings from their start time, coupons from
  non-voided `coupon_redemptions`.
- **What it shows**: total revenue (sessions vs counter orders vs café items vs play time),
  receipts, average session, billed hours, discounts, refunds, per-tender collection, sales by
  category, top 12 items, revenue per day, revenue per employee (receipt issuer) and booking
  counts. Empty ranges show zeros with an explicit “no payments / no items” note.
- **Export**: «تصدير CSV» downloads a UTF-8 (BOM) CSV of every section that opens directly in
  Excel, and «طباعة / PDF» prints a dedicated white report sheet (screen tables are hidden in
  print). No PDF/XLSX library is bundled: the workbook is CSV and the PDF comes from the
  browser's print-to-PDF, which works offline and in the Worker without extra dependencies.
- `admin`/`superadmin` only; employees get `403`. The screen replaces the stage-7 placeholder.

## Audit trail access

- **Admins see basic activity** (`GET /api/admin/audit`, `src/client/AuditLog.tsx`): the
  audit list, filters and the popup's activity info (who, what, when, devices, session
  start/end and length) are open to `admin` and `superadmin`.
- **Critical data is owner-only**: the stored before/after payloads are never sent to an
  admin, and only `superadmin` can press «تراجع عن الحركة». Records still expire after
  thirty full café days.

## Not built yet

The shift screen and the per-tender Z-report. The events and shift screens were taken out of
navigation; their tables stay in the schema for later.

## Deploying

The schema and seed apply on the first request, so a new D1 needs no manual SQL.
For Sites, create a database binding `DB`, an R2 bucket binding `FILES`, then build
and deploy `deploy.json`. Do not deploy over the existing RESPAWN site until the
cutover choice (A: replace in place with import, B: new site) is confirmed.

### Vercel

The same portal also deploys to Vercel, on Postgres instead of D1. `vercel.json`
builds only the client (`bun run build:vercel` → `dist-vercel`) and rewrites every
`/api/*` request to the `api/index.js` function, which is generated from `src/vercel/entry.ts` by `bun run build:vercel` and committed because Vercel only finds functions that exist in the repository, which runs the same Hono app. The
Postgres side lives in `src/worker/pg`: `sql.ts` translates each statement from
the SQLite dialect the portal writes into Postgres, `database.ts` implements the
D1 interface (`prepare`/`bind`/`first`/`all`/`run`/`batch`) the worker uses, and
`files.ts` keeps the payment QR in the database, since a Vercel function has no R2
bucket. Set `DATABASE_URL` in the Vercel project's environment; the schema and seed
apply on the first request, exactly as on D1. `bun test` covers the whole portal on
a real Postgres engine (PGlite) without deploying anything.
