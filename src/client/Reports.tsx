import { useCallback, useEffect, useState } from 'react'
import type { SalesReport } from '../shared/types'
import { api, businessDay, errorText, formatDateTime, METHOD_AR, money } from './lib'

const PRESETS: { key: string; label: string }[] = [
  { key: 'today', label: 'اليوم' },
  { key: 'week', label: 'آخر ٧ أيام' },
  { key: 'month', label: 'هذا الشهر' },
  { key: 'custom', label: 'فترة مخصصة' },
]

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('ar-SY', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })

const stamp = (iso: string) => formatDateTime(iso)

const hours = (minutes: number) => `${Math.round((minutes / 60) * 10) / 10}`

export function ReportsView() {
  const [preset, setPreset] = useState('week')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [report, setReport] = useState<SalesReport | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (nextPreset: string, nextFrom = '', nextTo = '') => {
    setBusy(true)
    setError('')
    try {
      const params = new URLSearchParams({ preset: nextPreset })
      if (nextPreset === 'custom') {
        if (!nextFrom || !nextTo) throw new Error('اختر تاريخ ووقت البداية والنهاية.')
        params.set('from', nextFrom)
        params.set('to', nextTo)
      }
      const result = await api<SalesReport>(`/api/reports/sales?${params.toString()}`)
      setReport(result)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void load('week')
  }, [load])

  function choose(key: string) {
    setPreset(key)
    if (key === 'custom') {
      if (!from) setFrom(`${report?.range.from ?? businessDay()}T00:00`)
      if (!to) setTo(`${report?.range.to ?? businessDay()}T23:59`)
    } else void load(key)
  }

  function exportCsv() {
    if (!report) return
    const decimals = report.currency.decimals
    const amount = (minor: number) => (minor / 10 ** decimals).toFixed(decimals)
    const rows: (string | number)[][] = [
      ['تقرير مبيعات', report.cafeName],
      ['الفترة', report.range.fromText, report.range.toText],
      ['أُنشئ', stamp(report.generatedAt), report.timezone],
      [],
      ['المؤشر', 'القيمة'],
      ['إجمالي الإيراد', amount(report.totals.revenueMinor)],
      ['إيراد الجلسات', amount(report.totals.sessionRevenueMinor)],
      ['إيراد الطلبات', amount(report.totals.orderRevenueMinor)],
      ['وقت اللعب', amount(report.totals.playMinor)],
      ['مبيعات الأصناف', amount(report.totals.itemsMinor)],
      ['الخصومات', amount(report.totals.discountsMinor)],
      ['الاستردادات', amount(report.totals.refundsMinor)],
      ['عدد الجلسات', report.totals.sessionsCount],
      ['عدد الطلبات', report.totals.ordersCount],
      ['عدد الفواتير', report.totals.receiptsCount],
      ['متوسط الجلسة', amount(report.totals.avgSessionMinor)],
      ['دقائق اللعب', report.totals.billedMinutes],
      ['كوبونات مستخدمة', report.coupons.count, amount(report.coupons.amountMinor)],
      ['أختام ولاء صادرة', report.loyalty.stampsIssued],
      ['مكافآت ولاء مكتسبة', report.loyalty.rewardsEarned],
      ['مكافآت ولاء مستخدمة', report.loyalty.rewardsRedeemed],
      ['خصم مكافآت الولاء', amount(report.loyalty.discountMinor)],
      ['بطاقات الولاء', report.loyalty.cards, report.loyalty.newCards],
      ['مكافآت قائمة', report.loyalty.rewardsOutstanding],
      ['حجوزات', report.bookings.total, report.bookings.completed, report.bookings.cancelled],
      [],
      ['طريقة الدفع', 'الصافي', 'عدد الدفعات'],
      ...report.tenders.map((tender) => [
        METHOD_AR[tender.method] || tender.method,
        amount(tender.amountMinor),
        tender.count,
      ]),
      [],
      ['التصنيف', 'الكمية', 'الإيراد'],
      ...report.categories.map((category) => [
        category.name,
        category.qty,
        amount(category.amountMinor),
      ]),
      [],
      ['الصنف', 'التصنيف', 'الكمية', 'الإيراد'],
      ...report.items.map((item) => [
        item.name,
        item.category ?? '',
        item.qty,
        amount(item.amountMinor),
      ]),
      [],
      ['اليوم', 'الإيراد', 'الفواتير'],
      ...report.daily.map((day) => [day.date, amount(day.revenueMinor), day.receipts]),
      [],
      ['الموظف', 'الفواتير', 'الإيراد'],
      ...report.staff.map((member) => [
        member.name,
        member.receipts,
        amount(member.amountMinor),
      ]),
      [],
      ['الكاشير', 'الدفعات', 'المحصّل', 'المسترد', 'الصافي', 'نقدًا'],
      ...report.cashiers.map((cashier) => [
        cashier.name,
        cashier.payments,
        amount(cashier.collectedMinor),
        amount(cashier.refundedMinor),
        amount(cashier.netMinor),
        amount(cashier.cashNetMinor),
      ]),
      [],
      ['الجهاز', 'النوع', 'الجلسات', 'الدقائق', 'الإيراد'],
      ...report.usage.devices.map((device) => [
        device.label,
        device.typeCode,
        device.sessions,
        device.minutes,
        amount(device.amountMinor),
      ]),
      [],
      ['الطاولة', 'الجلسات', 'الدقائق', 'إيراد الوقت'],
      ...report.usage.tables.map((table) => [
        table.name,
        table.sessions,
        table.minutes,
        amount(table.amountMinor),
      ]),
    ]
    const csv =
      '\uFEFF' +
      rows
        .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `respawn-report-${report.range.from}-${report.range.to}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const fmt = report
    ? (minor: number) => money(minor, report.currency.symbol, report.currency.decimals)
    : () => ''
  const maxDay = report ? Math.max(1, ...report.daily.map((day) => day.revenueMinor)) : 1

  return (
    <div className="stack-lg">
      <section className="card no-print">
        <div className="section-head">
          <div>
            <h3>التقارير</h3>
            <p className="muted tiny">
              أرقام حقيقية من الفواتير والدفعات والجلسات والطلبات والحجوزات لفترة العمل المختارة،
              بعملة الإعدادات. صدّرها CSV لفتحها في Excel أو اطبعها PDF.
            </p>
          </div>
          <div className="head-actions" style={{ marginTop: 0 }}>
            <button className="quiet" onClick={() => window.print()} disabled={!report || busy}>
              طباعة / PDF
            </button>
            <button className="primary" onClick={exportCsv} disabled={!report || busy}>
              تصدير CSV
            </button>
          </div>
        </div>

        <div className="chips">
          {PRESETS.map((option) => (
            <button
              key={option.key}
              className={preset === option.key ? 'chip-filter active' : 'chip-filter'}
              onClick={() => choose(option.key)}
              disabled={busy}
            >
              {option.label}
            </button>
          ))}
          {report && (
            <span className="muted tiny">
              <span dir="ltr">{report.range.fromText} → {report.range.toText}</span> · {report.range.days} يوم
            </span>
          )}
        </div>

        {preset === 'custom' && (
          <div className="inline-form" style={{ marginTop: 12, marginBottom: 0 }}>
            <input
              className="input"
              type="datetime-local"
              step={60}
              dir="ltr"
              aria-label="من تاريخ ووقت"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <input
              className="input"
              type="datetime-local"
              step={60}
              dir="ltr"
              aria-label="إلى تاريخ ووقت"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
            <button
              className="primary"
              disabled={busy}
              onClick={() => void load('custom', from, to)}
            >
              تطبيق
            </button>
          </div>
        )}

        {error && <p role="alert" className="error tiny" style={{ marginTop: 10 }}>{error}</p>}
      </section>

      {report && (
        <div className="screen-only stack-lg">
          <section className="report-kpis">
            <div className="kpi">
              <span>إجمالي الإيراد</span>
              <strong dir="ltr">{fmt(report.totals.revenueMinor)}</strong>
              <small>{report.totals.receiptsCount} فاتورة</small>
            </div>
            <div className="kpi">
              <span>إيراد الجلسات</span>
              <strong dir="ltr">{fmt(report.totals.sessionRevenueMinor)}</strong>
              <small>
                {report.totals.sessionsCount} جلسة · متوسط{' '}
                {fmt(report.totals.avgSessionMinor)}
              </small>
            </div>
            <div className="kpi">
              <span>إيراد الطلبات</span>
              <strong dir="ltr">{fmt(report.totals.orderRevenueMinor)}</strong>
              <small>{report.totals.ordersCount} طلب</small>
            </div>
            <div className="kpi">
              <span>وقت اللعب</span>
              <strong dir="ltr">{fmt(report.totals.playMinor)}</strong>
              <small>{hours(report.totals.billedMinutes)} ساعة محاسبة</small>
            </div>
            <div className="kpi">
              <span>مبيعات الأصناف</span>
              <strong dir="ltr">{fmt(report.totals.itemsMinor)}</strong>
              <small>{report.coupons.count} كوبون مستخدم</small>
            </div>
            <div className="kpi">
              <span>الخصومات</span>
              <strong dir="ltr">{fmt(report.totals.discountsMinor)}</strong>
              <small>منها كوبونات {fmt(report.coupons.amountMinor)}</small>
            </div>
            <div className="kpi">
              <span>الاستردادات</span>
              <strong dir="ltr">{fmt(report.totals.refundsMinor)}</strong>
              <small>دفعات سالبة في الفترة</small>
            </div>
            <div className="kpi">
              <span>الحجوزات</span>
              <strong dir="ltr">{report.bookings.total}</strong>
              <small>
                {report.bookings.completed} مكتمل · {report.bookings.cancelled} ملغى ·{' '}
                {report.bookings.noShow} لم يحضر
              </small>
            </div>
          </section>

          <div className="grid two">
            <section className="card">
              <div className="section-head">
                <h3>التحصيل حسب طريقة الدفع</h3>
                <span className="pill">{report.tenders.length}</span>
              </div>
              {report.tenders.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>الطريقة</th><th>الصافي</th><th>الدفعات</th></tr>
                    </thead>
                    <tbody>
                      {report.tenders.map((tender) => (
                        <tr key={tender.method}>
                          <td>{METHOD_AR[tender.method] || tender.method}</td>
                          <td dir="ltr">{fmt(tender.amountMinor)}</td>
                          <td dir="ltr">{tender.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted tiny">لا دفعات مسجّلة في هذه الفترة.</p>
              )}
            </section>

            <section className="card">
              <div className="section-head">
                <h3>ملخص الحجوزات</h3>
                <span className="pill">{report.bookings.total}</span>
              </div>
              <div className="pay-summary">
                <div><span>مكتملة</span><strong dir="ltr">{report.bookings.completed}</strong></div>
                <div><span>قائمة</span><strong dir="ltr">{report.bookings.live}</strong></div>
                <div><span>ملغاة</span><strong dir="ltr">{report.bookings.cancelled}</strong></div>
                <div><span>لم يحضر</span><strong dir="ltr">{report.bookings.noShow}</strong></div>
              </div>
              <p className="muted tiny">
                تُحسب الحجوزات حسب وقت بدايتها داخل الفترة. كوبونات مستخدمة:{' '}
                {report.coupons.count} بقيمة {fmt(report.coupons.amountMinor)}.
              </p>
            </section>
          </div>

          <section className="card">
            <div className="section-head">
              <div>
                <h3>برنامج الولاء</h3>
                <p className="muted tiny">
                  نقاط منحت للزيارات والحجوزات، ومكافآت كُسبت واستُخدمت داخل الفترة، وما خصمته
                  من الفواتير.
                </p>
              </div>
              <span className="pill">{report.loyalty.cards} بطاقة</span>
            </div>
            <div className="pay-summary">
              <div><span>بطاقات جديدة</span><strong dir="ltr">{report.loyalty.newCards}</strong></div>
              <div><span>زيارات محتسبة</span><strong dir="ltr">{report.loyalty.stampsIssued}</strong></div>
              <div><span>مكافآت مكتسبة</span><strong dir="ltr">{report.loyalty.rewardsEarned}</strong></div>
              <div><span>مكافآت مستخدمة</span><strong dir="ltr">{report.loyalty.rewardsRedeemed}</strong></div>
              <div><span>خصم المكافآت</span><strong dir="ltr">{fmt(report.loyalty.discountMinor)}</strong></div>
              <div><span>مكافآت قائمة</span><strong dir="ltr">{report.loyalty.rewardsOutstanding}</strong></div>
              <div><span>نقاط قائمة</span><strong dir="ltr">{report.loyalty.stampsCurrent}</strong></div>
            </div>
            {report.loyalty.topCards.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>العميل</th><th>البطاقة</th><th>النقاط</th><th>المكافآت</th><th>إجمالي النقاط</th></tr>
                  </thead>
                  <tbody>
                    {report.loyalty.topCards.map((card) => (
                      <tr key={card.cardCode}>
                        <td>{card.name}</td>
                        <td dir="ltr" className="cell-muted">{card.cardCode}</td>
                        <td dir="ltr">{card.stamps}</td>
                        <td dir="ltr">{card.rewards}</td>
                        <td dir="ltr">{card.lifetimeStamps}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid two">
            <section className="card">
              <div className="section-head">
                <h3>المبيعات حسب التصنيف</h3>
                <span className="pill">{report.categories.length}</span>
              </div>
              {report.categories.length ? (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>التصنيف</th><th>الكمية</th><th>الإيراد</th></tr></thead>
                    <tbody>
                      {report.categories.map((category) => (
                        <tr key={category.name}>
                          <td>{category.name}</td>
                          <td dir="ltr">{category.qty}</td>
                          <td dir="ltr">{fmt(category.amountMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted tiny">لا أصناف مباعة في هذه الفترة.</p>
              )}
            </section>

            <section className="card">
              <div className="section-head">
                <h3>أكثر الأصناف مبيعًا</h3>
                <span className="pill">{report.items.length}</span>
              </div>
              {report.items.length ? (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th></tr></thead>
                    <tbody>
                      {report.items.map((item) => (
                        <tr key={`${item.name}-${item.category ?? ''}`}>
                          <td>
                            {item.name}
                            {item.category && <small className="cell-muted"> · {item.category}</small>}
                          </td>
                          <td dir="ltr">{item.qty}</td>
                          <td dir="ltr">{fmt(item.amountMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted tiny">لا أصناف مباعة في هذه الفترة.</p>
              )}
            </section>
          </div>

          <section className="card">
            <div className="section-head">
              <h3>الإيراد اليومي</h3>
              <span className="pill" dir="ltr">{report.range.days} يوم</span>
            </div>
            <div className="day-bars">
              {report.daily.map((day) => (
                <div className="day-bar" key={day.date}>
                  <span className="day-bar-label">{dayLabel(day.date)}</span>
                  <span className="bar-track">
                    <span
                      className="bar-fill"
                      style={{ width: `${Math.round((day.revenueMinor / maxDay) * 100)}%` }}
                    />
                  </span>
                  <strong dir="ltr">{fmt(day.revenueMinor)}</strong>
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="section-head">
              <h3>الإيراد حسب الموظف</h3>
              <span className="pill">{report.staff.length}</span>
            </div>
            {report.staff.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الموظف</th><th>الفواتير</th><th>الإيراد</th></tr></thead>
                  <tbody>
                    {report.staff.map((member) => (
                      <tr key={member.name}>
                        <td>{member.name}</td>
                        <td dir="ltr">{member.receipts}</td>
                        <td dir="ltr">{fmt(member.amountMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny">لا فواتير مُصدرة في هذه الفترة.</p>
            )}
          </section>

          <section className="card">
            <div className="section-head">
              <div>
                <h3>الصندوق حسب الكاشير</h3>
                <p className="muted tiny">
                  المال الذي قبضه كل موظف باسمه أثناء تسجيل الدخول. هذا كشف منفصل لا يُضاف
                  إلى إجمالي الإيراد. استخدمه آخر اليوم لتعرف كم يجب أن يكون مع كل كاشير.
                </p>
              </div>
              <span className="pill">{report.cashiers.length}</span>
            </div>
            {report.cashiers.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>الموظف</th>
                      <th>الدفعات</th>
                      <th>المحصّل</th>
                      <th>المسترد</th>
                      <th>الصافي</th>
                      <th>نقدًا</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.cashiers.map((cashier) => (
                      <tr key={cashier.name}>
                        <td>{cashier.name}</td>
                        <td dir="ltr">{cashier.payments}</td>
                        <td dir="ltr">{fmt(cashier.collectedMinor)}</td>
                        <td dir="ltr">{fmt(cashier.refundedMinor)}</td>
                        <td dir="ltr">{fmt(cashier.netMinor)}</td>
                        <td dir="ltr">{fmt(cashier.cashNetMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny">لا دفعات في هذه الفترة.</p>
            )}
          </section>

          <div className="grid two">
            <section className="card">
              <div className="section-head">
                <h3>إشغال الأجهزة</h3>
                <span className="pill">{report.usage.devices.length}</span>
              </div>
              {report.usage.devices.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>الجهاز</th><th>الجلسات</th><th>الساعات</th><th>الإيراد</th></tr>
                    </thead>
                    <tbody>
                      {report.usage.devices.map((device) => (
                        <tr key={device.label}>
                          <td>
                            <strong dir="ltr">{device.label}</strong>
                            <small className="cell-muted"> · {device.typeCode}</small>
                          </td>
                          <td dir="ltr">{device.sessions}</td>
                          <td dir="ltr">{hours(device.minutes)}</td>
                          <td dir="ltr">{fmt(device.amountMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted tiny">لا جلسات على أجهزة في هذه الفترة.</p>
              )}
            </section>

            <section className="card">
              <div className="section-head">
                <h3>إشغال الطاولات</h3>
                <span className="pill">{report.usage.tables.length}</span>
              </div>
              {report.usage.tables.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>الطاولة</th><th>الجلسات</th><th>الدقائق</th><th>إيراد الوقت</th></tr>
                    </thead>
                    <tbody>
                      {report.usage.tables.map((table) => (
                        <tr key={table.name}>
                          <td>{table.name}</td>
                          <td dir="ltr">{table.sessions}</td>
                          <td dir="ltr">{table.minutes}</td>
                          <td dir="ltr">{fmt(table.amountMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted tiny">لا جلسات على طاولات في هذه الفترة.</p>
              )}
            </section>
          </div>
        </div>
      )}

      {!report && !error && <p className="muted">جارٍ تحميل التقرير…</p>}

      {report && (
        <article className="report-sheet print-only">
          <header className="receipt-head">
            <div className="receipt-brand">
              <img src="/brand-logo.jpeg" alt="" />
              <div>
                <strong>{report.cafeName}</strong>
                <small>PlayStation &amp; Cafe</small>
              </div>
            </div>
            <div className="receipt-meta">
              <strong>تقرير مبيعات</strong>
              <span dir="ltr">{report.range.fromText} → {report.range.toText}</span>
              <span>{stamp(report.generatedAt)}</span>
            </div>
          </header>

          <div className="receipt-rows">
            <div><span>الفترة</span><strong>{report.range.days} يوم</strong></div>
            <div><span>المنطقة الزمنية</span><strong dir="ltr">{report.timezone}</strong></div>
            <div><span>الفواتير</span><strong dir="ltr">{report.totals.receiptsCount}</strong></div>
            <div><span>الجلسات / الطلبات</span><strong dir="ltr">{report.totals.sessionsCount} / {report.totals.ordersCount}</strong></div>
          </div>

          <div className="receipt-totals">
            <div><span>إجمالي الإيراد</span><strong dir="ltr">{fmt(report.totals.revenueMinor)}</strong></div>
            <div><span>إيراد الجلسات</span><strong dir="ltr">{fmt(report.totals.sessionRevenueMinor)}</strong></div>
            <div><span>إيراد الطلبات</span><strong dir="ltr">{fmt(report.totals.orderRevenueMinor)}</strong></div>
            <div><span>وقت اللعب</span><strong dir="ltr">{fmt(report.totals.playMinor)}</strong></div>
            <div><span>مبيعات الأصناف</span><strong dir="ltr">{fmt(report.totals.itemsMinor)}</strong></div>
            <div><span>الخصومات</span><strong dir="ltr">{fmt(report.totals.discountsMinor)}</strong></div>
            <div><span>الاستردادات</span><strong dir="ltr">{fmt(report.totals.refundsMinor)}</strong></div>
            <div className="grand"><span>صافي الإيراد</span><strong dir="ltr">{fmt(report.totals.revenueMinor - report.totals.refundsMinor)}</strong></div>
          </div>

          {report.tenders.length > 0 && (
            <table className="receipt-table">
              <thead><tr><th>طريقة الدفع</th><th>الصافي</th><th>الدفعات</th></tr></thead>
              <tbody>
                {report.tenders.map((tender) => (
                  <tr key={tender.method}>
                    <td>{METHOD_AR[tender.method] || tender.method}</td>
                    <td dir="ltr">{fmt(tender.amountMinor)}</td>
                    <td dir="ltr">{tender.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.categories.length > 0 && (
            <table className="receipt-table">
              <thead><tr><th>التصنيف</th><th>الكمية</th><th>الإيراد</th></tr></thead>
              <tbody>
                {report.categories.map((category) => (
                  <tr key={category.name}>
                    <td>{category.name}</td>
                    <td dir="ltr">{category.qty}</td>
                    <td dir="ltr">{fmt(category.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.items.length > 0 && (
            <table className="receipt-table">
              <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th></tr></thead>
              <tbody>
                {report.items.map((item) => (
                  <tr key={`${item.name}-${item.category ?? ''}`}>
                    <td>{item.name}{item.category ? ` · ${item.category}` : ''}</td>
                    <td dir="ltr">{item.qty}</td>
                    <td dir="ltr">{fmt(item.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.staff.length > 0 && (
            <table className="receipt-table">
              <thead><tr><th>الموظف</th><th>الفواتير</th><th>الإيراد</th></tr></thead>
              <tbody>
                {report.staff.map((member) => (
                  <tr key={member.name}>
                    <td>{member.name}</td>
                    <td dir="ltr">{member.receipts}</td>
                    <td dir="ltr">{fmt(member.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.cashiers.length > 0 && (
            <table className="receipt-table">
              <thead>
                <tr>
                  <th>الكاشير</th>
                  <th>الدفعات</th>
                  <th>المحصّل</th>
                  <th>المسترد</th>
                  <th>الصافي</th>
                  <th>نقدًا</th>
                </tr>
              </thead>
              <tbody>
                {report.cashiers.map((cashier) => (
                  <tr key={cashier.name}>
                    <td>{cashier.name}</td>
                    <td dir="ltr">{cashier.payments}</td>
                    <td dir="ltr">{fmt(cashier.collectedMinor)}</td>
                    <td dir="ltr">{fmt(cashier.refundedMinor)}</td>
                    <td dir="ltr">{fmt(cashier.netMinor)}</td>
                    <td dir="ltr">{fmt(cashier.cashNetMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.usage.devices.length > 0 && (
            <table className="receipt-table">
              <thead><tr><th>الجهاز</th><th>الجلسات</th><th>الساعات</th><th>الإيراد</th></tr></thead>
              <tbody>
                {report.usage.devices.map((device) => (
                  <tr key={device.label}>
                    <td>{device.label} · {device.typeCode}</td>
                    <td dir="ltr">{device.sessions}</td>
                    <td dir="ltr">{hours(device.minutes)}</td>
                    <td dir="ltr">{fmt(device.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.usage.tables.length > 0 && (
            <table className="receipt-table">
              <thead><tr><th>الطاولة</th><th>الجلسات</th><th>الدقائق</th><th>إيراد الوقت</th></tr></thead>
              <tbody>
                {report.usage.tables.map((table) => (
                  <tr key={table.name}>
                    <td>{table.name}</td>
                    <td dir="ltr">{table.sessions}</td>
                    <td dir="ltr">{table.minutes}</td>
                    <td dir="ltr">{fmt(table.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <footer className="receipt-foot">
            <p>{report.cafeName} · تقرير مبيعات</p>
            <small>{report.currency.symbol} · {stamp(report.generatedAt)}</small>
          </footer>
        </article>
      )}
    </div>
  )
}
