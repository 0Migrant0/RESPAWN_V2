import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings, type SettingsRow } from './db'
import { dayStart, liveBookingsByDevice, liveBookingsByTable, type BookingView } from './bookings'
import { localDate } from './billing'
import { sessionAttention } from './sessionAttention'

const QR_KEY = 'settings/ewallet-qr'
const QR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const QR_MAX = 300 * 1024
// The multipart wrapper adds a few hundred bytes around the image itself.
const qrUploadLimit = bodyLimit({
  maxSize: QR_MAX + 8 * 1024,
  onError: (c) => fail(c, 413, 'file_size', 'Keep the image under 300 KB.'),
})

const ZONES = ['main', 'vip', 'outdoor', 'counter'] as const

const settingsView = (row: SettingsRow) => ({
  cafeName: row.cafe_name,
  currency: row.currency,
  currencySymbol: row.currency_symbol,
  currencyDecimals: row.currency_decimals,
  timezone: row.timezone,
  locale: row.default_locale,
  taxRateBp: row.tax_rate_bp,
  taxInclusive: row.tax_inclusive,
  maxSessionMinutes: row.max_session_minutes,
  roundingMinutes: row.rounding_minutes,
  minimumChargeMinutes: row.minimum_charge_minutes,
  closingTime: row.closing_time,
  approvalThresholdMinor: row.approval_threshold_minor,
  ewalletName: row.ewallet_name,
  ewalletAddress: row.ewallet_address,
  hasQr: Boolean(row.ewallet_qr_r2_key),
  loyaltyEnabled: Boolean(row.loyalty_enabled),
  loyaltyStampGoal: Number(row.loyalty_stamp_goal ?? 0),
  loyaltyStampTrigger: row.loyalty_stamp_trigger === 'created' ? 'created' : 'honored',
  loyaltyRewardKind: row.loyalty_reward_kind === 'fixed' ? 'fixed' : 'percent',
  loyaltyRewardBp: Number(row.loyalty_reward_bp ?? 0),
  loyaltyRewardMinor: Number(row.loyalty_reward_minor ?? 0),
})

type DeviceRow = {
  id: string
  label: string
  serial: string | null
  status: 'available' | 'maintenance' | 'retired'
  notes: string | null
  type_id: string
  type_code: string
  type_name: string
  hourly_rate_minor: number
  table_id: string | null
  table_name: string | null
}

type TableRow = {
  id: string
  name: string
  zone: string
  seats: number
  active: number
  sort_order: number
  hourly_rate_minor: number | null
}

const deviceView = (row: DeviceRow) => ({
  id: row.id,
  label: row.label,
  serial: row.serial,
  status: row.status,
  notes: row.notes,
  typeId: row.type_id,
  typeCode: row.type_code,
  typeName: row.type_name,
  hourlyRateMinor: row.hourly_rate_minor,
  tableId: row.table_id,
  tableName: row.table_name,
})

async function listDevices(db: D1Database): Promise<DeviceRow[]> {
  const result = await db
    .prepare(
      `SELECT d.id, d.label, d.serial, d.status, d.notes,
              t.id AS type_id, t.code AS type_code, t.name AS type_name,
              t.hourly_rate_minor,
              ctd.table_id, ct.name AS table_name
         FROM devices d
         JOIN device_types t ON t.id = d.device_type_id
         LEFT JOIN cafe_table_devices ctd ON ctd.device_id = d.id
         LEFT JOIN cafe_tables ct ON ct.id = ctd.table_id
        WHERE d.deleted_at IS NULL
        ORDER BY t.sort_order, d.label`,
    )
    .all<DeviceRow>()
  return result.results ?? []
}

async function listTables(db: D1Database): Promise<TableRow[]> {
  const result = await db
    .prepare(
      `SELECT id, name, zone, seats, active, sort_order, hourly_rate_minor
         FROM cafe_tables WHERE deleted_at IS NULL ORDER BY sort_order, name`,
    )
    .all<TableRow>()
  return result.results ?? []
}

async function listTypes(db: D1Database) {
  const result = await db
    .prepare(
      'SELECT id, code, name, hourly_rate_minor, min_minutes FROM device_types ORDER BY sort_order',
    )
    .all<{
      id: string
      code: string
      name: string
      hourly_rate_minor: number
      min_minutes: number
    }>()
  return (result.results ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    hourlyRateMinor: row.hourly_rate_minor,
    minMinutes: row.min_minutes,
  }))
}

type OpenSession = {
  id: string
  table_id: string | null
  started_at: string
  planned_end_at: string | null
  items_amount_minor: number
  staff_name: string
  customer_name: string | null
  devices_count: number
}

const openSessionView = (row: OpenSession, settings: SettingsRow, now: Date) => ({
  id: row.id,
  startedAt: row.started_at,
  itemsTotalMinor: row.items_amount_minor,
  devicesCount: Number(row.devices_count),
  staffName: row.staff_name,
  customerName: row.customer_name ?? '',
  plannedEndAt: row.planned_end_at,
  attention: sessionAttention(
    settings,
    { started_at: row.started_at, planned_end_at: row.planned_end_at },
    now,
  ),
})

const tableView = (
  row: TableRow,
  devices: ReturnType<typeof deviceView>[],
  session: ReturnType<typeof openSessionView> | null = null,
  bookings: BookingView[] = [],
) => ({
  id: row.id,
  name: row.name,
  zone: row.zone,
  seats: row.seats,
  active: Boolean(row.active),
  hourlyRateMinor: row.hourly_rate_minor,
  devices: devices.filter((device) => device.tableId === row.id),
  bookings,
  reservedNow: bookings.some((booking) => booking.isNow),
  session,
})

export function registerStage1(app: Hono<AppContext>) {
  // Live floor: tables by zone, assigned devices, and unassigned stock.
  app.get('/api/floor', async (c) => {
    const [settings, devices, tables] = await Promise.all([
      getSettings(c.env.DB),
      listDevices(c.env.DB),
      listTables(c.env.DB),
    ])
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const view = devices.map(deviceView)
    const now = new Date()
    const todayStart = dayStart(settings, localDate(settings, now))
    const todayEnd = new Date(todayStart.getTime() + 86_400_000)
    const [liveSessions, deviceSessions, bookingsByTable, bookingsByDevice, bookingSummary] =
      await Promise.all([
      c.env.DB.prepare(
        `SELECT ps.id, ps.table_id, ps.started_at, ps.planned_end_at, ps.items_amount_minor,
                ps.customer_name, s.full_name AS staff_name,
                (SELECT COUNT(*) FROM session_devices sd
                  WHERE sd.session_id = ps.id AND sd.released_at IS NULL) AS devices_count
           FROM play_sessions ps
           JOIN staff s ON s.id = ps.opened_by
          WHERE ps.status = 'open'`,
      ).all<OpenSession>(),
      c.env.DB.prepare(
        `SELECT sd.device_id, ps.id, ps.table_id, ps.started_at, ps.planned_end_at,
                ps.items_amount_minor, ps.customer_name, s.full_name AS staff_name,
                (SELECT COUNT(*) FROM session_devices sd2
                  WHERE sd2.session_id = ps.id AND sd2.released_at IS NULL) AS devices_count
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN staff s ON s.id = ps.opened_by
          WHERE sd.released_at IS NULL AND ps.status = 'open'`,
      ).all<OpenSession & { device_id: string }>(),
      liveBookingsByTable(c.env.DB, new Date(now.getTime() - 3600_000).toISOString()),
      liveBookingsByDevice(c.env.DB, new Date(now.getTime() - 3600_000).toISOString()),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS n, MIN(starts_at) AS next
           FROM bookings
          WHERE status IN ('pending','confirmed','seated')
            AND starts_at >= ? AND starts_at < ?`,
      )
        .bind(todayStart.toISOString(), todayEnd.toISOString())
        .first<{ n: number; next: string | null }>(),
    ])
    const byTable = new Map(
      (liveSessions.results ?? [])
        .filter((row) => row.table_id)
        .map((row) => [row.table_id as string, row]),
    )
    const byDevice = new Map((deviceSessions.results ?? []).map((row) => [row.device_id, row]))
    const floorDevices = view.map((device) => {
      const row = byDevice.get(device.id)
      return {
        ...device,
        session: row ? openSessionView(row, settings, now) : null,
        bookings: bookingsByDevice.get(device.id) ?? [],
      }
    })
    const liveIds = new Set([
      ...(liveSessions.results ?? []).map((row) => row.id),
      ...(deviceSessions.results ?? []).map((row) => row.id),
    ])
    const zoneOrder = new Map(ZONES.map((zone, index) => [zone, index]))
    const zones = [...new Set(tables.map((table) => table.zone))]
      .sort((a, b) => (zoneOrder.get(a as never) ?? 9) - (zoneOrder.get(b as never) ?? 9))
      .map((zone) => ({
        zone,
        tables: tables
          .filter((table) => table.zone === zone)
          .map((table) => {
            const row = byTable.get(table.id)
            return tableView(
              table,
              view,
              row ? openSessionView(row, settings, now) : null,
              bookingsByTable.get(table.id) ?? [],
            )
          }),
      }))
    return c.json({
      currencySymbol: settings.currency_symbol,
      currencyDecimals: settings.currency_decimals,
      devices: floorDevices,
      liveCount: liveIds.size,
      zones,
      unassigned: view.filter((device) => !device.tableId && device.status !== 'retired'),
      typeCount: (await listTypes(c.env.DB)).length,
      bookings: {
        todayCount: Number(bookingSummary?.n ?? 0),
        nextStartsAt: bookingSummary?.next ?? null,
      },
    })
  })

  // Everything an admin screen needs in one read.
  app.get('/api/admin/catalog', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can manage the floor.')
    const [settings, devices, tables, types] = await Promise.all([
      getSettings(c.env.DB),
      listDevices(c.env.DB),
      listTables(c.env.DB),
      listTypes(c.env.DB),
    ])
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const view = devices.map(deviceView)
    return c.json({
      settings: settingsView(settings),
      types,
      devices: view,
      tables: tables.map((table) => tableView(table, view)),
    })
  })

  app.patch('/api/settings', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit settings.')
    const current = await getSettings(c.env.DB)
    if (!current) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = await c.req.json().catch(() => null)

    const cafeName = typeof body?.cafeName === 'string' ? body.cafeName.trim() : ''
    const currency = typeof body?.currency === 'string' ? body.currency.trim().toUpperCase() : ''
    const currencySymbol =
      typeof body?.currencySymbol === 'string' ? body.currencySymbol.trim() : ''
    const currencyDecimals = Number(body?.currencyDecimals)
    const timezone = typeof body?.timezone === 'string' ? body.timezone.trim() : ''
    const ewalletName =
      typeof body?.ewalletName === 'string' ? body.ewalletName.trim() : ''
    const ewalletAddress =
      typeof body?.ewalletAddress === 'string' ? body.ewalletAddress.trim() : ''
    // Only the owner decides when a second password is needed.
    const approvalGiven = body?.approvalThresholdMinor !== undefined
    const approvalThresholdMinor = approvalGiven
      ? Number(body.approvalThresholdMinor)
      : current.approval_threshold_minor
    if (approvalGiven && c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can change the approval threshold.')
    if (
      !Number.isInteger(approvalThresholdMinor) ||
      approvalThresholdMinor < 0 ||
      approvalThresholdMinor > 100_000_000
    )
      return fail(c, 400, 'approval_threshold', 'Enter a valid approval threshold.')

    if (cafeName.length < 2 || cafeName.length > 80)
      return fail(c, 400, 'cafe_name', 'Enter the business name.')
    if (!/^[A-Z]{3,4}$/.test(currency))
      return fail(c, 400, 'currency', 'Use a three-letter currency code, e.g. SYP.')
    if (!currencySymbol || currencySymbol.length > 6)
      return fail(c, 400, 'currency_symbol', 'Enter the currency symbol.')
    if (!Number.isInteger(currencyDecimals) || currencyDecimals < 0 || currencyDecimals > 2)
      return fail(c, 400, 'currency_decimals', 'Decimals must be 0, 1 or 2.')
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone })
    } catch {
      return fail(c, 400, 'timezone', 'Use an IANA time zone, e.g. Asia/Damascus.')
    }
    if (ewalletAddress.length > 120)
      return fail(c, 400, 'ewallet_address', 'The wallet address is too long.')
    if (ewalletName.length > 60)
      return fail(c, 400, 'ewallet_name', 'The wallet name is too long.')

    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE settings SET
         cafe_name = ?, currency = ?, currency_symbol = ?, currency_decimals = ?,
         approval_threshold_minor = ?, timezone = ?, ewallet_name = ?, ewallet_address = ?,
         updated_by = ?, updated_at = ?
       WHERE id = 'default'`,
    )
      .bind(
        cafeName,
        currency,
        currencySymbol,
        currencyDecimals,
        approvalThresholdMinor,
        timezone,
        ewalletName || null,
        ewalletAddress || null,
        c.get('staff').id,
        now,
      )
      .run()
    await audit(c, 'settings.update', 'settings', 'default', current, {
      cafeName,
      currency,
      currencySymbol,
      currencyDecimals,
      timezone,
      ewalletName,
      ewalletAddress,
      approvalThresholdMinor,
    })
    const updated = await getSettings(c.env.DB)
    return c.json({ settings: updated ? settingsView(updated) : null })
  })

  // The price book: one editable entry per device type (name, hourly rate and
  // minimum minutes) that every device of that type is priced from.
  app.post('/api/admin/types', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit rates.')
    const body = await c.req.json().catch(() => null)
    if (!Array.isArray(body?.rates))
      return fail(c, 400, 'rates', 'Send the rate list.')
    const types = await listTypes(c.env.DB)
    const byId = new Map(types.map((type) => [type.id, type]))
    const parsed: { id: string; name: string; hourlyRateMinor: number; minMinutes: number }[] = []
    for (const entry of body.rates) {
      const id = typeof entry?.id === 'string' ? entry.id : ''
      const current = byId.get(id)
      if (!current) return fail(c, 400, 'type', 'Unknown device type.')
      const name = typeof entry?.name === 'string' ? entry.name.trim() : current.name
      const hourlyRateMinor = Number(entry?.hourlyRateMinor)
      const minMinutes = Number(entry?.minMinutes ?? 0)
      if (name.length < 2 || name.length > 40)
        return fail(c, 400, 'name', 'Enter a device type name of 2 to 40 characters.')
      if (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 100_000_000)
        return fail(c, 400, 'rate', 'Enter a valid hourly rate of 0 or more.')
      if (!Number.isInteger(minMinutes) || minMinutes < 0 || minMinutes > 240)
        return fail(c, 400, 'minutes', 'Minimum minutes must be between 0 and 240.')
      parsed.push({ id, name, hourlyRateMinor, minMinutes })
    }
    const now = nowIso()
    await c.env.DB.batch(
      parsed.map((rate) =>
        c.env.DB.prepare(
          'UPDATE device_types SET name = ?, hourly_rate_minor = ?, min_minutes = ?, updated_at = ? WHERE id = ?',
        ).bind(rate.name, rate.hourlyRateMinor, rate.minMinutes, now, rate.id),
      ),
    )
    await audit(c, 'rates.update', 'device_types', 'all', types, parsed)
    return c.json({ types: await listTypes(c.env.DB) })
  })

  // A new type starts its own price entry: give it a code, a name and a rate, and
  // any device moved to it is priced from it.
  app.post('/api/admin/types/new', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can add device types.')
    const body = await c.req.json().catch(() => null)
    const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const hourlyRateMinor = Number(body?.hourlyRateMinor ?? 0)
    const minMinutes = Number(body?.minMinutes ?? 0)
    if (!/^[A-Z0-9_-]{2,12}$/.test(code))
      return fail(c, 400, 'code', 'Use 2–12 letters, digits, dashes or underscores.')
    if (name.length < 2 || name.length > 40)
      return fail(c, 400, 'name', 'Enter a device type name of 2 to 40 characters.')
    if (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 100_000_000)
      return fail(c, 400, 'rate', 'Enter a valid hourly rate of 0 or more.')
    if (!Number.isInteger(minMinutes) || minMinutes < 0 || minMinutes > 240)
      return fail(c, 400, 'minutes', 'Minimum minutes must be between 0 and 240.')
    const next = await c.env.DB.prepare(
      'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM device_types',
    ).first<{ next: number }>()
    const id = crypto.randomUUID()
    const now = nowIso()
    try {
      await c.env.DB.prepare(
        `INSERT INTO device_types
           (id, code, name, hourly_rate_minor, min_minutes, sort_order, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
        .bind(id, code, name, hourlyRateMinor, minMinutes, Number(next?.next ?? 1), now, now)
        .run()
    } catch {
      return fail(c, 409, 'code_taken', 'That device type code is already used.')
    }
    await audit(c, 'type.create', 'device_types', id, null, {
      code,
      name,
      hourlyRateMinor,
      minMinutes,
    })
    return c.json({ types: await listTypes(c.env.DB) }, 201)
  })

  app.post('/api/admin/devices', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can add devices.')
    const body = await c.req.json().catch(() => null)
    const typeId = typeof body?.typeId === 'string' ? body.typeId : ''
    const label = typeof body?.label === 'string' ? body.label.trim() : ''
    const serial = typeof body?.serial === 'string' ? body.serial.trim() : ''
    const notes = typeof body?.notes === 'string' ? body.notes.trim() : ''
    if (label.length < 2 || label.length > 60)
      return fail(c, 400, 'label', 'Enter a device name.')
    const type = await c.env.DB.prepare('SELECT id FROM device_types WHERE id = ?')
      .bind(typeId)
      .first()
    if (!type) return fail(c, 400, 'type', 'Pick a device type.')
    const id = crypto.randomUUID()
    const now = nowIso()
    try {
      await c.env.DB.prepare(
        `INSERT INTO devices (id, device_type_id, label, serial, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'available', ?, ?, ?)`,
      )
        .bind(id, typeId, label, serial || null, notes || null, now, now)
        .run()
    } catch {
      return fail(c, 409, 'label_taken', 'That device name is already used.')
    }
    await audit(c, 'device.create', 'devices', id, null, { label, typeId, serial, notes })
    const devices = await listDevices(c.env.DB)
    return c.json(
      { device: devices.map(deviceView).find((device) => device.id === id) },
      201,
    )
  })

  app.patch('/api/admin/devices/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit devices.')
    const id = c.req.param('id')
    const before = (await listDevices(c.env.DB)).map(deviceView).find((d) => d.id === id)
    if (!before) return fail(c, 404, 'device', 'Device not found.')
    const body = await c.req.json().catch(() => null)
    const label = typeof body?.label === 'string' ? body.label.trim() : before.label
    const serial =
      typeof body?.serial === 'string' ? body.serial.trim() || null : before.serial
    const notes = typeof body?.notes === 'string' ? body.notes.trim() || null : before.notes
    const status =
      body?.status === 'maintenance' || body?.status === 'retired' || body?.status === 'available'
        ? body.status
        : before.status
    if (label.length < 2 || label.length > 60)
      return fail(c, 400, 'label', 'Enter a device name.')

    // A device can move to another type, which re-prices it from that type's
    // hourly rate. Sessions and bookings keep the rate snapshotted when they
    // were opened or booked, so a move never rewrites an existing bill.
    const typeId =
      body && typeof body.typeId === 'string' && body.typeId ? body.typeId : before.typeId
    if (typeId !== before.typeId) {
      const type = await c.env.DB.prepare('SELECT id FROM device_types WHERE id = ?')
        .bind(typeId)
        .first()
      if (!type) return fail(c, 400, 'type', 'Pick a device type.')
    }

    const tableId =
      body && 'tableId' in body
        ? typeof body.tableId === 'string' && body.tableId
          ? body.tableId
          : null
        : before.tableId
    if (tableId) {
      const table = await c.env.DB.prepare(
        'SELECT id FROM cafe_tables WHERE id = ? AND deleted_at IS NULL',
      )
        .bind(tableId)
        .first()
      if (!table) return fail(c, 400, 'table', 'That table does not exist.')
    }

    const now = nowIso()
    const statements = [
      c.env.DB.prepare(
        'UPDATE devices SET device_type_id = ?, label = ?, serial = ?, notes = ?, status = ?, updated_at = ? WHERE id = ?',
      ).bind(typeId, label, serial, notes, status, now, id),
      c.env.DB.prepare('DELETE FROM cafe_table_devices WHERE device_id = ?').bind(id),
    ]
    if (tableId)
      statements.push(
        c.env.DB.prepare(
          'INSERT INTO cafe_table_devices (table_id, device_id) VALUES (?, ?)',
        ).bind(tableId, id),
      )
    try {
      await c.env.DB.batch(statements)
    } catch {
      return fail(c, 409, 'device_update', 'That device name or table is already in use.')
    }
    await audit(c, 'device.update', 'devices', id, before, {
      typeId,
      label,
      serial,
      notes,
      status,
      tableId,
    })
    const devices = await listDevices(c.env.DB)
    return c.json({ device: devices.map(deviceView).find((device) => device.id === id) })
  })

  app.delete('/api/admin/devices/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can remove devices.')
    const id = c.req.param('id')
    const before = (await listDevices(c.env.DB)).map(deviceView).find((d) => d.id === id)
    if (!before) return fail(c, 404, 'device', 'Device not found.')
    // A removed device is a real delete, so the undo in the audit page has to
    // rebuild it: the entry keeps the whole row and the table it was mounted on.
    const removedRow = await c.env.DB.prepare('SELECT * FROM devices WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    const tableLink = await c.env.DB.prepare(
      'SELECT table_id FROM cafe_table_devices WHERE device_id = ?',
    )
      .bind(id)
      .first<{ table_id: string }>()
    const used = await c.env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM session_devices WHERE device_id = ?) +
         (SELECT COUNT(*) FROM booking_devices WHERE device_id = ?) AS n`,
    )
      .bind(id, id)
      .first<{ n: number }>()
    const now = nowIso()
    if (Number(used?.n ?? 0) > 0) {
      await c.env.DB.prepare(
        `UPDATE devices SET status = 'retired', deleted_at = ?, updated_at = ? WHERE id = ?`,
      )
        .bind(now, now, id)
        .run()
      await audit(c, 'device.retire', 'devices', id, before, { status: 'retired' })
      return c.json({ retired: true })
    }
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM cafe_table_devices WHERE device_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(id),
    ])
    await audit(
      c,
      'device.remove',
      'devices',
      id,
      { device: removedRow ?? before, tableId: tableLink?.table_id ?? null },
      null,
    )
    return c.json({ removed: true })
  })

  app.post('/api/admin/tables', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can add tables.')
    const body = await c.req.json().catch(() => null)
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const zone = ZONES.includes(body?.zone) ? body.zone : 'main'
    const seats = Number(body?.seats ?? 2)
    const hourlyRateMinor =
      body?.hourlyRateMinor === undefined || body?.hourlyRateMinor === null || body?.hourlyRateMinor === ''
        ? null
        : Number(body.hourlyRateMinor)
    if (name.length < 1 || name.length > 40)
      return fail(c, 400, 'name', 'Enter a table name.')
    if (!Number.isInteger(seats) || seats < 1 || seats > 30)
      return fail(c, 400, 'seats', 'Seats must be between 1 and 30.')
    if (
      hourlyRateMinor !== null &&
      (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 100_000_000)
    )
      return fail(c, 400, 'rate', 'Enter a valid table hourly rate, or leave it empty.')
    const id = crypto.randomUUID()
    const now = nowIso()
    try {
      await c.env.DB.prepare(
        `INSERT INTO cafe_tables
           (id, name, zone, seats, hourly_rate_minor, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM cafe_tables), ?, ?)`,
      )
        .bind(id, name, zone, seats, hourlyRateMinor, now, now)
        .run()
    } catch {
      return fail(c, 409, 'name_taken', 'That table name is already used.')
    }
    await audit(c, 'table.create', 'cafe_tables', id, null, {
      name,
      zone,
      seats,
      hourlyRateMinor,
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/admin/tables/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit tables.')
    const id = c.req.param('id')
    const before = (await listTables(c.env.DB)).find((table) => table.id === id)
    if (!before) return fail(c, 404, 'table', 'Table not found.')
    const body = await c.req.json().catch(() => null)
    const name = typeof body?.name === 'string' ? body.name.trim() : before.name
    const zone = ZONES.includes(body?.zone) ? body.zone : before.zone
    const seats = Number(body?.seats ?? before.seats)
    const active = typeof body?.active === 'boolean' ? (body.active ? 1 : 0) : before.active
    // An explicit null (or empty string) clears the table-time rate.
    const hourlyRateMinor =
      body && 'hourlyRateMinor' in body
        ? body.hourlyRateMinor === null || body.hourlyRateMinor === ''
          ? null
          : Number(body.hourlyRateMinor)
        : before.hourly_rate_minor
    if (name.length < 1 || name.length > 40)
      return fail(c, 400, 'name', 'Enter a table name.')
    if (!Number.isInteger(seats) || seats < 1 || seats > 30)
      return fail(c, 400, 'seats', 'Seats must be between 1 and 30.')
    if (
      hourlyRateMinor !== null &&
      (!Number.isInteger(hourlyRateMinor) || hourlyRateMinor < 0 || hourlyRateMinor > 100_000_000)
    )
      return fail(c, 400, 'rate', 'Enter a valid table hourly rate, or leave it empty.')
    try {
      await c.env.DB.prepare(
        `UPDATE cafe_tables SET name = ?, zone = ?, seats = ?, hourly_rate_minor = ?,
           active = ?, updated_at = ? WHERE id = ?`,
      )
        .bind(name, zone, seats, hourlyRateMinor, active, nowIso(), id)
        .run()
    } catch {
      return fail(c, 409, 'name_taken', 'That table name is already used.')
    }
    await audit(c, 'table.update', 'cafe_tables', id, before, {
      name,
      zone,
      seats,
      active,
      hourlyRateMinor,
    })
    return c.json({ ok: true })
  })

  app.delete('/api/admin/tables/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can remove tables.')
    const id = c.req.param('id')
    const before = (await listTables(c.env.DB)).find((table) => table.id === id)
    if (!before) return fail(c, 404, 'table', 'Table not found.')
    const busy = await c.env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM play_sessions WHERE table_id = ? AND status = 'open') +
         (SELECT COUNT(*) FROM bookings WHERE table_id = ? AND status IN ('pending','confirmed','seated')) AS n`,
    )
      .bind(id, id)
      .first<{ n: number }>()
    if (Number(busy?.n ?? 0) > 0)
      return fail(c, 409, 'table_busy', 'This table has an open session or a live booking.')
    const now = nowIso()
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM cafe_table_devices WHERE table_id = ?').bind(id),
      c.env.DB.prepare('UPDATE cafe_tables SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(
        now,
        now,
        id,
      ),
    ])
    await audit(c, 'table.remove', 'cafe_tables', id, before, null)
    return c.json({ removed: true })
  })

  app.post('/api/settings/ewallet-qr', qrUploadLimit, async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can change the payment QR.')
    if (!c.env.FILES) return fail(c, 503, 'files', 'File storage is not configured.')
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      return fail(c, 400, 'file', 'Send the image as form data.')
    }
    const file = form.get('file')
    if (!(file instanceof File)) return fail(c, 400, 'file', 'Pick an image.')
    if (!QR_TYPES.has(file.type))
      return fail(c, 400, 'file_type', 'Pick a PNG, JPEG or WebP image.')
    if (file.size > QR_MAX) return fail(c, 413, 'file_size', 'Keep the image under 300 KB.')
    const current = await getSettings(c.env.DB)
    const bytes = await file.arrayBuffer()
    await c.env.FILES.put(QR_KEY, bytes, {
      httpMetadata: { contentType: file.type, cacheControl: 'private, max-age=300' },
    })
    await c.env.DB.prepare(
      `UPDATE settings SET ewallet_qr_r2_key = ?, updated_by = ?, updated_at = ? WHERE id = 'default'`,
    )
      .bind(QR_KEY, c.get('staff').id, nowIso())
      .run()
    await audit(c, 'settings.qr', 'settings', 'default', current, { key: QR_KEY, size: file.size })
    return c.json({ hasQr: true })
  })

  app.get('/api/settings/ewallet-qr', async (c) => {
    if (!c.env.FILES) return c.json({ error: 'No storage.' }, 404)
    const object = await c.env.FILES.get(QR_KEY)
    if (!object) return c.json({ error: 'No QR.' }, 404)
    return new Response(object.body, {
      headers: {
        'Content-Type': object.httpMetadata?.contentType || 'image/png',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })

  app.delete('/api/settings/ewallet-qr', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can change the payment QR.')
    if (c.env.FILES) await c.env.FILES.delete(QR_KEY)
    const current = await getSettings(c.env.DB)
    await c.env.DB.prepare(
      `UPDATE settings SET ewallet_qr_r2_key = NULL, updated_by = ?, updated_at = ? WHERE id = 'default'`,
    )
      .bind(c.get('staff').id, nowIso())
      .run()
    await audit(c, 'settings.qr_remove', 'settings', 'default', current, null)
    return c.json({ hasQr: false })
  })
}
