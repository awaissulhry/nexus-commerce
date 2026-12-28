/**
 * FBA home › Proposals — "Approve into a new draft instead" and "Skip and snooze … 7 days" (28 December 2026): the model, then
 * the markup of the card's band, the skip menu, the window and the list "Snoozed SKUs" (Node, no clicks).
 */
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba', useSearchParams: () => new URLSearchParams('view=proposals') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))
// The window's frame, drawn in place (a real one is a portal, which server markup leaves out).
vi.mock('@/design-system/components', async (original) => ({
  ...(await original<object>()),
  Modal: ({ title, subtitle, children, footer }: Record<string, ReactNode>) => createElement('section', null, createElement('h2', null, title), createElement('p', null, subtitle), children, createElement('footer', null, footer)),
}))

const { readProposal, proposalSlot } = await import('./proposalsModel')
const m = await import('./snoozeModel')
const { CardBand, skipItems } = await import('./ProposalCard')
const { SnoozeWindow } = await import('./SnoozeWindow')
const { SnoozedSkus } = await import('./SnoozedSkus')
type Proposal = NonNullable<ReturnType<typeof readProposal>>

const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const html = (el: ReactElement) => decode(renderToStaticMarkup(el))
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const buttons = (markup: string) => (markup.match(/<button[^]*?<\/button>/g) ?? []).map((b) => ({ words: text(b), held: b.includes('aria-disabled="true"') }))
const noop = () => {}

const line = (productId: string, units: number, over: Record<string, unknown> = {}) => ({
  productId, sku: `SKU-${productId.toUpperCase()}`, name: `Jacket ${productId}`, cases: [], units, looseUnits: units, proposedUnits: units, skipped: false,
  snapshot: { band: 'CRITICAL', cover: 2, need: units, inputs: { fbaAvailable: 6 }, result: {} }, ...over,
})
const SOLD_OUT = { snapshot: { band: 'CRITICAL', cover: 0, need: 20, inputs: { fbaAvailable: 0 }, result: {} } }
const proposal = (over: Record<string, unknown> = {}): Proposal => readProposal({
  id: 'p1', ruleId: 'r1', ruleName: 'IT', runId: 'x', market: 'IT', from: { id: 'l', code: 'IT-MAIN' }, runDay: '2026-12-28', status: 'PENDING', units: 30, skus: 2, worstBand: 'CRITICAL',
  createdAt: '2026-12-28T01:00:00Z', lines: [line('a', 10), line('b', 20, SOLD_OUT), line('c', 0), line('d', 5, { skipped: true })], ...over,
})!
const DRAFT = { id: 'd1', name: 'Draft IT-MAIN → Amazon IT', skus: 1, units: 5, older: 0 }

describe('"Approve into a new draft instead"', () => {
  const band = (p: Proposal, over: Record<string, unknown> = {}) => html(createElement(CardBand, {
    proposal: p, draft: p.goesInto ? { ...p.goesInto, fromCode: 'IT-MAIN', market: 'IT' } : null, phone: false, heldReason: null, editing: false,
    onEdit: noop, onCancelEdit: noop, onOpenDraft: noop, onNewDraft: noop, newDraftHeld: null, other: null, ...over,
  } as never))

  it('stands beside the open draft and can be pressed, also on the phone; held for the same reasons as Approve', () => {
    for (const phone of [false, true]) {
      expect(buttons(band(proposal({ goesInto: DRAFT }), { phone })).find((b) => b.words === 'Approve into a new draft instead')).toMatchObject({ held: false })
    }
    expect(buttons(band(proposal({ goesInto: DRAFT }), { newDraftHeld: 'Working…' })).find((b) => b.words === 'Approve into a new draft instead')).toMatchObject({ held: true })
  })

  it('no draft is open: no such button, and the line says that Approve makes one', () => {
    const out = band(proposal({ goesInto: null }))
    expect(text(out)).toContain('Approve makes a new draft for IT-MAIN → Amazon IT.')
    expect(out).not.toContain('Approve into a new draft')
  })

  it('two drafts are open: the line says which one Approve fills', () => {
    expect(text(band(proposal({ goesInto: { ...DRAFT, name: 'Draft IT-MAIN → Amazon IT · 2', older: 1 } })))).toContain('2 drafts are open for IT-MAIN → Amazon IT. Approve adds these lines to the newest one: Draft IT-MAIN → Amazon IT · 2 (1 SKU, 5 units).')
  })

  it('another request than Approve: a key of its own', () => {
    expect(new Set((['approve', 'approve-new', 'skip', 'snooze', 'undo'] as const).map((v) => proposalSlot(v, 'p1'))).size).toBe(5)
  })
})

describe('"Skip and snooze … 7 days"', () => {
  it('the menu item can be pressed and says what it does; nothing to snooze: no item', () => {
    const ask = vi.fn()
    const item = skipItems(noop, noop, { skus: 2, ask }).find((i) => i.id === 'snooze')!
    expect(item).toMatchObject({ label: 'Skip and snooze these SKUs 7 days…', description: 'No run suggests a send for them until then' })
    expect(item.disabled).toBeFalsy()
    item.onSelect!()
    expect(ask).toHaveBeenCalledTimes(1)
    expect(skipItems(noop, noop, { skus: 1, ask }).find((i) => i.id === 'snooze')!.label).toBe('Skip and snooze this SKU 7 days…')
    expect(skipItems(noop, noop, { skus: 0, ask }).some((i) => i.id === 'snooze')).toBe(false)
  })

  it('a whole card snoozes what it would send, not a waiting or a skipped SKU; the window names them, the way, and a stock-out', () => {
    const p = proposal()
    const all = m.snoozeWords([{ card: p, productIds: null }])
    expect(all).toMatchObject({ title: 'Skip and snooze 2 SKUs for 7 days', where: 'IT-MAIN → Amazon IT', press: 'Skip and snooze 2 SKUs' })
    expect(all.lines.map((l) => [l.sku, l.units])).toEqual([['SKU-A', '10 units'], ['SKU-B', '20 units']])
    expect(all.out).toEqual({ title: 'Amazon had none left of SKU-B at the last run', words: 'While it sleeps, no run suggests a send.' })
    const one = m.snoozeWords([{ card: p, productIds: ['a'] }])
    expect([one.title, one.out]).toEqual(['Skip and snooze 1 SKU for 7 days', null])
    const out = html(createElement(SnoozeWindow, { targets: [{ card: p, productIds: null }], phone: false, busy: false, problem: 'The proposal is EXPIRED.', onClose: noop, onSnooze: noop }))
    expect(text(out)).toContain('Amazon had none left of SKU-B at the last run')
    expect(text(out)).toContain('The proposal is EXPIRED.')
    expect(buttons(out).filter((b) => /Cancel|snooze/.test(b.words))).toEqual([{ words: 'Cancel', held: false }, { words: 'Skip and snooze 2 SKUs', held: false }])
  })

  it('the reason: the choice, the choice with a note, or the person\'s own words — never none', () => {
    expect(m.snoozeReason('Wrong data', ' ')).toBe('Wrong data')
    expect(m.snoozeReason('Wrong data', 'speed is off')).toBe('Wrong data: speed is off')
    expect(m.snoozeReason(m.OTHER_REASON, ' ')).toBeNull()
    expect(m.snoozeReason(m.OTHER_REASON, 'Fair in Milan')).toBe('Fair in Milan')
  })

  it('the skipped card says until when; woken again, it says nothing of a snooze', () => {
    const until = '2027-01-04T09:40:00.000Z'
    const skipped = (sleeping: string[]) => proposal({ status: 'SKIPPED', lines: ['a', 'b'].map((id) => line(id, 10, sleeping.includes(id) ? { snoozedUntil: until } : {})) })
    expect(m.snoozedCardWords(skipped(['a', 'b']), 'Europe/Rome')).toBe('Snoozed until Mon 4 Jan 10:40.')
    expect(m.snoozedCardWords(skipped(['a']), 'Europe/Rome')).toBe('1 SKU snoozed until Mon 4 Jan 10:40.')
    expect(m.snoozedCardWords(skipped([]), 'Europe/Rome')).toBeNull()
  })
})

describe('the list "Snoozed SKUs"', () => {
  const NOW = Date.parse('2026-12-28T10:00:00Z')
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, productId: id, sku: `SKU-${id}`, name: `Giacca da moto in pelle ${id}`, imageUrl: null, market: 'IT', from: { id: 'l', code: 'IT-MAIN' }, until: '2027-01-04T09:40:00.000Z', snoozedAt: '2026-12-28T09:40:00.000Z',
    reason: 'Enough at Amazon', by: 'Anna Verdi', atAmazon: { available: 12, onTheWay: 40, cover: 5, band: 'HIGH' }, notRead: null, soldOut: false, ...over,
  })
  const body = { timeZone: 'Europe/Rome', soldOut: 1, days: 7, snoozes: [row('OUT', { atAmazon: { available: 0, onTheWay: 0, cover: 0, band: 'CRITICAL' }, soldOut: true }), row('B'), row('X', { atAmazon: null, notRead: 'Amazon number not read: two seller SKUs', by: null })] }
  const list = m.readSnoozes(200, body)!
  const draw = (over: Record<string, unknown> = {}) => html(createElement(SnoozedSkus, { rows: list.rows, timeZone: list.timeZone, now: NOW, phone: true, heldReason: null, busyId: null, onWake: noop, ...over } as never))

  it('is read; a failed answer is null, never an empty list', () => {
    expect(list.rows.map((r) => [r.sku, r.where, r.soldOut])).toEqual([['SKU-OUT', 'IT-MAIN → Amazon IT', true], ['SKU-B', 'IT-MAIN → Amazon IT', false], ['SKU-X', 'IT-MAIN → Amazon IT', false]])
    expect(m.readSnoozes(500, body)).toBeNull()
    expect(m.snoozeCounts(list.rows)).toEqual({ asleep: 3, words: '3 SKUs snoozed', out: '1 out of stock at Amazon' })
  })

  it('says until when, by whom, why, and what Amazon has; a stock-out in words, a number nobody read never as 0', () => {
    expect(list.rows.map(m.amazonStock)).toEqual([
      { out: true, words: 'Out of stock', sub: 'Nothing on the way' }, { out: false, words: '12 units · 5 d', sub: '40 on the way' }, { out: false, words: 'Not known', sub: 'Amazon number not read: two seller SKUs' },
    ])
    expect([m.byText(list.rows[0], 'Europe/Rome'), m.byText(list.rows[2], 'Europe/Rome')]).toEqual(['28 Dec by Anna Verdi', '28 Dec by a person'])
    expect([m.leftText('2027-01-04T09:40:00Z', NOW), m.leftText('2026-12-28T15:30:00Z', NOW), m.leftText('2026-12-28T10:20:00Z', NOW), m.leftText('2026-12-28T09:00:00Z', NOW)]).toEqual(['in 6 days', 'in 5 hours', 'in 1 hour', 'ends now'])
    const out = text(draw())
    for (const words of ['Snoozed SKUs · 3 · 1 out of stock at Amazon', 'Out of stock', 'Mon 4 Jan 10:40', 'in 6 days', 'Enough at Amazon', '28 Dec by Anna Verdi']) expect(out).toContain(words)
    expect(buttons(draw()).filter((b) => b.words === 'Wake up now')).toEqual(Array(3).fill({ words: 'Wake up now', held: false }))
    expect(buttons(draw({ heldReason: 'You need "Manage FBA inbound"' })).filter((b) => b.words === 'Wake up now' && b.held)).toHaveLength(3)
  })

  it('a woken SKU stays in its place as "Awake"; one that ended elsewhere goes; a new one comes last', () => {
    const next = m.readSnoozes(200, { ...body, snoozes: [row('NEW'), row('X')] })!
    const rows = m.keepPlaces(list.rows, next.rows, new Set(['OUT']))
    expect(rows.map((r) => [r.id, r.awake])).toEqual([['OUT', true], ['X', false], ['NEW', false]])
    expect(m.snoozeCounts(rows)).toEqual({ asleep: 2, words: '2 SKUs snoozed', out: null })
    const out = draw({ rows })
    expect(text(out)).toContain('Awake for the next run')
    expect(buttons(out).filter((b) => b.words === 'Wake up now').map((b) => b.held)).toEqual([true, false, false])
    // Snoozed again: the same row sleeps again.
    expect(m.keepPlaces(rows, m.readSnoozes(200, { ...body, snoozes: [row('OUT')] })!.rows, new Set(['OUT'])).map((r) => r.awake)).toEqual([false])
  })
})
