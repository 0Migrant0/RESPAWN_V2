export type Role = 'superadmin' | 'admin' | 'employee'

export type Staff = {
  id: string
  fullName: string
  role: Role
  loginKind: 'email' | 'username'
  email: string | null
  username: string | null
}

export type StaffStatus = 'active' | 'suspended' | 'archived'

export type ManagedStaff = {
  id: string
  fullName: string
  role: Role
  loginKind: 'email' | 'username'
  email: string | null
  username: string | null
  phone: string | null
  status: StaffStatus
  lastLoginAt: string | null
  locked: boolean
  liveSessions: number
  createdAt: string
}

export type LoginLogEntry = {
  id: string
  staffId: string
  staffName: string
  role: Role
  /** Signed id the server sets in an HttpOnly cookie; browsers expose no MAC. */
  deviceId: string | null
  /** True when this staff member had never signed in from that device before. */
  newDevice: boolean
  ip: string | null
  userAgent: string | null
  createdAt: string
  lastSeenAt: string
  active: boolean
}

export type SessionState = {
  setupRequired: boolean
  staff: Staff | null
  settings: SettingsSummary | null
}

export type SettingsSummary = {
  cafeName: string
  currency: string
  currencySymbol: string
  currencyDecimals: number
  timezone: string
  locale: string
  taxRateBp: number
  taxInclusive: number
  maxSessionMinutes: number
  closingTime: string
  approvalThresholdMinor: number
}

export type EditableSettings = SettingsSummary & {
  roundingMinutes: number
  minimumChargeMinutes: number
  ewalletName: string | null
  ewalletAddress: string | null
  hasQr: boolean
  loyaltyEnabled: boolean
  loyaltyStampGoal: number
  loyaltyStampTrigger: 'honored' | 'created'
  loyaltyRewardKind: 'percent' | 'fixed'
  loyaltyRewardBp: number
  loyaltyRewardMinor: number
}

export type DeviceView = {
  id: string
  label: string
  serial: string | null
  status: 'available' | 'maintenance' | 'retired'
  notes: string | null
  typeId: string
  typeCode: string
  typeName: string
  hourlyRateMinor: number
  tableId: string | null
  tableName: string | null
}

export type SessionAttention = 'due' | 'overdue' | 'closing' | 'overtime'

export type OpenSessionSummary = {
  id: string
  startedAt: string
  itemsTotalMinor: number
  devicesCount: number
  staffName: string
  /** The customer's name, when the desk typed one or the queue carried it. */
  customerName: string
  plannedEndAt: string | null
  attention: SessionAttention | null
}

export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'seated'
  | 'completed'
  | 'cancelled'
  | 'no_show'

export type Booking = {
  id: string
  code: string
  customerName: string
  customerPhone: string | null
  tableId: string | null
  tableName: string | null
  startsAt: string
  endsAt: string
  status: BookingStatus
  source: 'walk_in' | 'phone' | 'online'
  expectedGuests: number
  notes: string | null
  /** True when the booking is paid at the desk. Unpaid bookings add a warning at session start. */
  isPaid: boolean
  /** Device labels, in the booking's order. */
  devices: string[]
  /** The same devices by id: labels can repeat, ids cannot. */
  deviceIds: string[]
  devicesCount: number
  /** The customer's stamp card, when the booking names one. */
  loyaltyCard: { customerId: string; cardCode: string; customerName: string } | null
  createdBy: string
  createdAt: string
  cancelledReason: string | null
  isNow: boolean
}

export type BookingList = {
  bookings: Booking[]
  date: string
  today: string
  counts: { live: number; cancelled: number; no_show: number; completed: number }
  timezone: string
}

export type TableView = {
  id: string
  name: string
  zone: string
  seats: number
  active: boolean
  hourlyRateMinor: number | null
  devices: DeviceView[]
  bookings: Booking[]
  reservedNow: boolean
  session: OpenSessionSummary | null
}

export type DeviceTypeView = {
  id: string
  code: string
  name: string
  hourlyRateMinor: number
  minMinutes: number
}

export type FloorDevice = DeviceView & {
  session: OpenSessionSummary | null
  /** Bookings that hold this device, so the tile can name the next guest. */
  bookings: Booking[]
}

export type Floor = {
  currencySymbol: string
  currencyDecimals: number
  /** Every device on the floor, carrying its live session when it has one. */
  devices: FloorDevice[]
  liveCount: number
  /** Tables are optional: zones can be empty and the floor still works. */
  zones: { zone: string; tables: TableView[] }[]
  unassigned: DeviceView[]
  typeCount: number
  bookings: { todayCount: number; nextStartsAt: string | null }
}

export type Catalog = {
  settings: EditableSettings
  types: DeviceTypeView[]
  devices: DeviceView[]
  tables: TableView[]
}

export type SessionItem = {
  id: string
  seq: number
  name: string
  category: string | null
  qty: number
  unitPriceMinor: number
  lineTotalMinor: number
  status: 'active' | 'void'
  voidReason: string | null
  addedAt: string
}

export type SessionDevice = {
  id: string
  deviceId: string
  label: string
  typeCode: string
  hourlyRateMinor: number
  addedAt: string
}

export type MenuProduct = {
  id: string
  name: string
  priceMinor: number
  category: string
}

export type MenuProductRow = {
  id: string
  name: string
  priceMinor: number
  available: boolean
  categoryId: string
  category: string
}

export type MenuCategory = {
  id: string
  name: string
  nameEn: string | null
  kind: string
  active: boolean
  count: number
}

export type MenuCatalog = {
  categories: MenuCategory[]
  // One flat list in the owner's order, across every category.
  products: MenuProductRow[]
  currency: { symbol: string; decimals: number }
}

export type SessionPayment = {
  id: string
  amountMinor: number
  direction: number
  kind: string
  method: string
  reference: string | null
  createdAt: string
  takenBy: string
}

export type BillingQuote = {
  table: { label: string; minutes: number; rateMinor: number; amountMinor: number } | null
  devices: {
    id: string
    label: string
    typeCode: string
    minutes: number
    rateMinor: number
    amountMinor: number
  }[]
  billedMinutes: number
  elapsedMinutes: number
  timeMinor: number
  itemsMinor: number
  discountMinor: number
  taxMinor: number
  totalMinor: number
  paidMinor: number
  balanceMinor: number
  maxMinutes: number
}

export type ReceiptListItem = {
  id: string
  number: string
  kind: string
  issuedAt: string
  date: string
  tableName: string | null
  orderKind: string | null
  totalMinor: number
  paidMinor: number
  refundMinor: number
  currency: string
  issuedBy: string
  reprintCount: number
  lastReprintAt: string | null
  voidedAt: string | null
}

export type ReceiptList = {
  receipts: ReceiptListItem[]
  currency: { symbol: string; decimals: number }
  today: string
}

export type ReceiptPayload = {
  title?: string
  cafeName: string
  currency: string
  symbol: string
  decimals: number
  number: string
  issuedAt: string
  tableName: string
  openedAt: string
  closedAt: string
  openedBy: string
  closedBy: string
  devices: { label: string; typeCode: string; minutes: number; rateMinor: number; amountMinor: number }[]
  tableTime: { label: string; minutes: number; rateMinor: number; amountMinor: number } | null
  items: { seq: number; name: string; qty: number; unitPriceMinor: number; lineTotalMinor: number }[]
  totals: {
    timeMinor: number
    itemsMinor: number
    discountMinor: number
    loyaltyDiscountMinor?: number
    taxMinor: number
    totalMinor: number
  }
  /** Present when a loyalty card was used on this ticket. */
  loyalty?: {
    cardCode: string
    customerName: string
    rewardUsed: number
    discountMinor: number
    stamps: number
    goal: number
    rewardsAfter: number
    /** Points this session added to the card. */
    pointsAwarded?: number
    /** 1 when closing this session added the visit's points. */
    stampAdded?: number
  } | null
  payments: SessionPayment[]
  paidMinor: number
  balanceMinor: number
  /** Amount of the overpayment handed back at close, if any. */
  refundMinor?: number
  ewalletAddress: string | null
  receiptFooter: string | null
}

export type SessionDetail = {
  session: {
    id: string
    tableId: string | null
    tableName: string
    customerName: string
    status: 'open' | 'closed' | 'void'
    startedAt: string
    tableRateMinor: number
    plannedEndAt: string | null
    endedAt: string | null
    openedBy: string
    billedMinutes: number | null
    attention: SessionAttention | null
    /** The booking this session belongs to, when there is one. */
    booking: { code: string; isPaid: boolean } | null
  }
  devices: SessionDevice[]
  /** The coupon applied to this visit, when the cashier redeemed one. */
  coupon: { code: string; amountMinor: number } | null
  /** The stamp card the visit carries, when one was named at the desk. */
  loyaltyCard: { customerId: string; cardCode: string; customerName: string } | null
  items: SessionItem[]
  menu: MenuProduct[]
  payments: SessionPayment[]
  receiptId: string | null
  canPay: boolean
  billing: { maxMinutes: number; roundingMinutes: number; minimumChargeMinutes: number }
  wallet: { name: string | null; address: string | null; hasQr: boolean }
  totals: {
    itemsMinor: number
    timeMinor: number
    discountMinor: number
    taxMinor: number
    totalMinor: number
    paidMinor: number
    balanceMinor: number
    creditMinor: number
  }
  currency: { symbol: string; decimals: number }
  canVoid: boolean
  canAddCustom: boolean
  /** An admin or the owner: may detach the card, void items and add custom ones. */
  canManage: boolean
  availableDevices: { id: string; label: string; typeCode: string; hourlyRateMinor: number }[]
  tables: { id: string; name: string }[]
}

export type QueueEntry = {
  id: string
  /** Position in the waiting list counted from 1: the number staff call out. */
  ticket: number
  name: string
  phone: string | null
  partySize: number
  notes: string | null
  status: 'waiting' | 'seated'
  /** The customer's stamp card, when the entry names one. */
  loyaltyCard: { customerId: string; cardCode: string; customerName: string } | null
  /** The device the customer asked to wait for, when the door noted one. */
  device: { id: string; label: string } | null
  createdAt: string
  seatedAt: string | null
  sessionId: string | null
  addedBy: string
}

export type QueueBoard = {
  /** Waiting entries, oldest first: the first one is next. */
  entries: QueueEntry[]
  /** Customers seated from the list today. */
  seatedToday: number
  loyaltyEnabled: boolean
  /** Devices the door can name as what a customer waits for. */
  devices: { id: string; label: string; typeCode: string; busy: boolean }[]
}

export type ApiError = { error: { code: string; message: string } }

export type OrderKind = 'counter' | 'takeaway'

export type CounterOrderItem = {
  id: string
  seq: number
  name: string
  category: string | null
  qty: number
  unitPriceMinor: number
  lineTotalMinor: number
  status: 'active' | 'void'
  voidReason: string | null
}

export type CounterOrder = {
  id: string
  kind: OrderKind
  status: 'open' | 'settled' | 'void'
  tableId: string | null
  tableName: string | null
  createdAt: string
  settledAt: string | null
  createdBy: string
  itemsCount: number
  subtotalMinor: number
  discountMinor: number
  taxMinor: number
  totalMinor: number
  paidMinor: number
  coupon: { code: string; amountMinor: number } | null
  items: CounterOrderItem[]
}

export type OrderMenuItem = {
  id: string
  name: string
  priceMinor: number
  categoryId: string
  category: string
}

export type OrderBoard = {
  orders: CounterOrder[]
  recent: {
    receiptId: string
    number: string
    orderId: string | null
    kind: OrderKind
    tableName: string | null
    totalMinor: number
    issuedAt: string
    issuedBy: string
    voidedAt: string | null
  }[]
  menu: OrderMenuItem[]
  tables: { id: string; name: string; zone: string }[]
  currency: { symbol: string; decimals: number }
  counts: { open: number; settledToday: number }
  canManage: boolean
}

export type CouponScope = 'order' | 'items' | 'devices' | 'all'

export type CouponStatus = 'active' | 'inactive' | 'scheduled' | 'expired' | 'used_up'

export type CouponTarget = {
  type: 'product' | 'category' | 'device' | 'device_type'
  id: string
  name: string
}

export type Coupon = {
  id: string
  code: string
  description: string | null
  scope: CouponScope
  discountType: 'percent' | 'fixed'
  percent: number | null
  fixedMinor: number | null
  maxUses: number | null
  usedCount: number
  minSubtotalMinor: number
  minQty: number
  minDevices: number
  stackable: boolean
  validFrom: string | null
  validTo: string | null
  active: boolean
  status: CouponStatus
  targets: CouponTarget[]
  createdAt: string
}

export type SalesReport = {
  cafeName: string
  range: {
    /** Business dates (YYYY-MM-DD) of both edges. */
    from: string
    to: string
    /** The edges as the report shows them: a date, or a date with the café clock time. */
    fromText: string
    toText: string
    days: number
    preset: string
  }
  today: string
  timezone: string
  generatedAt: string
  currency: { symbol: string; decimals: number }
  totals: {
    revenueMinor: number
    sessionRevenueMinor: number
    orderRevenueMinor: number
    playMinor: number
    itemsMinor: number
    discountsMinor: number
    refundsMinor: number
    sessionsCount: number
    ordersCount: number
    receiptsCount: number
    billedMinutes: number
    avgSessionMinor: number
  }
  tenders: { method: string; amountMinor: number; count: number }[]
  categories: { name: string; qty: number; amountMinor: number }[]
  items: { name: string; category: string | null; qty: number; amountMinor: number }[]
  daily: { date: string; revenueMinor: number; receipts: number }[]
  staff: { name: string; receipts: number; amountMinor: number }[]
  /** Money per cashier who took it. It is a separate check, not part of the totals. */
  cashiers: {
    name: string
    payments: number
    collectedMinor: number
    refundedMinor: number
    netMinor: number
    cashNetMinor: number
  }[]
  bookings: {
    total: number
    completed: number
    cancelled: number
    noShow: number
    live: number
  }
  coupons: { count: number; amountMinor: number }
  loyalty: {
    cards: number
    newCards: number
    stampsCurrent: number
    rewardsOutstanding: number
    stampsIssued: number
    rewardsEarned: number
    rewardsRedeemed: number
    discountMinor: number
    topCards: {
      name: string
      cardCode: string
      stamps: number
      rewards: number
      lifetimeStamps: number
    }[]
  }
  usage: {
    devices: {
      label: string
      typeCode: string
      sessions: number
      minutes: number
      amountMinor: number
    }[]
    tables: { name: string; sessions: number; minutes: number; amountMinor: number }[]
  }
}

export type AuditSessionInfo = {
  startedAt: string | null
  endedAt: string | null
  /** Billed minutes once closed, or minutes elapsed so far while it is live. */
  minutes: number
  billedMinutes: number | null
  live: boolean
}

export type AuditBookingInfo = {
  startsAt: string
  endsAt: string
}

export type AuditEntry = {
  id: string
  actorName: string | null
  actorRole: string | null
  action: string
  entityType: string
  entityId: string
  /** Names of the devices this activity touched, when any. */
  devices: string[]
  /** The booking time behind this activity, when there is one. */
  bookingInfo: AuditBookingInfo | null
  /** The session behind this activity, when there is one. */
  sessionInfo: AuditSessionInfo | null
  before: unknown
  after: unknown
  /** The audit page may reverse this entry, for seven days after it happened. */
  undoable: boolean
  undoneAt: string | null
  createdAt: string
}

export type AuditLogPage = {
  days: number
  from: string
  to: string
  timezone: string
  currency: { symbol: string; decimals: number }
  entries: AuditEntry[]
}

export type BackupFile = {
  app: string
  version: number
  exportedAt: string
  tables: Record<string, Record<string, unknown>[]>
  counts: Record<string, number>
}

export type LoyaltyProgram = {
  enabled: boolean
  /** Points a card holds before it is full. */
  stampGoal: number
  /** Points every visit is worth, before the extra-hour bonus. */
  pointsPerSession: number
  /** Points each started hour after the first adds. */
  pointsPerExtraHour: number
  stampTrigger: 'honored' | 'created'
  rewardKind: 'percent' | 'fixed'
  rewardBp: number
  rewardMinor: number
}

export type LoyaltyCustomer = {
  id: string
  cardCode: string
  name: string
  phone: string | null
  notes: string | null
  stamps: number
  rewards: number
  lifetimeStamps: number
  lifetimeSpendMinor: number
  lastVisitAt: string | null
  status: 'active' | 'blocked'
  createdAt: string
}

export type LoyaltyLedgerEntry = {
  id: string
  kind: 'stamp' | 'reward' | 'redeem' | 'adjust'
  stampsAfter: number
  rewardsAfter: number
  valueMinor: number
  note: string | null
  createdAt: string
  receiptId: string | null
  receiptNumber: string | null
  sessionId: string | null
  orderId: string | null
  bookingId: string | null
  bookingCode: string | null
  actorName: string | null
}

export type LoyaltyBoard = {
  program: LoyaltyProgram
  customers: LoyaltyCustomer[]
  counts: { cards: number; active: number; stampsCurrent: number; rewardsOutstanding: number }
  canAdjust: boolean
  currency: { symbol: string; decimals: number }
}

export type LoyaltyCustomerDetail = {
  customer: LoyaltyCustomer
  program: LoyaltyProgram | null
  ledger: LoyaltyLedgerEntry[]
  canAdjust: boolean
  currency: { symbol: string; decimals: number }
}

export type LoyaltyQuote = {
  /** Just enough for the payment dialogs to name the card. */
  customer: { cardCode: string; name: string }
  reward: {
    stamps: number
    goal: number
    rewards: number
    discountMinor: number
    available: boolean
    reason: 'no_reward' | 'small_ticket' | null
  }
}

export type CouponCatalog = {
  coupons: Coupon[]
  categories: { id: string; name: string }[]
  products: { id: string; name: string; categoryId: string; priceMinor: number }[]
  currency: { symbol: string; decimals: number }
  today: string
}
