import type { LoyaltyProgram, Role } from '../shared/types'

// One wording for the points rule, shared by Settings, the loyalty page and
// both payment dialogs. The copy drifted once when every screen kept its own.
export type StampTrigger = LoyaltyProgram['stampTrigger']

export const loyaltySessionStamp = 'الجلسة تحتسب نقاطها مرة واحدة عند إغلاقها.'

export function loyaltyTriggerTitle(trigger: StampTrigger): string {
  return trigger === 'created' ? 'عند إنشاء الحجز' : 'عند الجلوس أو إتمام الحجز'
}

function loyaltyTriggerRule(trigger: StampTrigger): string {
  return trigger === 'created'
    ? 'تبقى نقاط الحجز لو أُلغي بعد إنشائه أو لم يحضر'
    : 'الحجز الملغى أو الغائب لا يحتسب نقاطًا'
}

export function loyaltyTriggerHelp(trigger: StampTrigger): string {
  return trigger === 'created'
    ? `يحتسب الحجز نقاطه لحظة إنشائه، و${loyaltyTriggerRule(trigger)}. ${loyaltySessionStamp}`
    : `${loyaltyTriggerRule(trigger)} — النقاط عند الجلوس أو الإتمام فقط. ${loyaltySessionStamp}`
}

/** A span of minutes in the desk's words: «ساعة و٣٠ دقيقة». */
export function spanText(minutes: number): string {
  const total = Math.max(0, Math.round(minutes))
  const hours = Math.floor(total / 60)
  const rest = total % 60
  if (!hours) return `${rest} دقيقة`
  const hourText = hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتان' : `${hours} ساعات`
  return rest ? `${hourText} و${rest} دقيقة` : hourText
}

/**
 * The booked part of a live session, for the line beside its running clock:
 * how long it was booked for and how much of it is left (negative = late).
 */
export function bookedLeft(
  session: { startedAt: string; plannedEndAt: string | null },
  now: number,
): { booked: number; left: number } | null {
  if (!session.plannedEndAt) return null
  const end = new Date(session.plannedEndAt).getTime()
  if (Number.isNaN(end)) return null
  const booked = Math.max(0, Math.round((end - new Date(session.startedAt).getTime()) / 60_000))
  return { booked, left: Math.round((end - now) / 60_000) }
}

/** The value of one card reward, as the desk writes it. */
export function loyaltyRewardText(
  program: LoyaltyProgram,
  symbol: string,
  decimals: number,
): string {
  return program.rewardKind === 'fixed'
    ? money(program.rewardMinor, symbol, decimals)
    : `${(program.rewardBp / 100).toFixed(program.rewardBp % 100 ? 1 : 0)}%`
}

const arabicPoints = (n: number) =>
  n === 1 ? 'نقطة واحدة' : n === 2 ? 'نقطتان' : n <= 10 ? `${n} نقاط` : `${n} نقطة`

/**
 * How far the card is and what reaching the goal is worth. Single-sourced so
 * the loyalty page and both payment dialogs cannot drift apart.
 */
export function loyaltyProgressText(stamps: number, goal: number, rewardText: string): string {
  const left = Math.max(0, goal - stamps)
  if (left === 0)
    return `المكافأة جاهزة — خصم ${rewardText} يُستخدم عند التحصيل أو إغلاق الجلسة، بحد أقصى إجمالي الفاتورة.`
  return `باقي ${arabicPoints(left)} للمكافأة — خصم ${rewardText} على فاتورة واحدة، بحد أقصى إجمالي الفاتورة.`
}

// The session cookie is the primary credential. Some browsers (privacy modes,
// embedded previews, proxies that strip Set-Cookie) refuse to store it, so the
// login response also carries the token and we replay it in a header.
const TOKEN_KEY = 'respawn_session_token'
const TOKEN_HEADER = 'X-Session-Token'

let rememberedToken: string | null = null

export const SESSION_EXPIRED_EVENT = 'respawn:session-expired'

function sessionToken(): string | null {
  if (rememberedToken !== null) return rememberedToken
  try {
    rememberedToken = localStorage.getItem(TOKEN_KEY)
  } catch {
    rememberedToken = null
  }
  return rememberedToken
}

/** Auth header for requests that are not JSON (file downloads built with fetch). */
export function sessionAuthHeaders(): Record<string, string> {
  const token = sessionToken()
  return token ? { [TOKEN_HEADER]: token } : {}
}

export function rememberSessionToken(token: string | null) {
  rememberedToken = token
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* private mode without storage: the header still works for this page */
  }
}

export class ApiError extends Error {
  code: string
  /** What the server sent with the refusal, when it did: e.g. the clashing booking. */
  details: Record<string, unknown> | null
  constructor(message: string, code: string, details: Record<string, unknown> | null = null) {
    super(message)
    this.code = code
    this.details = details
  }
}

// A drop before any response arrives reaches the browser as a TypeError
// ("Failed to fetch"), the classic symptom of a proxy or Wi-Fi closing an idle
// keep-alive socket. Reads are safe to replay once on a fresh connection; a
// write is not, so it surfaces the failure instead of risking a double effect.
function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError
}

const RETRY_DELAY_MS = 400

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const token = sessionToken()
  const request: RequestInit = {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { [TOKEN_HEADER]: token } : {}),
      ...(init?.headers || {}),
    },
  }
  const send = () => fetch(url, request)
  let response: Response
  try {
    response = await send()
  } catch (error) {
    const method = (init?.method ?? 'GET').toUpperCase()
    if (!isNetworkFailure(error) || (method !== 'GET' && method !== 'HEAD')) throw error
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    response = await send()
  }
  const body = (await response.json().catch(() => null)) as
    | (T & { error?: { code?: string; message?: string; details?: Record<string, unknown> } })
    | null
  if (response.status === 401 && body?.error?.code === 'auth') {
    rememberSessionToken(null)
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
  }
  if (!response.ok)
    throw new ApiError(
      body?.error?.message || 'تعذّر إكمال الطلب. حاول مجددًا.',
      body?.error?.code || 'unknown',
      body?.error?.details ?? null,
    )
  return body as T
}

const AR_CODES: Record<string, string> = {
  action: 'إجراء الحجز غير معروف.',
  amount: 'أدخل مبلغًا صحيحًا.',
  approval_threshold: 'أدخل حد موافقة صحيحًا.',
  audit: 'تعذّر قراءة سجل التدقيق.',
  auth: 'انتهت جلستك. سجّل الدخول من جديد.',
  backup: 'تعذّر إنشاء النسخة الاحتياطية.',
  backup_fk: 'النسخة الاحتياطية تشير إلى حساب موظف غير موجود.',
  body: 'أرسل بيانات النموذج كاملة.',
  booking: 'تعذّر تنفيذ العملية على الحجز. تحقّق من الوقت والأجهزة.',
  booking_live: 'هذا الحجز عليه جلسة مفتوحة — أغلقها أولًا.',
  booking_receipt: 'هذا الحجز أصبح جلسة لها فاتورة — احذف الفاتورة من شاشة «الفواتير».',
  cafe_name: 'أدخل اسم المقهى.',
  cancel: 'تعذّر إلغاء الحجز.',
  category: 'اختر صنفًا صحيحًا.',
  clash: 'هذا الوقت يتعارض مع حجز آخر على الجهاز نفسه.',
  close: 'تعذّر إغلاق الجلسة.',
  closed: 'هذه الجلسة مغلقة بالفعل.',
  code: 'أدخل رمزًا صحيحًا.',
  coupon: 'هذا الكوبون غير موجود.',
  coupon_code: 'أدخل رمز الكوبون.',
  credentials: 'بيانات الدخول غير صحيحة.',
  cross_origin: 'رُفض الطلب من مصدر خارجي.',
  currency: 'استخدم رمز عملة من ثلاثة أحرف مثل SYP.',
  currency_decimals: 'استخدم ٠ أو ١ أو ٢ منازل عشرية للعملة.',
  currency_symbol: 'أدخل رمز العملة.',
  customer: 'أدخل اسم العميل (حرفان على الأقل).',
  customer_name: 'أدخل اسم العميل.',
  database: 'قاعدة البيانات غير جاهزة. حاول بعد قليل.',
  date: 'استخدم تاريخًا بصيغة YYYY-MM-DD.',
  device: 'هذا الجهاز غير موجود أو غير صالح.',
  device_unavailable: 'الجهاز خارج الخدمة — اختر جهازًا آخر أو أعده للخدمة أولًا.',
  device_update: 'تعذّر تحديث الجهاز.',
  duration: 'المدة يجب أن تكون بين ١٥ و ١٤٤٠ دقيقة.',
  email: 'أدخل بريدًا صحيحًا.',
  email_taken: 'هذا البريد مستخدم بالفعل.',
  ewallet_address: 'أدخل عنوان المحفظة.',
  ewallet_name: 'أدخل اسم المحفظة.',
  file: 'تعذّرت معالجة الملف.',
  file_size: 'اجعل حجم الصورة أقل من ٣٠٠ كيلوبايت.',
  file_type: 'اختر صورة PNG أو JPEG أو WebP.',
  files: 'تعذّرت قراءة الملفات.',
  fixed: 'أدخل مبلغ خصم أكبر من صفر.',
  guests: 'عدد الأشخاص يجب أن يكون بين ١ و ٣٠.',
  invalid_credentials: 'بيانات الدخول غير صحيحة.',
  item: 'هذا الصنف غير موجود.',
  label: 'أدخل اسمًا صحيحًا.',
  label_taken: 'اسم الجهاز مستخدم بالفعل.',
  locked: 'محاولات كثيرة. انتظر ١٥ دقيقة ثم حاول مجددًا.',
  max_uses: 'عدد الاستخدامات غير صحيح.',
  menu: 'تعذّر تحميل قائمة الأصناف.',
  method: 'اختر طريقة دفع.',
  min_devices: 'الحد الأدنى للأجهزة بين ٠ و ٢٠.',
  min_qty: 'الحد الأدنى للكمية بين ٠ و ٩٩٩.',
  min_subtotal: 'أدخل حدًا أدنى صحيحًا.',
  minutes: 'أدخل عدد دقائق صحيحًا.',
  name: 'هذا الاسم غير صالح.',
  name_taken: 'اسم الطاولة مستخدم بالفعل.',
  not_found: 'العنصر المطلوب غير موجود.',
  notes: 'اجعل الملاحظة أقل من ٣٠٠ حرف.',
  order: 'هذا الطلب غير موجود.',
  password: 'أدخل كلمة المرور.',
  past: 'اختر وقتًا ينتهي في المستقبل.',
  payment: 'اختر حالة الدفع: مدفوع أم غير مدفوع.',
  percent: 'النسبة يجب أن تكون بين ١ و ١٠٠.',
  phone: 'أدخل رقم هاتف صحيحًا.',
  pin: 'الرمز (PIN) يجب أن يكون من ٤ إلى ٨ أرقام.',
  planned: 'الوقت المخطط يجب أن يكون بين ١٥ و ١٤٤٠ دقيقة.',
  price: 'أدخل سعرًا صحيحًا.',
  product: 'هذا المنتج غير موجود.',
  qty: 'أدخل كمية صحيحة.',
  queue: 'تعذّر تنفيذ العملية على الدور.',
  queue_device: 'اختر جهازًا صحيحًا من الدور.',
  queue_name: 'أدخل اسم الزبون في الدور.',
  queue_notes: 'اجعل ملاحظة الدور قصيرة.',
  queue_party: 'عدد الأشخاص في الدور غير صحيح.',
  queue_phone: 'رقم هاتف الدور غير صحيح.',
  queue_seated: 'هذا الزبون جالس بالفعل.',
  queue_status: 'حالة الدور غير صحيحة.',
  range: 'القيمة خارج النطاق المسموح.',
  rate: 'أدخل سعر ساعة صحيحًا.',
  rates: 'تعذّر تحديث الأسعار.',
  receipt: 'هذا الإيصال غير موجود.',
  receipt_delete: 'تعذّر حذف الإيصال.',
  receipt_void: 'تعذّر إلغاء الإيصال.',
  restore: 'تعذّرت استعادة النسخة الاحتياطية.',
  seats: 'عدد المقاعد يجب أن يكون صحيحًا.',
  self_delete: 'لا يمكنك حذف حسابك من هنا.',
  server: 'خطأ في الخادم. حاول مجددًا.',
  session: 'هذه الجلسة غير موجودة.',
  session_closed: 'الجلسة مغلقة — حصّلها عند الإغلاق.',
  session_empty: 'لا يوجد في الجلسة ما يكفي للخصم.',
  session_open: 'هناك جلسة مفتوحة بالفعل.',
  settings: 'الإعدادات غير محفوظة بعد.',
  setup_done: 'البوابة لديها مالك بالفعل.',
  settle: 'تعذّر تحصيل الجلسة.',
  staff: 'هذا الموظف غير موجود.',
  staff_delete: 'تعذّر حذف الموظف.',
  staff_update: 'تعذّر تحديث الموظف.',
  starts_at: 'اختر تاريخ الحجز ووقته.',
  status: 'حالة الحجز لا تسمح بهذا الإجراء.',
  table: 'هذه الطاولة غير موجودة.',
  table_busy: 'هذه الطاولة عليها جلسة أو حجز قائم.',
  taken: 'هذه القيمة مستخدمة بالفعل.',
  target: 'العنصر المختار لم يعد موجودًا.',
  timezone: 'استخدم منطقة زمنية صحيحة مثل Asia/Damascus.',
  too_large: 'الطلب أكبر من الحد المسموح.',
  transition: 'لا يمكن تنفيذ هذا الإجراء على حالة الحجز الحالية.',
  type: 'اختر نوعًا صحيحًا.',
  undo_conflict: 'تعذّر التراجع — تغيّرت البيانات بعده.',
  undo_data: 'بيانات التراجع غير صالحة.',
  undo_done: 'تم التراجع من قبل.',
  undo_expired: 'انتهت مدة التراجع (٧ أيام).',
  undo_kind: 'هذه الحركة لا تقبل التراجع.',
  username: 'اسم المستخدم من ٣ إلى ٣٢ حرفًا إنجليزيًا صغيرًا أو رقمًا أو . أو - أو _.',
  username_taken: 'اسم المستخدم مستخدم بالفعل.',
  valid_from: 'استخدم تاريخ بداية صحيحًا.',
  valid_to: 'استخدم تاريخ نهاية صحيحًا.',
  void: 'تعذّر إلغاء العملية.',
  role: 'هذا الإجراء للمالك فقط.',
  self_edit: 'حسابك لا يُعدَّل من هنا.',
  owner_locked: 'حساب المالك لا يُعدَّل من هنا.',
  coupon_invalid: 'لا يوجد كوبون بهذا الرمز.',
  coupon_inactive: 'هذا الكوبون موقوف.',
  coupon_scheduled: 'هذا الكوبون لم يبدأ بعد.',
  coupon_expired: 'انتهت صلاحية هذا الكوبون.',
  coupon_used_up: 'بلغ هذا الكوبون حد استخدامه.',
  coupon_scope: 'هذا الكوبون لوقت الأجهزة، لا يصلح للطلبات.',
  coupon_target: 'هذا الكوبون لا ينطبق على أصناف الطلب.',
  coupon_minimum: 'الطلب أقل من الحد الأدنى لهذا الكوبون.',
  coupon_zero: 'هذا الكوبون لا يعطي خصمًا على هذا الطلب.',
  coupon_applied: 'الطلب عليه كوبون بالفعل — أزله أولًا.',
  loyalty_disabled: 'برنامج الولاء غير مفعّل — يفعّله المالك من الإعدادات.',
  loyalty_card: 'لا توجد بطاقة ولاء بهذا الرمز.',
  loyalty_blocked: 'هذه البطاقة موقوفة.',
  loyalty_reward: 'لا توجد مكافأة جاهزة على هذه البطاقة بعد.',
  loyalty_zero: 'إجمالي الفاتورة صغير جدًا لهذه المكافأة.',
  loyalty_balance: 'البطاقة لا تحمل هذا العدد من النقاط أو المكافآت.',
  loyalty_stamps: 'أدخل تغييرًا صحيحًا وغير صفري في النقاط أو المكافآت.',
  loyalty_note: 'اكتب سبب تعديل البطاقة.',
  loyalty_goal: 'عدد نقاط البطاقة يجب أن يكون بين ١ و ١٠٠٠.',
  loyalty_trigger: 'اختر متى يحتسب الحجز نقاطه.',
  loyalty_kind: 'اختر نوع المكافأة: نسبة أو مبلغ ثابت.',
  loyalty_value: 'أدخل قيمة مكافأة صحيحة.',
  phone_taken: 'هذا الهاتف مرتبط ببطاقة أخرى.',
  card_taken: 'تعذّر إصدار رمز بطاقة فريد — أعد المحاولة.',
  code_taken: 'رمز الكوبون مستخدم بالفعل.',
  order_empty: 'أضف صنفًا واحدًا على الأقل أولًا.',
  order_closed: 'هذا الطلب مغلق.',
  table_live: 'الطاولة عليها جلسة لعب مفتوحة — أضف الأصناف للجلسة.',
  approval_required: 'هذا الإجراء يتجاوز حد الموافقة ويحتاج كلمة مرور المالك.',
  approval_invalid: 'كلمة مرور المالك غير صحيحة. لم تُنفَّذ العملية.',
  approval_locked: 'محاولات موافقة خاطئة كثيرة. انتظر ١٥ دقيقة ثم أعد المحاولة.',
  device_live: 'هذا الجهاز في جلسة جارية بالفعل.',
  same_table: 'الجلسة على هذه الطاولة بالفعل.',
  payments: 'مجموع الدفعات يجب أن يساوي إجمالي الطلب.',
  backup_owner: 'النسخة الاحتياطية لا تحتوي حساب المالك الحالي.',
  confirm: 'اكتب RESTORE لتأكيد الاستعادة.',
  title: 'أدخل عنوان المصروف.',
  reason: 'اكتب سبب تسوية المخزون.',
  cost: 'أدخل تكلفة وحدة صحيحة.',
  low_stock: 'أدخل حدًا أدنى صحيحًا للتنبيه.',
  units_per_package: 'عدد الوحدات داخل العبوة يجب أن يكون رقمًا صحيحًا من ١ فأكثر.',
  packages: 'عدد العبوات يجب أن يكون رقمًا صحيحًا من ١ فأكثر.',
  out_of_stock: 'الكمية المطلوبة أكبر من المخزون المتوفر لهذا الصنف.',
  insufficient_stock: 'لا يوجد مخزون كافٍ للخصم المطلوب.',
  purchase: 'تعذّر حفظ طلب الشراء. حاول مجددًا.',
  cafe_item: 'اختر صنفًا من الكافيه (طعام أو مشروب) وليس جهازًا أو خدمة.',
  purchase_void: 'طلب الشراء ملغى بالفعل.',
  purchase_edit: 'لا يمكن تعديل هذا الشراء — المخزون غير متتبَّع.',
  reset_confirm: 'اكتب RESET بحروف كبيرة لتأكيد إعادة التعيين.',
  reset_groups: 'اختر نوع بيانات واحدًا على الأقل لإعادة تعيينه.',
  reset_failed: 'تعذّرت إعادة تعيين البيانات. لم يتغيّر شيء.',
  purchase_used: 'بعض وحدات هذا الشراء بيعت أو عُدّلت — استخدم تسوية المخزون بدلًا من الإلغاء.',
  expense: 'هذا المصروف غير موجود.',
  kind: 'نوع التقرير غير معروف.',
}

const AR_ERRORS: Record<string, string> = {
  'failed to fetch': 'تعذّر الوصول إلى الخادم. تحقّق من الاتصال ثم أعد المحاولة.',
  networkerror: 'تعذّر الوصول إلى الخادم. تحقّق من الاتصال ثم أعد المحاولة.',
  'load failed': 'تعذّر الوصول إلى الخادم. تحقّق من الاتصال ثم أعد المحاولة.',
  'already used': 'هذا البريد أو اسم المستخدم مستخدم بالفعل.',
  'owner account': 'حساب المالك لا يُعدّل من هنا.',
  'out of service': 'الجهاز خارج الخدمة.',
}

// A money action above the owner's threshold answers 403 approval_required.
// Ask the owner for their password once and retry the same request; the server
// has already refused before writing anything, so the retry is safe. A wrong
// password answers approval_invalid and is never retried automatically.
export async function withOwnerApproval<T>(
  askOwner: () => Promise<string | null>,
  run: (approvalSecret?: string) => Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'approval_required') throw error
    const secret = await askOwner()
    if (!secret) throw error
    return run(secret)
  }
}

const hasArabic = (text: string) => /[\u0600-\u06FF]/.test(text)

// Every message the desk sees is Arabic: a known code wins, an Arabic server
// message is shown as it is, and anything else is a plain Arabic retry line.
export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (AR_CODES[error.code]) return AR_CODES[error.code]
    if (hasArabic(error.message)) return error.message
    return 'تعذّر إكمال الطلب. حاول مجددًا.'
  }
  const message = error instanceof Error ? error.message : ''
  const known = Object.keys(AR_ERRORS).find((key) => message.toLowerCase().includes(key))
  if (known) return AR_ERRORS[known]
  return hasArabic(message) ? message : 'حدث خطأ غير متوقع. حاول مجددًا.'
}

export const ROLE_AR: Record<Role, string> = {
  superadmin: 'المالك',
  admin: 'مشرف',
  employee: 'موظف',
}

export const STAFF_STATUS_AR: Record<string, string> = {
  active: 'نشط',
  suspended: 'موقوف',
  archived: 'مؤرشف',
}

export const ZONE_AR: Record<string, string> = {
  main: 'الصالة الرئيسية',
  vip: 'VIP',
  outdoor: 'خارجي',
  counter: 'الكاشير',
}

export const METHOD_AR: Record<string, string> = {
  cash: 'نقدًا',
  ewallet: 'محفظة إلكترونية',
  card: 'بطاقة',
  transfer: 'حوالة',
  other: 'أخرى',
}

export const STATUS_AR: Record<string, string> = {
  available: 'في الخدمة',
  maintenance: 'صيانة',
  retired: 'خارج الخدمة',
}

/** Minor units to a human string with the settings' decimals. */
export function money(minor: number, symbol: string, decimals: number): string {
  return `${(minor / 10 ** decimals).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} ${symbol}`
}

/**
 * Joins the pieces of a right-to-left line with « · », isolating each piece so
 * an English name or a stray number cannot pull its neighbours into a single
 * left-to-right run and reverse the visible order.
 */
export function rtlJoin(parts: (string | number)[], separator = ' · '): string {
  return parts.map((part) => `\u2068${part}\u2069`).join(separator)
}

/** Human input (major units) to integer minor units. */
export function toMinor(value: string, decimals: number): number {
  const parsed = Number(value.replace(/,/g, '').trim())
  if (!Number.isFinite(parsed) || parsed < 0) return -1
  return Math.round(parsed * 10 ** decimals)
}

export function toMajor(minor: number, decimals: number): string {
  return (minor / 10 ** decimals).toFixed(decimals)
}

// Times belong to the café, not to the device: every screen and every printed
// receipt formats with the time zone from Settings, set once the portal loads.
let businessTimeZone = 'Asia/Damascus'

export function setBusinessTimeZone(zone: string | null | undefined) {
  if (zone) businessTimeZone = zone
}

/** The café's date for an instant, as the booking form writes it: YYYY-MM-DD. */
export function businessDay(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: businessTimeZone,
  }).formatToParts(at)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** How far the café clock is ahead of UTC at one instant, in milliseconds. */
function zoneOffsetMs(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: businessTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  )
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

/**
 * The real instant a café date and time mean, whatever zone the phone is in.
 * The offset is read once to guess, then again at the guessed instant, so a
 * change of offset between the two (daylight saving) still lands on the wall
 * time the desk typed.
 */
export function businessInstant(day: string, time: string): Date {
  const clock = time.length === 5 ? `${time}:00` : time
  const wall = Date.parse(`${day}T${clock}Z`)
  if (Number.isNaN(wall)) return new Date(Number.NaN)
  const first = new Date(wall - zoneOffsetMs(new Date(wall)))
  return new Date(wall - zoneOffsetMs(first))
}

const at = (value: string | Date) => (value instanceof Date ? value : new Date(value))

export function formatTime(value: string | Date, locale = 'ar-SY'): string {
  return at(value).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: businessTimeZone,
  })
}

export function formatDateTime(value: string | Date, locale = 'ar-SY'): string {
  return at(value).toLocaleString(locale, { timeZone: businessTimeZone })
}

export function formatStamp(value: string | Date, locale = 'en-GB'): string {
  return at(value).toLocaleString(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: businessTimeZone,
  })
}

/** Date and 12-hour clock time in the café's zone: «25/12/2026 · 3:00 م». */
export function formatStamp12(value: string | Date): string {
  const date = at(value)
  if (Number.isNaN(date.getTime())) return '—'
  const day = date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: businessTimeZone,
  })
  const time = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: businessTimeZone,
  }).format(date)
  return `${day} · ${time}`
}

export function formatDay(
  value: string | Date,
  locale = 'ar-SY',
  options: Intl.DateTimeFormatOptions = {},
): string {
  return at(value).toLocaleDateString(locale, { timeZone: businessTimeZone, ...options })
}
