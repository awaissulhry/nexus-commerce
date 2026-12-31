import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { CUSTOMER_MARKS, markOf } from './view/marks'
import { workCardAnswerOf, type BandPicture } from './work-band'

/**
 * owr-s2-10b step 3 (O10; prototype rec.js custBody; `LF2/look/S2.md` rows C-O10a…d) — the customer tabs Work / Overview / Money / Terms
 * closer to the design: every section's mark (the tinted icon tile and its tone: the kit's marked head), the design's two-up flow on Money
 * and Terms, and the Work tab's band inside the design's "All orders of <customer>" card with its sentence. Written, not run (Owner rule).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('O10: the section marks of the Money and Terms tabs, as the design', () => {
  it('Money: Balance emerald · To collect yellow · Invoices slate · Payments slate · Credit blue · Statement slate · Price check yellow · Margin slate', () => {
    const tones = Object.fromEntries(Object.entries(CUSTOMER_MARKS).map(([id, mark]) => [id, mark.tone]))
    expect(tones).toMatchObject({ balance: 'emerald', collect: 'yellow', invoices: 'slate', received: 'slate', credit: 'blue', statement: 'slate', 'price-check': 'yellow', margin: 'slate' })
  })
  it('Terms: Hold emerald (red while a hold is in force) · Commercial terms blue · Requirements orange · Tax identity slate', () => {
    expect(markOf('party-hold').tone).toBe('emerald')
    expect(markOf('party-hold', 'red').tone).toBe('red')
    expect(markOf('party-commercial').tone).toBe('blue')
    expect(markOf('party-requirements').tone).toBe('orange')
    expect(markOf('party-identity').tone).toBe('slate')
    expect(markOf('party-hold').icon).toBeTruthy()
  })
  it('an id the design gives no mark draws today’s head (no icon, no tone)', () => {
    expect(markOf('nothing-here')).toEqual({})
  })
  it('each section passes its mark to the kit’s head (the marked head: tile, title, count, ⓘ, the answer as its first line)', () => {
    const money: Record<string, string> = {
      'CreditSection.tsx': "...markOf('credit')",
      'CollectSection.tsx': "...markOf('collect')",
      'ChaseSection.tsx': "...markOf('statement')",
      'MarginSection.tsx': "...markOf('margin')",
      'DocumentsSection.tsx': "...markOf('invoices')",
      'ReceivedSection.tsx': "...markOf('received')",
      'BalanceSection.tsx': "{...markOf('balance')}",
      'PriceCheckSection.tsx': "{...markOf('price-check')}",
    }
    for (const [file, mark] of Object.entries(money)) expect(read(`./view/money/${file}`), file).toContain(mark)
    expect(read('./view/terms/HoldSection.tsx')).toContain("...markOf('party-hold', hold.inForce.length > 0 ? 'red' : undefined)")
    for (const [file, id] of [['CommercialSection.tsx', 'party-commercial'], ['RequirementsSection.tsx', 'party-requirements'], ['IdentitySection.tsx', 'party-identity']]) expect(read(`./view/terms/${file}`), file).toContain(`...markOf('${id}')`)
  })
})

describe('O10: the design’s two-up flow and the Work card', () => {
  it('Money: the answer on top, then every section in ONE two-up flow (the tab’s root keeps its classes)', () => {
    const tab = read('./view/money/CustomerMoneyTab.tsx')
    expect(tab).toContain('<div className="fw-pt fw-om fw-cm">')
    const flow = tab.indexOf('<div className="fw-sec-flow fw-stand-still">')
    expect(flow).toBeGreaterThan(tab.indexOf('<AnswerLine')) // owr-s2-10c step 4 (O10c) — MOVED: the green line in the banner's place
    expect(flow).toBeLessThan(tab.indexOf('<BalanceSection'))
    expect(tab.indexOf('<MarginSection')).toBeGreaterThan(flow)
    // While the cards are read for the first time only what stands under the balance waits: the answer and the balance are seen at once.
    expect(tab).toMatch(/<BalanceSection [^\n]*\n\s+\{readsFirst \? <FirstRead \/> : null\}\n/)
    expect(read('./money/CustomerMoney.tsx')).not.toContain('<StandStill')
    expect(read('./view/money/customer-money.css')).toContain('.fw-cm > .fw-sec-flow > .fw-first-read { display: none; }')
  })
  it('Terms: Hold and Commercial terms wide, Requirements and Tax identity two-up, How its orders are handled wide after them', () => {
    const tab = read('./view/terms/TermsTab.tsx')
    const flow = tab.indexOf('<div className="fw-sec-flow">')
    expect(tab.indexOf('<CommercialSection')).toBeLessThan(flow)
    expect(tab.indexOf('<RequirementsSection')).toBeGreaterThan(flow)
    expect(tab.indexOf('<IdentitySection')).toBeGreaterThan(flow)
    expect(tab.indexOf('<CustomerStructurePart')).toBeGreaterThan(tab.indexOf('<IdentitySection'))
  })
  // owr-s2-10c step 3 (O10a) — MOVED to the new truth: the card's body is the design's (WorkCard: six counter tiles, "What waits:", "Before an
  // order"), drawn from the band's own model; the groups band is no longer drawn on the Work tab.
  it('Work: the design’s body INSIDE the design’s card (bag tile, orange, "All orders of <customer>", the count, the sentence, ⓘ, Show all)', () => {
    const tab = read('./view/WorkTab.tsx')
    const start = tab.indexOf('<Section\n          id="cw-all"\n          icon={<ShoppingBag aria-hidden />}\n          tone="orange"')
    expect(start).toBeGreaterThan(-1)
    const card = tab.slice(start, tab.indexOf('</Section>', start))
    expect(card).toContain('<WorkCardBody model={bandModel} actions={bandActions} quotesHref={`${prefix}${basePath}?tab=quotes`} />')
    expect(card).toContain('info={<WorkCardInfo model={bandModel} />}')
    expect(card).toContain("{t('customers.work.card.showAll')}")
    expect(tab).not.toContain('<WorkBand ')
  })
  it('Overview: every card carries its mark (Where stands route emerald · All orders bag orange · People blue · Next dates · Linked violet · Facts slate · Requests yellow)', () => {
    const view = read('./view/overview/CustomerOverviewView.tsx')
    for (const mark of ['icon={<Route aria-hidden />} tone="emerald"', 'icon={<ShoppingBag aria-hidden />} tone="orange"', 'icon={<Users aria-hidden />}', 'icon={<Calendar aria-hidden />}', 'icon={<Link2 aria-hidden />} tone="violet"', 'icon={<FileText aria-hidden />} tone="slate"', 'icon={<ArrowLeftRight aria-hidden />} tone="yellow"']) expect(view, mark).toContain(mark)
  })
})

describe('O10: the Work card’s sentence from the band’s own read', () => {
  const picture = (counts: Partial<Record<string, number | null>>, state: BandPicture['state'] = 'ready'): BandPicture => ({
    groups: (['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DONE', 'CANCELLED'] as const).map((phase) => ({ phase, count: counts[phase] ?? 0, door: { kind: 'phase' as const, phase } })),
    total: null,
    state,
  })
  it('in work = every group but Delivered and Cancelled; delivered = Delivered', () => {
    expect(workCardAnswerOf(picture({ NOT_SENT: 1, IN_PRODUCTION: 2, DONE: 1, CANCELLED: 4 }))).toEqual({ inWork: 3, delivered: 1 })
  })
  it('nothing while the groups read or failed (the card says no number it does not have)', () => {
    expect(workCardAnswerOf(picture({}, 'reading'))).toBeNull()
    expect(workCardAnswerOf(picture({}, 'failed'))).toBeNull()
  })
  it('the words in both languages, one and many', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['parties']).parties!)
      for (const count of [1, 3]) expect(t('customers.work.card.inWork', { count })).not.toBe('customers.work.card.inWork')
      expect(t('customers.work.card.delivered', { count: 1 })).not.toBe('customers.work.card.delivered')
    }
    expect(createTranslator('en', messagesFor('en', ['parties']).parties!)('customers.work.card.inWork', { count: 3 })).toBe('3 orders in work')
  })
})
