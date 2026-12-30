import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages'
import { canOf, deposit, forRole, order, PAID, SCHEDULE, SCHEDULE_NONE, SCHEDULE_OPEN, SENT_LINK, SETTLEMENT_SHIPPED, TODAY } from '../../_demo/fixtures' // F-OM-fx5w: + forRole
import type { Order, Schedule, Settlement } from '../../api' // F-OM-fx5w: + Settlement
import { moneyHeadOf } from './head'
import { MONEY_SECTIONS, PAYMENTS_ALIASES, PLAN_COLUMNS_FROM } from './layout'
import { amountsOf, type MoneyWord } from './word'

/**
 * F-OM-101 (order MONEY tab, 10-design §1–§3; 18-lead-settles L6) — the shell: the layout file draws the answer line and five sections
 * that stack, in the kit (in place), by the room; the tab's ONE answer line in every case, and the money wall said once. Every name and
 * number is made up.
 */

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const part = (value: Schedule | null, problem: string | null = null) => ({ value, problem })
const keys = (words: readonly MoneyWord[]) => words.map((entry) => entry.key)
const head = (value: Order, over: { schedule?: Schedule | null; role?: Parameters<typeof canOf>[0]; today?: string; settlement?: typeof SETTLEMENT_SHIPPED | null } = {}) =>
  moneyHeadOf({ order: value, schedule: over.schedule === null ? null : part(over.schedule ?? SCHEDULE_OPEN), settlement: over.settlement ?? null, can: canOf(over.role ?? 'owner'), today: over.today ?? TODAY })

describe('F-OM-101: the shell — five sections that stack, in the kit, by the room', () => {
  it('the layout file draws the answer line, then Totals · Payments · Invoices & credit notes · Price check · Margin', () => {
    expect(MONEY_SECTIONS).toEqual(['totals', 'payments', 'invoices', 'price-check', 'margin'])
    expect(PAYMENTS_ALIASES).toEqual(['deposit', 'schedule'])
    const tab = source('./view/MoneyTab.tsx')
    expect(tab).toContain('<div className="fw-pt fw-om">')
    const order_ = ['<MoneyHead', '<TotalsSection', '<PaymentsSection', '<InvoicesSection', '<PriceCheckSection', '<MarginSection' /* F-OM-302 */]
    for (let index = 1; index < order_.length; index += 1) expect(tab.indexOf(order_[index]!), order_[index]).toBeGreaterThan(tab.indexOf(order_[index - 1]!))
    // Each section is its own file, drawn with the Production kit's Section (reused IN PLACE: a type only was added to it).
    expect(source('./view/TotalsSection.tsx')).toContain('<Section id="totals"')
    expect(source('./view/PaymentsSection.tsx')).toContain('<Section id="payments"')
    expect(source('./view/InvoicesSection.tsx')).toContain('<Section id="invoices"')
    // F-OM-301 / 302: Price check and Margin are the kit's sections too (the old card and the old Margin tab are gone).
    expect(source('./view/PriceCheckSection.tsx')).toContain('<Section id="price-check"')
    expect(source('./view/MarginSection.tsx')).toContain('<Section id="margin"')
    // owb-b5 (w5.1): the kit moved to lib unchanged; it takes the tab's own address (a shared part names no office type).
    // owb-of-lm2 (LOOK MATCH, pin moved): the kit's Section takes the prototype's mark (icon, tone, count).
    expect(source('../../../../../lib/record-sections/Kit.tsx')).toContain('export function Section({ id, title, answer, asOf, buttons, info, more, icon, tone, count, tags, children }: { id: string /* owb-b5 (w5.1)')
    expect(() => source('../view/production/Kit.tsx')).toThrow()
    // #deposit and #schedule (the cards that went into Payments) land on it: elements at its top.
    expect(source('./view/PaymentsSection.tsx')).toContain('PAYMENTS_ALIASES.map((alias) => <span key={alias} id={alias} className="fw-om-alias" tabIndex={-1} />)')
    // The old file is gone (one path per job): the page draws the new layout and mounts the plan's windows once.
    expect(() => source('../view/MoneyTab.tsx')).toThrow()
    expect(source('../view/OrderRecordView.tsx')).toContain('<MoneyTab order={order} model={model} actions={actions} />')
    expect(source('../view/order-parts.later.ts')).toContain("import('../money/view/MoneyTab').then((module) => module.MoneyTab)")
    expect(source('../view/OrderWindows.tsx').match(/<MoneyDialogs order=\{order\} model=\{model\} actions=\{actions\} \/>/g)?.length).toBe(1) // F-OM-201: + the order
  })

  it('the stylesheet: the room, never the viewport (no @media); the list and each request box are their own size containers; tokens only', () => {
    const css = source('./view/money.css')
    expect(css).not.toMatch(/@media/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
    expect(css).toContain('.fw-om-pl { container: ompl / inline-size;')
    expect(css).toContain('container: omrq / inline-size;')
    for (const width of Object.values(PLAN_COLUMNS_FROM)) expect(css).toContain(`@container ompl (min-width: ${width}px)`)
    // Pairs inside Totals (L6): its tiles | what is left from 1200 px of the section. owr-s2-16 (pin moved; look round 2 S2-15, prototype
    // rec.js moneyTab): on the real page ONE more pair — Invoices & credit notes | Price check (the kit's pair); every other section stacks.
    expect(css).toContain('@container sec (min-width: 1200px)')
    const tab = source('./view/MoneyTab.tsx')
    expect(tab.match(/fw-pt-pairs/g)?.length).toBe(1)
    const pair = tab.slice(tab.indexOf('<div className="fw-pt-pairs">'), tab.indexOf('</div>', tab.indexOf('<div className="fw-pt-pairs">')))
    expect(pair).toContain('<InvoicesSection ')
    expect(pair).toContain('<PriceCheckSection ')
    expect(pair).not.toMatch(/<(TotalsSection|PaymentsSection|MarginSection) /)
    // F-OM-fx3 (W-18): at S the heads keep ⋯ ⓘ on the title line — scoped to this tab, the Production kit untouched.
    expect(css).toContain('.fw-om .fw-pt-head-r { display: contents; }')
    expect(source('../view/production/production.css')).not.toContain('fw-om')
    expect(source('../../../../../lib/record-sections/record-sections.css')).not.toContain('fw-om') // owb-b5 (w5.1): the kit's rules moved there
  })

  it('views draw their models and fetch nothing (no API client, no acts hook)', () => {
    const dir = new URL('./view/', import.meta.url)
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))) {
      const text = readFileSync(new URL(file, dir), 'utf8')
      expect(text, file).not.toMatch(/lib\/api|use-money-acts|useMoneyActs|fetch\(/)
    }
    // F-CM-k1 (13-backend §3.4): the shared parts (parts.tsx, in this folder) take no order — no value of the orders API, no record model.
    expect(source('./view/parts.tsx')).not.toMatch(/record-model|^import (?!type )[^\n]*'\.\.\/\.\.\/\.\.\/api'/m)
  })
})

describe('F-OM-101: the tab\'s one answer line', () => {
  it('a deposit open: its amount and day, the page not sent yet (never "production waits": owr-s2-f15dep); then the balance before shipping', () => {
    const answer = head(order('CONFIRMED'))
    expect(answer.reading).toBe(false)
    expect(answer.tone).toBe('warning')
    expect(keys(answer.parts)).toEqual(['moneyTab.head.depositOpen', 'moneyTab.head.pageNotSent', 'moneyTab.head.beforeShipping'])
    expect(answer.parts[0]).toMatchObject({ money: { amount: 228384 }, days: { date: '2026-11-04' } })
    expect(answer.parts[2]).toMatchObject({ pcts: { share: '70' }, days: { date: '2026-12-10' } })
    expect(answer.wall).toEqual([])
    expect(answer.closed).toBeNull()
  })

  it('the page sent (an instant, said as its day); overdue (danger); part paid: "part paid", short only within the tolerance', () => {
    const sent = order('CONFIRMED', { chain: { ...order('CONFIRMED').chain, depositRequests: [deposit({ link: SENT_LINK })] } })
    expect(head(sent).parts[1]).toEqual({ key: 'moneyTab.head.pageSent', instants: { date: SENT_LINK.sentAt } })
    const late = head(order('CONFIRMED'), { today: '2026-11-10' })
    expect(late.tone).toBe('danger')
    expect(late.parts[0]!.key).toBe('moneyTab.head.depositOverdue')
    // F-OM-fx3 (W-02): a part payment the plan read does not call short within the tolerance is "the deposit is part paid".
    const part = deposit({ link: SENT_LINK, paidAmount: 226884 })
    const short = order('CONFIRMED', { chain: { ...order('CONFIRMED').chain, depositRequests: [part] } })
    expect(head(short).parts[0]).toEqual({ key: 'moneyTab.head.depositPartPaid' })
    const planned = (withinTolerance: boolean): Schedule => ({ ...SCHEDULE_OPEN, requests: [{ id: part.id, milestoneId: SCHEDULE.steps[0]!.id, kind: 'ACCONTO', stepKind: 'DEPOSIT', status: 'OPEN', dueDate: '2026-11-04', fiscalDocument: 'TD02', short: { amount: 1500, withinTolerance } }], tolerance: 2500 })
    expect(head(short, { schedule: planned(false) }).parts[0]).toEqual({ key: 'moneyTab.head.depositPartPaid' })
    // F-OM-fx3 (W-01): within the tolerance — "Deposit € 15.00 short — probably bank charges."
    expect(head(short, { schedule: planned(true) }).parts[0]).toEqual({ key: 'moneyTab.head.depositShort', money: { amount: 1500 } })
    // Without the price grain: never the amount, never "short".
    expect(head(short, { schedule: planned(true), role: 'sales' }).parts[0]).toEqual({ key: 'moneyTab.head.depositPartPaid' })
  })

  it('a priced change\'s extra deposit beside the paid one (L8): "deposit paid · extra deposit open (change rev 1)"', () => {
    const extra = deposit({ id: 'extra-1', amount: 4392, paidAmount: 0, dueDate: '2026-11-25' })
    const value = order('IN_PRODUCTION', { chain: { ...order('IN_PRODUCTION').chain, depositRequests: [PAID, extra] } })
    const schedule: Schedule = { ...SCHEDULE, requests: [{ id: 'extra-1', milestoneId: null, kind: 'ACCONTO', stepKind: 'DEPOSIT', status: 'OPEN', amount: 4392, paid: 0, dueDate: '2026-11-25', fiscalDocument: 'TD02', fromChange: { amendmentId: 'a1', revision: 1 } }] }
    const answer = head(value, { schedule })
    expect(keys(answer.parts).slice(0, 2)).toEqual(['moneyTab.head.depositPaid', 'moneyTab.head.extraOpenFrom'])
    expect(answer.parts[1]).toEqual({ key: 'moneyTab.head.extraOpenFrom', money: { amount: 4392 }, params: { revision: 1 } })
    // Without the plan read's change (S1 not there yet): still the extra deposit, without the revision.
    expect(head(value).parts[1]!.key).toBe('moneyTab.head.extraOpen')
  })

  it('an open goods invoice replaces "deposit paid": invoiced in full · what is still to pay on it', () => {
    const shipped = order('SHIPPED')
    const paidPlan: Schedule = { ...SCHEDULE, steps: SCHEDULE.steps.map((step) => ({ ...step, status: 'PAID' as const })) }
    const answer = head(shipped, { schedule: paidPlan, settlement: { ...SETTLEMENT_SHIPPED, fullyInvoiced: true } })
    expect(keys(answer.parts)).toEqual(['moneyTab.head.invoicedAll', 'moneyTab.head.stillToPayOn'])
    expect(answer.parts[1]).toEqual({ key: 'moneyTab.head.stillToPayOn', money: { amount: 532896 }, params: { number: 'FA-2026-00052' } })
  })

  it('nothing to collect yet (the terms); a deposit never asked (warning: money, never a stop — owr-s2-f15dep); settled; cancelled; reading', () => {
    const none = order('CONFIRMED', { depositRequired: false, chain: { ...order('CONFIRMED').chain, depositRequests: [] } })
    expect(head(none, { schedule: SCHEDULE_NONE }).parts).toEqual([{ key: 'moneyTab.head.nothingTerms', params: { terms: 'Bonifico 30 gg d.f.' } }])
    // The first price makes the plan: until then the head says so, and never "on the invoice" beside terms with a deposit.
    const unpriced = { ...none, paymentTerms: '30 % with the order, 70 % after the invoice', lines: none.lines.map((line, index) => (index === 0 ? { ...line, priceToFollow: true } : line)) }
    expect(head(unpriced, { schedule: SCHEDULE_NONE }).parts).toEqual([{ key: 'moneyTab.head.priceFirstTerms', params: { terms: '30 % with the order, 70 % after the invoice' } }])
    expect(head({ ...unpriced, paymentTerms: null }, { schedule: SCHEDULE_NONE, role: 'sales' }).parts.map((part) => part.key)).toEqual(['moneyTab.head.priceFirst'])
    const missing = head(order('CONFIRMED', { chain: { ...order('CONFIRMED').chain, depositRequests: [] } }), { schedule: SCHEDULE_NONE })
    expect(missing.tone).toBe('warning')
    expect(keys(missing.parts)).toEqual(['moneyTab.head.depositMissing'])
    const settled = head(order('CLOSED', { settled: true }))
    expect(settled.tone).toBe('success')
    expect(settled.parts[0]!.key).toBe('moneyTab.head.settledOn')
    expect(settled.closed?.key).toBe('moneyTab.head.closed')
    expect(head(order('CANCELLED')).parts).toEqual([{ key: 'moneyTab.head.cancelled' }])
    expect(head(order('CONFIRMED'), { schedule: null }).reading).toBe(true)
    // A failed plan read still answers (without the balance's part): the section says its own failure.
    expect(moneyHeadOf({ order: order('CONFIRMED'), schedule: part(null, 'problem.read.unavailable'), settlement: null, can: canOf('owner'), today: TODAY }).reading).toBe(false)
  })

  // F-OM-303: a failed part never says "nothing" (or "all paid"): it says a part could not be read; its section has Try again.
  it('a failed read never says "nothing to collect" or "everything is paid"', () => {
    const none = order('CONFIRMED', { depositRequired: false, chain: { ...order('CONFIRMED').chain, depositRequests: [] } })
    const failedPlan = moneyHeadOf({ order: none, schedule: part(null, 'problem.read.unavailable'), settlement: null, can: canOf('owner'), today: TODAY })
    expect(failedPlan).toMatchObject({ tone: 'warning', parts: [{ key: 'moneyTab.head.partFailed' }] })
    const failedMoney = moneyHeadOf({ order: none, schedule: part(SCHEDULE_NONE), settlement: null, settlementFailed: true, can: canOf('owner'), today: TODAY })
    expect(failedMoney.parts).toEqual([{ key: 'moneyTab.head.partFailed' }])
    expect(source('./view/MoneyHead.tsx')).toContain('settlementFailed: model.can.viewInvoices && !!model.settlement?.problem')
  })

  it('the money wall: without the price grain the same line in words — no amount anywhere — and said ONCE for the tab', () => {
    for (const role of ['sales', 'manager'] as const) {
      const answer = head(order('CONFIRMED'), { role })
      expect(answer.parts.flatMap(amountsOf), role).toEqual([])
      expect(answer.parts[0]!.key, role).toBe('moneyTab.head.depositOpenWords')
      expect(answer.wall[0], role).toEqual({ key: 'moneyTab.head.wallPrice' })
    }
    // Sales sees invoices; the production manager does not: the second sentence, once.
    expect(head(order('CONFIRMED'), { role: 'sales' }).wall).toHaveLength(1)
    expect(head(order('CONFIRMED'), { role: 'manager' }).wall).toEqual([{ key: 'moneyTab.head.wallPrice' }, { key: 'money.noInvoiceRight' }])
    // Said once: the old Totals' "Shown to people who see prices" line is gone from the tab's files.
    for (const file of ['./view/TotalsSection.tsx', './view/PaymentsSection.tsx', './view/PlanRow.tsx', './view/MoneyTab.tsx']) expect(source(file), file).not.toContain("t('summary.noPrice')")
  })

  it('every word of the head exists in both languages with the same placeholders', () => {
    const heads = ['priceFirst', 'priceFirstTerms', 'wallPrice', 'closed', 'cancelled', 'settledOn', 'settled', 'reading', 'depositMissing', 'depositPaid', 'depositWaived', 'extraOpen', 'extraOpenFrom', 'extraOpenWords', 'extraOpenFromWords', 'depositShort', 'depositPartPaid', 'depositOpen', 'depositOpenWords', 'depositOverdue', 'depositOverdueWords', 'pageSent', 'pageNotSent', 'beforeShipping', 'beforeShippingNoDay', 'balanceBeforeShipping', 'invoicedAll', 'stillToPayOn', 'stillToPayOnWords' /* F-OM-fx5w (N9) */, 'invoicesOpen', 'allPaid', 'nothing', 'nothingTerms', 'restOnInvoice', 'partFailed' /* F-OM-303 */]
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      for (const key of heads) expect(t(`moneyTab.head.${key}`, { amount: 'A', date: 'D', revision: 1, share: 'S', number: 'N', terms: 'T' }), `${locale} ${key}`).not.toMatch(/moneyTab\.|\{/)
    }
  })
})

// ---- F-OM-fx5w (fix wave 4, the look-only walk 31-A on real data): N1 · N2 · N9 in the head; N7 · N8 · N10 in the views. Every name and
// number is made up. ----
describe('F-OM-fx5w: the walk\'s gaps in the head', () => {
  const EXTRA = deposit({ id: 'extra-1', amount: 4392, paidAmount: 0, dueDate: '2026-11-23' })
  const noDepositWithExtra = order('IN_PRODUCTION', { depositRequired: false, chain: { ...order('IN_PRODUCTION').chain, depositRequests: [EXTRA], invoices: [] } })
  const fromChange: Schedule = { ...SCHEDULE_NONE, requests: [{ id: 'extra-1', milestoneId: null, kind: 'ACCONTO', stepKind: 'DEPOSIT', status: 'OPEN', dueDate: '2026-11-23', fiscalDocument: 'TD02', fromChange: { amendmentId: 'a1', revision: 1 } }] }

  it('N1: no deposit needed, an extra deposit open — the head names it (money to collect), never "nothing to collect" nor "production waits"', () => {
    const answer = head(noDepositWithExtra, { schedule: fromChange })
    expect(answer.tone).toBe('warning')
    expect(answer.parts).toEqual([{ key: 'moneyTab.head.extraOpenFrom', money: { amount: 4392 }, params: { revision: 1 } }])
    // Without the price grain: the same words, no amount; without the plan read's change: still the extra deposit.
    expect(head(noDepositWithExtra, { schedule: fromChange, role: 'manager' }).parts).toEqual([{ key: 'moneyTab.head.extraOpenFromWords', params: { revision: 1 } }])
    expect(head(noDepositWithExtra, { schedule: SCHEDULE_NONE }).parts).toEqual([{ key: 'moneyTab.head.extraOpen', money: { amount: 4392 } }])
    for (const role of ['owner', 'sales', 'manager'] as const) {
      const said = keys(head(noDepositWithExtra, { schedule: fromChange, role }).parts)
      expect(said, role).not.toContain('moneyTab.head.productionWaits')
      expect(said, role).not.toContain('moneyTab.head.nothingTerms')
    }
    // Paid (or none asked): the order needs no deposit — nothing named.
    const paid = order('IN_PRODUCTION', { depositRequired: false, chain: { ...noDepositWithExtra.chain, depositRequests: [{ ...EXTRA, status: 'PAID', paidAmount: 4392 }] } })
    expect(keys(head(paid, { schedule: SCHEDULE_NONE }).parts)).toEqual(['moneyTab.head.nothingTerms'])
  })

  it('N2: a reader without invoices.view on an order invoiced and not paid in full — the order read\'s own gaps (Totals\' source), never "everything invoiced is paid"', () => {
    const shipped = order('SHIPPED', { depositRequired: false, chain: { ...order('SHIPPED').chain, depositRequests: [] } })
    const answer = head(shipped, { schedule: SCHEDULE_NONE, role: 'manager' })
    expect(answer.parts).toEqual([{ key: 'moneyTab.head.invoicesOpen' }])
    expect(answer.tone).toBe('warning')
    // Its gaps say nothing is due any more: "everything invoiced is paid" (the order read is the source).
    const paid: Order = { ...shipped, settlement: { ...shipped.settlement, missing: [{ code: 'AT_SDI', message: '' }] } }
    expect(head(paid, { schedule: SCHEDULE_NONE, role: 'manager' }).parts).toEqual([{ key: 'moneyTab.head.allPaid' }])
  })

  it('N9: a reader without prices is told which invoice is still to pay (the settlement\'s word-code), never an amount', () => {
    const shipped = order('SHIPPED', { depositRequired: false, chain: { ...order('SHIPPED').chain, depositRequests: [] } })
    const coded: Settlement = { ...SETTLEMENT_SHIPPED, fullyInvoiced: true, invoices: SETTLEMENT_SHIPPED.invoices.map((invoice) => ({ ...invoice, paymentState: invoice.docType === 'TD02' ? ('PAID' as const) : ('PART_PAID' as const) })) }
    const words = head(shipped, { schedule: SCHEDULE_NONE, role: 'sales', settlement: forRole(coded, 'sales') })
    expect(words.parts).toEqual([{ key: 'moneyTab.head.invoicedAll' }, { key: 'moneyTab.head.stillToPayOnWords', params: { number: 'FA-2026-00052' } }])
    expect(words.parts.flatMap(amountsOf)).toEqual([])
    // The price grain: the amount open on it, by this order's share.
    expect(head(shipped, { schedule: SCHEDULE_NONE, role: 'finance', settlement: coded }).parts[1]).toEqual({ key: 'moneyTab.head.stillToPayOn', money: { amount: 532896 }, params: { number: 'FA-2026-00052' } })
  })
})

describe('F-OM-fx5w: the walk\'s gaps in the views (N7, N8, N10)', () => {
  it('N7: a paid deposit whose page was never sent — the page\'s step says so in its own words (model.ts depositSteps marks it done)', () => {
    expect(source('./view/PlanRow.tsx')).toContain("request.status === 'PAID' ? t('moneyTab.plan.step.pageSkipped')")
  })

  it('N8: a cold #deposit / #schedule comes into view again once the parts above it are read; no focus dot on the alias', () => {
    const page = source('../view/OrderRecordView.tsx')
    expect(page).toContain("const moneyParts = model.tab === 'money' ? [model.schedule, model.settlement, model.margin?.part]")
    expect(page).toContain('}, [model.tab, moneyParts])')
    expect(source('./view/money.css')).toContain('.fw-om .fw-om-alias, .fw-om .fw-om-alias:focus, .fw-om .fw-om-alias:focus-visible { outline: none; }')
  })

  it('N10: Totals with no tile and no door (no invoices.view) — What is left takes the whole width, the facts spread to the right edge', () => {
    expect(source('./view/TotalsSection.tsx')).toContain("const doorless = !totals.tiles && !totals.gaps.some((gap) => !!gap.door)")
    expect(source('./view/TotalsSection.tsx')).toContain("${doorless ? ' is-nd' /* F-OM-fx5w (N10) */ : ''}")
    const css = source('./view/money.css')
    expect(css).toContain('.fw-om-tt.is-np.is-nd:not(.is-nr) { grid-template-columns: minmax(0, 1fr); grid-template-areas: "t" "r" "f"; }')
    // F-OM-fx6 (N12, the re-walk): the facts keep the base grid (equal columns over the whole width), never pushed to the two edges.
    expect(css).not.toContain('.fw-om-tt.is-nd > .fw-om-facts {')
    expect(css).toContain('.fw-om-facts { grid-area: f; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));')
  })
})
