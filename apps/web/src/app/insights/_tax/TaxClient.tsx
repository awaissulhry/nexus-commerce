'use client'

/** Insights › Tax: what is missing first, then the numbers, then one place for the accountant. */
import { useMemo, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Copy, Download, FileSpreadsheet, FileText, Send, TriangleAlert } from 'lucide-react'
import { Banner, EmptyState, SummaryTable, useToast } from '@/design-system/components'
import { Button, Pill, type PillProps } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import type { TaxAnswer, TaxFix, TaxRow } from '../_lib/answers'
import { saveFile, tabPath } from '../_lib/api'
import { askedFor } from '../_lib/choice'
import { amazonAgainWords, invoiceBuyerWords } from '../_lib/model'
import { useAnswer } from '../_lib/useAnswer'
import { count, dayWords, euros, monthWords, ownMoney, plural, px, rangeWords, ratePct, roomFor } from '../_lib/words'
import { About } from '../_parts/About'
import { InsightsPage } from '../_parts/InsightsPage'
import { Box, Unknown } from '../_parts/parts'
import { useAddress, useInsights } from '../_shell/InsightsShell'
import { OrdersWindow } from './OrdersWindow'
import { PaidBeforeWindow } from './PaidBeforeWindow'
import { PapersWindow } from './PapersWindow'
import { RateWindow, type RateFor } from './RateWindow'
import { RuleWindow } from './RuleWindow'
import { SendWindow } from './SendWindow'
import { TakingsWindow } from './TakingsWindow'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { orderAddress } from '../../orders/_window/orderTabs'

const num = (v: ReactNode, key?: string) => <span key={key} className={f.num}>{v}</span>
const minus = (cents: number) => (cents ? `−${euros(cents)}` : '—')
const HOME = 'Italian VAT return'
/** The room of a column of papers' sums. */
const money = (papers: readonly { net: number; currency: string }[], least: number) => roomFor(papers.map((p) => ownMoney(p.net, p.currency)), least)

// ── the table ───────────────────────────────────────────────────────────────────────────────────────────────────

type Group = TaxRow['group']
const GROUPS: { id: Group; name: string }[] = [{ id: 'HOME', name: '' }, { id: 'EU', name: 'EU buyers (OSS)' }, { id: 'COMPANY', name: 'EU companies' }, { id: 'UK', name: 'United Kingdom' }, { id: 'OUTSIDE', name: 'Outside EU VAT' }, { id: 'NO_COUNTRY', name: 'No country' }]

function whereItGoes(group: Group, rows: readonly TaxRow[], a: TaxAnswer): string {
  if (group === 'HOME') return rows.some((r) => r.country === 'IT') ? HOME : 'VAT return at home'
  if (group === 'EU') return a.period.dueDay ? `one OSS return, by ${dayWords(a.period.dueDay)}` : 'the quarterly OSS return'
  if (group === 'COMPANY') return 'no VAT: the buyer pays it'
  if (group === 'UK') return rows.every((r) => r.paidBy === 'CHANNEL') ? 'Amazon pays it' : 'part of it Amazon pays'
  return group === 'OUTSIDE' ? 'no VAT' : 'find the country first'
}

function VatTable({ a, narrow, onRate }: { a: TaxAnswer; narrow: boolean; onRate: (r: RateFor) => void }) {
  const vatWords = (r: TaxRow) => (r.vat === null ? <Unknown why="No VAT rate for this country" /> : r.vatOwn ? ownMoney(r.vatOwn.cents, r.vatOwn.currency) : r.paidBy === 'COMPANY' || r.paidBy === 'NOBODY' || (r.vat === 0 && r.ratePercent === 0) ? '—' : euros(r.vat))
  /** The rate that a person set here and that this row takes: it can be changed, and taken away. */
  const setRate = (r: TaxRow) => { const mine = setOf(a, r.country, r.area); return mine?.percent === r.ratePercent && mine && <Button variant="link" size="sm" inline aria-label={`Change the VAT rate of ${r.name}, ${ratePct(r.ratePercent!)}`} title="You set this rate. Press to change it" onClick={() => onRate({ country: r.country!, area: r.area, name: r.name, orders: r.orders, usual: a.rates.find((x) => x.country === r.country && x.area === r.area)?.usualPercent ?? null, set: mine })}>{num(ratePct(r.ratePercent!))}</Button> }
  const rate = (r: TaxRow) => (r.ratePercent !== null ? setRate(r) || num(ratePct(r.ratePercent)) : r.country ? <Button size="xs" touch={narrow} aria-label={`Set the VAT rate of ${r.name}`} onClick={() => onRate({ country: r.country!, area: r.area, name: r.name, orders: r.orders, usual: a.fix.find((x) => x.kind === 'NO_RATE' && x.country === r.country && (x.area ?? null) === r.area)?.usualPercent ?? null })}>Set rate</Button> : '—')
  /** On a phone the VAT stands under the sales: two sums beside each other left no room for the name of a country. */
  const both = (sales: ReactNode, vat: ReactNode) => <span key="m">{sales}<br /><span className={f.small}>VAT {vat}</span></span>
  const line = (r: TaxRow, name: ReactNode, goes: ReactNode) => (narrow
    ? [<span key="n">{name}{r.ratePercent !== null && <span className={f.small}> {setRate(r) || ratePct(r.ratePercent)}</span>}</span>, both(num(euros(r.sales)), r.vat === null && r.country ? rate(r) : num(vatWords(r)))]
    : [name, rate(r), num(count(r.orders)), num(euros(r.sales)), num(minus(r.refunds)), num(vatWords(r)), goes])
  const rows = GROUPS.flatMap((g) => {
    const own = a.rows.filter((r) => r.group === g.id)
    if (!own.length) return []
    const goes = <span className={f.small}>{whereItGoes(g.id, own, a)}</span>
    if (own.length === 1 && g.id !== 'EU') return [{ id: g.id, tone: 'muted' as const, cells: line(own[0], <b>{g.name || own[0].name}{g.id === 'OUTSIDE' ? `: ${own[0].name}` : ''}</b>, goes) }]
    const add = (of: (r: TaxRow) => number) => own.reduce((n, r) => n + of(r), 0)
    const open = own.some((r) => r.vat === null)
    const vat = g.id === 'OUTSIDE' || g.id === 'COMPANY' ? '—' : `${euros(add((r) => r.vat ?? 0))}${open ? '*' : ''}`
    const head = <b>{g.name || own[0].name}</b>
    return [
      { id: g.id, tone: 'muted' as const, cells: narrow ? [head, both(num(<b>{euros(add((r) => r.sales))}</b>), num(<b>{vat}</b>))] : [head, '', num(<b>{count(add((r) => r.orders))}</b>), num(<b>{euros(add((r) => r.sales))}</b>), num(<b>{minus(add((r) => r.refunds))}</b>), num(<b>{vat}</b>), goes] },
      ...own.map((r) => ({ id: `${g.id}${r.country}${r.area}${r.ratePercent}`, cells: line(r, <span className={s.in}>{r.name}</span>, '') })),
    ]
  })
  const t = a.totals
  const star = a.rows.some((r) => r.vat === null) ? '*' : ''
  // The sums say how wide their columns are. The country and "Where it goes" are words: they share what is left and break between words.
  const lines = [...a.rows, { orders: t.orders, sales: t.sales, refunds: t.refunds, vat: t.vatToPay, vatOwn: null }]
  const orders = roomFor(lines.map((r) => count(r.orders)), 54, 14), sales = roomFor(lines.map((r) => euros(r.sales)), 80, 14), refunds = roomFor(lines.map((r) => minus(r.refunds)), 72, 14)
  const vat = roomFor(lines.map((r) => (r.vatOwn ? ownMoney(r.vatOwn.cents, r.vatOwn.currency) : `${euros(r.vat ?? 0)}*`)), 80, 16)
  // Room for "one OSS return, by 31 Oct" in one line; very big sums take it back.
  const goes = Math.max(104, 178 - Math.max(0, orders + sales + refunds + vat - 334))
  return (
    <SummaryTable label="VAT by country and rate" columns={narrow ? ['Country', 'Sales and VAT'] : ['Country', 'Rate', 'Orders', 'Sales', 'Refunds', 'VAT', 'Where it goes']} widths={narrow ? [undefined, px(Math.max(116, sales, vat + 24))] : [undefined, '78px', px(orders), px(sales), px(refunds), px(vat), px(goes)]} align={narrow ? ['left', 'right'] : ['left', 'right', 'right', 'right', 'right', 'right', 'left']}
      rows={[...rows, { id: 'all', tone: 'total' as const, cells: narrow ? [<b key="a">All</b>, both(num(<b>{euros(t.sales)}</b>), num(<b>{euros(t.vatToPay)}{star}</b>))] : [<b key="a">All</b>, '', num(<b>{count(t.orders)}</b>), num(<b>{euros(t.sales)}</b>), num(<b>{minus(t.refunds)}</b>), num(<b>{euros(t.vatToPay)}{star}</b>), <span key="w" className={f.small}>{a.part ? `only ${a.part}` : 'you pay this'}</span>] }]} />
  )
}

// ── fix first ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The rate that a person set for a place and that counts in these days. */
const setOf = (a: TaxAnswer, country: string | null, area: string | null) => { const r = a.rates.find((x) => x.country === country && x.area === area && x.fromDay !== null && x.percent !== null); return r && { percent: r.percent!, fromDay: r.fromDay! } }

const BAD: TaxFix['kind'][] = ['WRONG_PAPERS', 'NO_RATE', 'NO_COUNTRY', 'NO_PRICE', 'NO_FX']

function FixRow({ fix, touch, onRate, onSee }: { fix: TaxFix; touch: boolean; onRate: () => void; onSee: () => void }) {
  const bad = BAD.includes(fix.kind)
  const sets = fix.kind === 'NO_RATE' || fix.kind === 'TWO_RATES'
  const word = sets ? 'Set rate' : fix.kind === 'WRONG_PAPERS' ? 'See the list' : 'See them'
  return (
    <li>
      {bad ? <CircleAlert size={16} className={s.bad} role="img" aria-label="To repair" /> : <TriangleAlert size={16} className={s.warn} role="img" aria-label="To know" />}
      <span className={s.fixWords}><b>{fix.title}</b><span className={f.small}>{fix.detail}</span></span>
      {(sets || fix.kind === 'WRONG_PAPERS' || fix.list.length > 0) && <Button size="sm" touch={touch} aria-label={`${word}: ${fix.title}`} onClick={sets ? onRate : onSee}>{word}</Button>}
    </li>
  )
}

const STATE_TONE: Record<string, NonNullable<PillProps['tone']>> = { Sent: 'info', Accepted: 'success', Refused: 'danger', Waiting: 'warning', 'Not sent': 'warning', 'Not needed': 'neutral' }
const LAST = 5

export function TaxClient() {
  const { choice, set, ready, narrow, tick, refresh } = useInsights()
  const { has } = useAuth()
  const { toast } = useToast()
  const query = useMemo(() => askedFor(choice, true), [choice])
  const read = useAnswer<TaxAnswer>(ready ? tabPath('/tax', query) : null, tick)
  const [rate, setRate] = useState<RateFor | null>(null)
  const [seen, setSeen] = useState<TaxFix | null>(null)
  const [sending, setSending] = useState(false)
  const [takings, setTakings] = useState(false)
  const [rule, setRule] = useState(false)
  const [goodsOnly, setGoodsOnly] = useState(false)
  const [paidBefore, setPaidBefore] = useState(false)
  const [zipping, setZipping] = useState(false)
  useAddress({})
  const mayExport = has('reports.export')
  const heldExport = mayExport ? null : 'You do not have the right to export. Ask an owner.'

  const zip = async () => {
    setZipping(true)
    const problem = await saveFile(tabPath('/tax/export/zip', query), 'tax.zip')
    setZipping(false)
    if (problem) toast(`The ZIP was not made. ${problem}`, 'danger', { duration: 8_000 })
  }
  const one = async (file: string) => { const problem = await saveFile(tabPath(`/tax/export/${file}`, query), `insights-tax-${file}.csv`); if (problem) toast(problem, 'danger') }
  const copyOss = async (a: TaxAnswer) => {
    const rows = a.rows.filter((r) => r.group === 'EU' && r.vat !== null), out = a.rows.filter((r) => r.group === 'EU' && r.vat === null).map((r) => r.name)
    const text = [['Country', 'VAT %', 'Without VAT', 'VAT'], ...rows.map((r) => [r.name, String(r.ratePercent), ((r.sales - r.refunds) / 100).toFixed(2), (r.vat! / 100).toFixed(2)])].map((c) => c.join('\t')).join('\n')
    try { await navigator.clipboard.writeText(text); toast(`OSS table copied${a.part ? `, only ${a.part}` : ''}: ${plural(rows.length, 'country', 'countries')}.${out.length ? ` Not in it: ${out.join(', ')}, no rate yet.` : ''}`, out.length ? 'warning' : 'success') } catch { toast('Your browser did not let Nexus copy. Use Export.', 'warning') }
  }

  return (
    <InsightsPage read={read} name="Tax" tax file={{ path: tabPath('/tax/export/vat', query), name: 'insights-tax-vat.csv' }}>
      {(a) => {
        const { over } = a.period
        const words = rangeWords(a.period.firstDay, a.period.lastDay, { long: true, year: true })
        const missing = [...new Set(a.rows.filter((r) => r.vat === null && r.country).map((r) => r.name))]
        const nowhere = a.rows.filter((r) => !r.country).reduce((n, r) => n + r.orders, 0)
        const uk = a.rows.some((r) => r.paidBy === 'CHANNEL')
        const open = a.fix.filter((x) => BAD.includes(x.kind)).length, know = a.fix.length - open
        const hasOss = a.rows.some((r) => r.group === 'EU')
        const oneYear = new Set(a.months.map((m) => m.month.slice(0, 4))).size === 1
        const table = (
          <Box className={`${s.vat} ${f.tight}`} title="VAT by country and rate" sub={narrow ? undefined : `${words}, in euro`} action={<>{!narrow && <About about={a.about} period={a.period} />}{hasOss && <Button size="sm" touch={narrow} onClick={() => void copyOss(a)}><Copy size={13} aria-hidden /> Copy OSS table</Button>}</>}>
            {a.rows.length ? <VatTable a={a} narrow={narrow} onRate={setRate} /> : <EmptyState title="No sale in these days" description="Take another period, channel or market." />}
            {(missing.length > 0 || nowhere > 0 || uk) && <p className={s.note}>{missing.length > 0 && <>* Without {missing.join(', ')}: no rate yet. </>}{nowhere > 0 && <>* Without {plural(nowhere, 'order')} that {nowhere === 1 ? 'has' : 'have'} no country: nobody knows the VAT. </>}{uk && <>Without the UK sales on Amazon: Amazon pays their VAT.</>}</p>}
            {narrow && <About about={a.about} period={a.period} />}
          </Box>
        )
        const side = (
          <div className={s.left}>
            <Box title="Fix first" sub={open ? `${open} open` : know ? `nothing to fix, ${plural(know, 'thing')} to know` : 'all is ready'} pad={false}>
              <ul className={s.fixes}>
                {a.fix.map((x) => <FixRow key={`${x.kind}${x.country}${x.area}${x.title}`} fix={x} touch={narrow} onSee={() => setSeen(x)} onRate={() => setRate({ country: x.country!, area: x.area, name: x.title.split(':')[0], orders: x.orders, usual: x.usualPercent, rates: x.rates, set: setOf(a, x.country, x.area) })} />)}
                {a.fix.length === 0 && <li><CircleCheck size={16} className={s.good} aria-hidden /> Nothing to fix.</li>}
              </ul>
            </Box>
            <Box title="New invoices and takings" sub="what they count" pad={false}>
              <ul className={s.fixes}>
                <li>
                  <span className={s.fixWords}>
                    <b>{a.newPapers.on ? 'What the buyer paid, with shipping and discounts' : 'The goods only, without shipping and discounts'}</b>
                    <span className={f.small}>
                      {a.newPapers.on ? `Takings from ${rangeWords(a.newPapers.takingsFrom!, a.newPapers.takingsFrom!, { long: true, year: true })} on.` : 'So it stays until you turn the new rule on.'}
                      {a.newPapers.goodsOnly > 0 && <> <Button variant="link" size="sm" inline onClick={() => setGoodsOnly(true)}>{plural(a.newPapers.goodsOnly, 'paper')}</Button> {a.newPapers.goodsOnly === 1 ? 'stands' : 'stand'} without them.</>}
                    </span>
                  </span>
                  <Button size="sm" touch={narrow} aria-label="Change what new invoices and takings count" onClick={() => setRule(true)}>Change…</Button>
                </li>
              </ul>
            </Box>
            <Box className={s.send} title="For the accountant" sub={`${rangeWords(a.period.firstDay, a.period.lastDay, { long: true })}${a.part ? `, only ${a.part}` : ''}`}>
              <ul className={s.files}>
                {a.papers.map((p) => (
                  <li key={p.name}>
                    {p.file === 'invoices' || p.file === 'credit-notes' ? <FileText size={15} aria-hidden className={f.quiet} /> : <FileSpreadsheet size={15} aria-hidden className={f.quiet} />}
                    {p.file === 'takings' || p.file === 'paid-before' ? <Button variant="link" size="sm" className={s.fileName} aria-label={`Open ${p.name}`} onClick={() => (p.file === 'takings' ? setTakings(true) : setPaidBefore(true))}>{p.name}</Button> : p.file ? <Button variant="link" size="sm" className={s.fileName} heldReason={heldExport} aria-label={`Download ${p.name}`} onClick={() => void one(p.file!)}>{p.name}</Button> : <span className={s.fileName}>{p.name}</span>}
                    <span className={f.small}>{p.what}</span><span className={s.state} data-ok={p.ready || undefined}>{p.state}</span>
                  </li>
                ))}
              </ul>
              <div className={s.sendRow}>
                <Button variant="primary" touch={narrow} heldReason={heldExport} onClick={() => setSending(true)}><Send size={14} aria-hidden /> Send to accountant</Button>
                <Button touch={narrow} heldReason={heldExport ?? (zipping ? 'Making the ZIP…' : null)} onClick={() => void zip()}><Download size={14} aria-hidden /> <SteadyWords now={zipping ? 'Making it…' : 'Download ZIP'} all={['Download ZIP', 'Making it…']} /></Button>
              </div>
              <p className={s.note}>The accountant must check it. Nexus sends nothing to the tax office.</p>
            </Box>
          </div>
        )
        return (
          <>
            {a.amazonAgain && <Banner tone="warning" title="Nexus reads older days of Amazon again">{amazonAgainWords(a.amazonAgain, 'tax')}</Banner>}
            {a.part && <Banner tone="warning" title={`Only ${a.part}: not the whole business`} action={<Button size="sm" touch={narrow} onClick={() => set({ channel: '', market: '' })}>Show everything</Button>}>The tax office and your accountant need everything. Each file and the ZIP have this choice in their name.</Banner>}
            {!over && (
              <div className={s.gridOne}>
                {table}
                <div className={s.left}>
                  <Box className={s.next} title="This period is not over" sub="the numbers still change">
                    <p>The tax office wants whole quarters. The last quarter is over. Only a late order, a cancelled one or a new VAT rate can still change it.</p>
                    <Button variant="primary" touch={narrow} onClick={() => set({ period: 'last_quarter', first: null, last: null })}>Show last quarter</Button>
                  </Box>
                  {side}
                </div>
              </div>
            )}
            {over && (
              <div className={s.grid}>
                {side}
                {table}
                <Box className={s.invoices} title="Invoices" sub={a.invoices.length > LAST ? `last ${LAST} of ${a.invoices.length}` : a.invoices.length ? count(a.invoices.length) : undefined}>
                  {/* The number and the state stand under the buyer: in columns of their own they left the buyer 60 px, one word in each line. */}
                  {a.invoices.length ? <SummaryTable label="Invoices" columns={narrow ? ['Buyer', 'Without VAT'] : ['Buyer', 'Without VAT', 'VAT']} align={narrow ? ['left', 'right'] : ['left', 'right', 'right']} widths={[undefined, px(money(a.invoices.slice(0, LAST), 92)), ...(narrow ? [] : [px(roomFor(a.invoices.slice(0, LAST).map((i) => (i.vat ? ownMoney(i.vat, i.currency) : '0 %')), 66))])]}
                    rows={a.invoices.slice(0, LAST).map((i) => ({ id: i.id, cells: [
                      <span key="w"><span className={s.cut}>{[i.name, i.country].filter(Boolean).join(', ') || 'Not known'}</span><span className={f.small}>{invoiceBuyerWords(i)}</span><br /><Link href={orderAddress(i.orderId, 'money')}>{num(i.number)}</Link> <Pill size="sm" tone={STATE_TONE[i.state] ?? 'neutral'}>{i.state}</Pill></span>,
                      num(ownMoney(i.net, i.currency)), ...(narrow ? [] : [num(i.vat ? ownMoney(i.vat, i.currency) : '0 %')]),
                    ] }))} />
                    : <p className={f.quiet}>No invoice has a number in these days.</p>}
                </Box>
                <Box className={s.credits} title="Credit notes" sub={a.creditNotes.length > LAST ? `last ${LAST} of ${a.creditNotes.length}` : a.creditNotes.length ? count(a.creditNotes.length) : undefined}>
                  {a.creditNotes.length ? <SummaryTable label="Credit notes" columns={narrow ? ['Number', 'Without VAT'] : ['Number', 'Order', 'Why', 'Without VAT']} align={narrow ? ['left', 'right'] : ['left', 'left', 'left', 'right']}
                    widths={narrow ? [undefined, px(money(a.creditNotes.slice(0, LAST), 92) + 8)] : [px(roomFor(a.creditNotes.slice(0, LAST).map((n) => n.number), 84)), undefined, undefined, px(money(a.creditNotes.slice(0, LAST), 92) + 8)]}
                    rows={a.creditNotes.slice(0, LAST).map((n) => {
                      const order = n.orderId ? <Link key="o" href={orderAddress(n.orderId, 'money')} className={s.cut} title={n.orderNo ?? undefined}>{n.orderNo ?? 'Open'}</Link> : '—', why = n.why ? n.why.charAt(0) + n.why.slice(1).toLowerCase().replace(/_/g, ' ') : 'Not known', sum = num(`−${ownMoney(n.net, n.currency)}`)
                      return { id: n.id, cells: narrow ? [<span key="n">{num(n.number)}{order}<span className={f.small}>{why}</span></span>, sum] : [num(n.number, 'n'), order, why, sum] }
                    })} />
                    : <p className={f.quiet}>No credit note in these days.</p>}
                </Box>
                <Box className={`${s.months} ${f.tight}`} title="By month" sub="without VAT">
                  <SummaryTable label="By month" columns={narrow ? ['Month', 'Sales and refunds'] : ['Month', 'Orders', 'Sales', 'Refunds']} align={narrow ? ['left', 'right'] : ['left', 'right', 'right', 'right']}
                    widths={narrow ? [undefined, px(Math.max(124, roomFor([euros(a.totals.sales)], 0, 14)))] : [undefined, px(roomFor([count(a.totals.orders)], 58, 14)), px(roomFor([euros(a.totals.sales)], 84, 14)), px(roomFor([minus(a.totals.refunds)], 76, 14))]}
                    rows={[...a.months.map((m) => ({ id: m.month, name: oneYear ? monthWords(m.month).split(' ')[0] : monthWords(m.month), orders: m.orders, sales: m.sales, refunds: m.refunds })), { id: 'all', name: 'All', orders: a.totals.orders, sales: a.totals.sales, refunds: a.totals.refunds }].map((m) => ({
                      id: m.id, ...(m.id === 'all' ? { tone: 'total' as const } : {}),
                      cells: narrow ? [<span key="m">{m.name}<br /><span className={f.small}>{plural(m.orders, 'order')}</span></span>, <span key="s">{num(euros(m.sales))}{m.refunds !== 0 && <><br /><span className={f.small}>{num(minus(m.refunds))}</span></>}</span>] : [m.name, num(count(m.orders)), num(euros(m.sales)), num(minus(m.refunds))],
                    }))} />
                </Box>
              </div>
            )}
            {rate && <RateWindow of={rate} firstDay={a.period.firstDay} onClose={() => setRate(null)} onChanged={refresh} />}
            {seen && (seen.kind === 'WRONG_PAPERS' ? <PapersWindow show="WRONG" title={seen.title} detail={seen.detail} heldExport={heldExport} onClose={() => setSeen(null)} /> : <OrdersWindow fix={seen} onClose={() => setSeen(null)} />)}
            {goodsOnly && <PapersWindow show="GOODS_ONLY" title={`${plural(a.newPapers.goodsOnly, 'paper')} without shipping and discounts`} detail="Invoices, credit notes and days of takings, of any day" heldExport={heldExport} onClose={() => setGoodsOnly(false)} />}
            {rule && <RuleWindow onClose={() => setRule(false)} onChanged={refresh} />}
            {paidBefore && <PaidBeforeWindow rows={a.paidBefore} words={words} query={query} heldExport={heldExport} onClose={() => setPaidBefore(false)} />}
            {takings && <TakingsWindow query={query} words={words} heldExport={heldExport} onClose={() => setTakings(false)} />}
            {sending && <SendWindow a={a} query={query} words={words} onClose={() => setSending(false)} onZip={() => { setSending(false); void zip() }} />}
          </>
        )
      }}
    </InsightsPage>
  )
}
