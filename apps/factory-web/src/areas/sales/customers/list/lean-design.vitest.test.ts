import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { PartyRow } from '../../../parties/_shared/api'
import type { CustomerWork } from './api'
import { customerColumnsOf } from './columns'
import { LEAN_COLUMN_GROUPS, leanCardLineOf, leanColumnGroupsOf, leanNeedsChipsOf, leanWorkChipsOf } from './lean'
import { LeanChips, LeanCustomerName, LeanMessagesCell, LeanPromiseCell, leanChipText } from './view/LeanCells'

/**
 * owr-s2-10c step 2 (O8, look round 2 Batch F row C-O8; prototype rec.js custList :254-260, needChips :176, ORD_GROUPS :170) — the
 * customers list's design face, the rest: the strip CUSTOMER · NEEDS US · WORK · TALK (the list frame's `columnGroups`), the chips in the
 * design's words and tones with the count first ("1 to confirm", "2 in production"), the round letter in the Customer cell, Next promise
 * as the date with "Late", the header "New messages" in words, the phone card as the design's qcard. Written, not run (Owner rule).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (key: string, params?: Record<string, unknown>) => (params && 'count' in params ? `${key}:${String(params.count)}` : key)

const WORK: CustomerWork = {
  partyId: 'p1',
  orders: 12,
  phases: [
    { phase: 'NOT_SENT', count: 2 },
    { phase: 'NOT_STARTED', count: 1 },
    { phase: 'IN_PRODUCTION', count: 4 },
    { phase: 'READY', count: 0 },
    { phase: 'SHIPPED', count: 1 },
    { phase: 'DONE', count: 3 },
    { phase: 'CANCELLED', count: 1 },
  ],
  late: 1,
  waitsForYes: 1,
  depositOpen: 2,
  requests: { open: 2, firstId: 'r-1' },
  replies: 1,
  customerUrgent: { count: 1, byCompany: [{ companyId: 'c1', count: 1 }] },
  priority: { top: 1, high: 0 },
  nextPromise: '2026-11-27',
  lastOrderDate: '2026-11-20',
  newestOrder: { id: 'o-1', number: 'SO-0001' },
  beforeOrder: { toAnswer: 1, openQuotes: 3 },
}

const ROW = { id: 'p1', code: 'SEED', legalName: 'Seed Racing S.r.l.', tradeName: 'Seed Racing', status: 'ACTIVE', attention: [], invoiceBlocked: false } as unknown as PartyRow

describe('O8 strip: the design’s column-group row over the names (CUSTOMER slate · NEEDS US yellow · WORK orange · TALK blue)', () => {
  it('four groups in the design’s order and tones; Work spans Work + Next promise; the Picture rides with Customer', () => {
    expect(LEAN_COLUMN_GROUPS.map((group) => group.id)).toEqual(['customer', 'needs', 'work', 'talk'])
    expect(LEAN_COLUMN_GROUPS.map((group) => group.tone)).toEqual(['slate', 'yellow', 'orange', 'blue'])
    expect(LEAN_COLUMN_GROUPS.find((group) => group.id === 'work')?.columns).toEqual(['work', 'nextPromise'])
    expect(LEAN_COLUMN_GROUPS.find((group) => group.id === 'customer')?.columns).toEqual(['picture', 'name'])
    expect(leanColumnGroupsOf(words).map((group) => group.label)).toEqual(['lean.strip.customer', 'lean.strip.needs', 'lean.strip.work', 'lean.strip.talk'])
  })

  it('the page and the gallery pass the strip through the side’s face to the list frame’s ONE prop (no second prop)', () => {
    const depth = read('./use-customers-depth.tsx')
    expect(depth).toContain('columnGroups: leanGroups')
    expect(depth).toContain('const lean = leanShown(workReads, nobody)\n    const columns = useCustomerColumns(')
    expect(read('../view/CustomersView.tsx')).toContain('columnGroups: leanGroups')
    const list = read('../../../parties/_shared/view/PartiesListView.tsx')
    expect(list).toContain('readonly columnGroups?: readonly ListColumnGroup[]')
    expect(list).toContain('{...(lean?.columnGroups ? { columnGroups: lean.columnGroups } : {})')
  })
})

describe('O8 chips: the count first, the design’s words, tones and icons; each a door to exactly what it counts', () => {
  // owr-s4-f3 (PRODUCTS row 13; design rec.js:171 `ch(n.priceAsks, 'price asked', 'yellow', 'tag')`): + "n price asked" after the asks,
  // the band's own words, a door to the Quotes & incoming tab; only a price holder's read carries `priceAsks` (absent: no chip, never 0).
  it('owr-s4-f3 — "n price asked": after the asks, yellow, the band\'s word, to the quotes tab; absent without the price grain', () => {
    const withAsks = leanNeedsChipsOf({ ...WORK, beforeOrder: { ...(WORK.beforeOrder ?? {}), priceAsks: 3 } })
    const ids = withAsks.map((chip) => chip.id)
    expect(ids.indexOf('priceAsks')).toBe(ids.indexOf('requests') + 1)
    expect(withAsks.find((chip) => chip.id === 'priceAsks')).toMatchObject({ ns: 'parties', key: 'customers.band.need.priceAsks', tone: 'yellow', count: 3, door: { kind: 'priceAsks' } })
    expect(leanNeedsChipsOf(WORK).map((chip) => chip.id)).not.toContain('priceAsks')
    expect(leanNeedsChipsOf({ ...WORK, beforeOrder: { priceAsks: 0 } }).map((chip) => chip.id)).not.toContain('priceAsks')
  })
  it('Needs us: to confirm · (waiting for a yes) · asks · (to reply) · late · then the office’s own; the band’s three words are the band’s', () => {
    const chips = leanNeedsChipsOf(WORK)
    expect(chips.map((chip) => chip.id)).toEqual(['toAnswer', 'waitsForYes', 'requests', 'replies', 'late', 'customerUrgent', 'top', 'deposit'])
    expect(chips.find((chip) => chip.id === 'toAnswer')).toMatchObject({ ns: 'parties', key: 'customers.band.need.toConfirm', tone: 'blue', count: 1 })
    expect(chips.find((chip) => chip.id === 'requests')).toMatchObject({ ns: 'parties', key: 'customers.band.need.asks', tone: 'yellow', count: 2 })
    expect(chips.find((chip) => chip.id === 'late')).toMatchObject({ ns: 'parties', key: 'customers.band.need.late', tone: 'red', count: 1 })
    expect(chips.find((chip) => chip.id === 'deposit')?.tone).toBe('slate')
    expect(chips.every((chip) => chip.icon !== null)).toBe(true)
    // Zero makes no chip; a part without its right is absent.
    expect(leanNeedsChipsOf({ ...WORK, replies: null, beforeOrder: {} }).map((chip) => chip.id)).not.toContain('replies')
    expect(leanNeedsChipsOf({ ...WORK, replies: null, beforeOrder: {} }).map((chip) => chip.id)).not.toContain('toAnswer')
  })

  it('Work: one chip per group of the six in order and tone, no icon, no open quotes, no Cancelled; none: no chip', () => {
    const chips = leanWorkChipsOf(WORK)
    expect(chips.map((chip) => chip.id)).toEqual(['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'SHIPPED', 'DONE'])
    expect(chips.map((chip) => chip.tone)).toEqual(['violet', 'blue', 'orange', 'cyan', 'emerald'])
    expect(chips.map((chip) => chip.key)).toEqual(['lean.work.NOT_SENT', 'lean.work.NOT_STARTED', 'lean.work.IN_PRODUCTION', 'lean.work.SHIPPED', 'lean.work.DONE'])
    expect(chips.every((chip) => chip.icon === null && chip.ns === 'customers-list')).toBe(true)
    expect(chips.map((chip) => chip.door)).toContainEqual({ kind: 'phase', phase: 'IN_PRODUCTION' })
    expect(leanWorkChipsOf({ phases: [] })).toEqual([])
  })

  it('the chip says its words with the count (en: "2 in production", "1 to confirm", "2 asks", "1 late")', () => {
    const en = CATALOGUE.en['customers-list'] as Record<string, string>
    const p = CATALOGUE.en.parties as Record<string, string>
    const t = (catalogue: Record<string, string>) => (key: string, params?: Record<string, unknown>) => (catalogue[key] ?? catalogue[`${key}_other`] ?? key).replace('{count}', String(params?.count ?? ''))
    const work = leanWorkChipsOf(WORK).find((chip) => chip.id === 'IN_PRODUCTION')!
    expect(leanChipText(work, t(en), t(p))).toBe('4 in production')
    const late = leanNeedsChipsOf(WORK).find((chip) => chip.id === 'late')!
    expect(leanChipText(late, t(en), t(p))).toBe('1 late')
  })

  it('the cell draws every chip as a door in the office flag of its tone; none: the cell’s own empty words', () => {
    const html = renderToString(createElement(LeanChips, { chips: leanWorkChipsOf(WORK), prefix: '/w/DEMO', partyId: 'p1', c: words, p: words, empty: 'none' }))
    expect(html.match(/class="fw-oc-flag fw-cl-lean-chip /g)?.length).toBe(5)
    expect(html).toContain('lean.work.IN_PRODUCTION:4')
    expect(html).toContain('href="/w/DEMO/sales/customers/p1')
    expect(renderToString(createElement(LeanChips, { chips: [], prefix: '/w/DEMO', partyId: 'p1', c: words, p: words, empty: 'No order in work' }))).toContain('No order in work')
  })
})

describe('O8 cells: the round letter, the date with "Late", the header in words, the qcard', () => {
  it('the Customer cell: the round letter (the band’s CustomerLetter), the name as the record’s link, the code', () => {
    const html = renderToString(createElement(LeanCustomerName, { row: ROW, prefix: '/w/DEMO', c: words }))
    expect(html).toContain('fw-cub-pic')
    expect(html).toContain('>S<')
    expect(html).toContain('Seed Racing')
    expect(html).toContain('SEED')
    expect(html).not.toContain('fw-cl-office')
  })

  it('Next promise: the date, a red "Late" when an order is late; no date ahead: "—" (or "Late" alone)', () => {
    const late = renderToString(createElement(LeanPromiseCell, { work: WORK, today: '2026-11-24', locale: 'en', c: words }))
    expect(late).toContain('fw-cl-promise-date')
    expect(late).toContain('lean.late')
    expect(late).not.toContain('prom.in')
    const calm = renderToString(createElement(LeanPromiseCell, { work: { ...WORK, late: 0 }, today: '2026-11-24', locale: 'en', c: words }))
    expect(calm).not.toContain('lean.late')
    expect(renderToString(createElement(LeanPromiseCell, { work: { ...WORK, late: 0, nextPromise: null }, today: '2026-11-24', locale: 'en', c: words }))).toContain('—')
  })

  it('the qcard’s line: the orders in work (not Done, not Cancelled) and the promise from today on', () => {
    expect(leanCardLineOf(WORK, '2026-11-24')).toEqual({ inWork: 8, promise: '2026-11-27' })
    expect(leanCardLineOf(WORK, '2026-11-28').promise).toBeNull()
  })

  it('customerColumnsOf with lean: "New messages" in words (no icon header); the card = the qcard (Work, Next promise, the thread door off)', () => {
    const facts = { byParty: new Map([['p1', WORK]]), problem: null, repliesComplete: true, limited: false }
    const built = customerColumnsOf({ prefix: '/w/DEMO', unread: {}, work: facts, today: '2026-11-24', lean: true }, words, words)
    const messages = built.leadingColumns.find((column) => column.colId === 'messages')!
    expect(messages.headerComponentParams).toBeUndefined()
    expect(built.card.work).toEqual({ role: 'hidden' })
    expect(built.card.nextPromise).toEqual({ role: 'hidden' })
    expect(built.card.messages).toEqual({ role: 'hidden' })
    expect(built.card.name?.role).toBe('title')
    expect(built.card.needs?.role).toBe('subtitle')
    // Without lean: the cells and the card as before (the icon header, the work line).
    const plain = customerColumnsOf({ prefix: '/w/DEMO', unread: {}, work: facts, today: '2026-11-24' }, words, words)
    expect(plain.leadingColumns.find((column) => column.colId === 'messages')!.headerComponentParams).toBeDefined()
    expect(plain.card.work?.role).toBe('subtitle')
  })
})

describe('O8 words: every new word in en and it, the same placeholders, no "⋯"', () => {
  it('lean.strip.*, lean.needs.*, lean.work.*, lean.noWork, lean.late, lean.cardInWork, lean.cardPromise', () => {
    const keys = ['strip.customer', 'strip.needs', 'strip.work', 'strip.talk', 'needs.waitsForYes', 'needs.replies', 'needs.urgent_one', 'needs.urgent_other', 'needs.top', 'needs.high', 'needs.deposit', 'work.NOT_SENT', 'work.NOT_STARTED_one', 'work.NOT_STARTED_other', 'work.IN_PRODUCTION', 'work.READY_one', 'work.READY_other', 'work.SHIPPED_one', 'work.SHIPPED_other', 'work.DONE_one', 'work.DONE_other', 'noWork', 'late', 'cardInWork_one', 'cardInWork_other', 'cardPromise']
    for (const locale of LOCALES) {
      const list = CATALOGUE[locale]['customers-list'] as Record<string, string>
      for (const key of keys) {
        const value = list[`lean.${key}`]
        expect(value, `${locale} lean.${key}`).toBeTruthy()
        expect(value).not.toContain('⋯')
        expect((value!.match(/\{\w+\}/g) ?? []).sort(), key).toEqual(((CATALOGUE.en['customers-list'] as Record<string, string>)[`lean.${key}`]!.match(/\{\w+\}/g) ?? []).sort())
      }
      const parties = CATALOGUE[locale].parties as Record<string, string>
      for (const key of ['customers.band.need.toConfirm', 'customers.band.need.asks_one', 'customers.band.need.asks_other', 'customers.band.need.late']) expect(parties[key], `${locale} ${key}`).toBeTruthy()
    }
    const en = CATALOGUE.en['customers-list'] as Record<string, string>
    expect(en['lean.work.NOT_SENT']).toBe('{count} waiting for the print')
    expect(en['lean.strip.talk']).toBe('Talk')
  })
})

// ---- owr-s2-21 (prototype rec.js:263 custList, `custHeld`): the red "On hold" flag first in Needs us and on the phone card --------------

describe('owr-s2-21: the customers list’s "On hold" chip (the server’s onHold: a hold the reader may read)', () => {
  it('held: the red flag with the pause mark FIRST, before the chips; a plain flag (no door); its hint says running orders ship', () => {
    const html = renderToString(createElement(LeanChips, { chips: leanNeedsChipsOf(WORK), held: true, prefix: '/w/DEMO', partyId: 'p1', c: words, p: words, empty: 'none' }))
    expect(html.indexOf('data-chip="onHold"')).toBeGreaterThan(-1)
    expect(html.indexOf('data-chip="onHold"')).toBeLessThan(html.indexOf('data-chip="toAnswer"'))
    expect(html).toContain('lean.onHold')
    expect(html).toContain('title="lean.onHoldHint"')
    expect(html).toMatch(/<span class="fw-oc-flag fw-cl-lean-chip [^"]*"[^>]*data-chip="onHold"/)
    expect(html).not.toMatch(/<a [^>]*data-chip="onHold"/)
  })

  it('held with no other chip: the flag alone, never the "—"; not held and no chip: the "—" as before; absent onHold (an older server): no flag', () => {
    const alone = renderToString(createElement(LeanChips, { chips: [], held: true, prefix: '/w/DEMO', partyId: 'p1', c: words, p: words, empty: '—' }))
    expect(alone).toContain('data-chip="onHold"')
    expect(alone).not.toContain('—')
    expect(renderToString(createElement(LeanChips, { chips: [], prefix: '/w/DEMO', partyId: 'p1', c: words, p: words, empty: '—' }))).toBe('—')
    const older = renderToString(createElement(LeanChips, { chips: leanNeedsChipsOf(WORK), held: WORK.onHold === true, prefix: '/w/DEMO', partyId: 'p1', c: words, p: words, empty: 'none' }))
    expect(older).not.toContain('data-chip="onHold"')
  })

  it('the table cell and the phone card both pass the server’s onHold; the read keeps it optional; words en + it', () => {
    const columns = read('./columns.tsx')
    expect(columns.match(/held=\{facts\.onHold === true\}/g)).toHaveLength(2)
    expect(read('./api.ts')).toContain('onHold: z.boolean().optional(),')
    expect(read('./view/LeanCells.tsx')).toContain("import { AlertTriangle, ChevronRight, MessageSquare, Pause } from 'lucide-react'") // owr-s2-29: + the New messages chip's mark
    const list = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['customers-list'] as Record<string, string>
    for (const locale of LOCALES) {
      expect(list(locale)['lean.onHold'], locale).toBeTruthy()
      expect(list(locale)['lean.onHoldHint'], locale).toBeTruthy()
    }
    expect(list('en')['lean.onHold']).toBe('On hold')
    expect(list('it')['lean.onHold']).toBe('In blocco')
    expect(list('en')['lean.onHoldHint']).toMatch(/running orders go on and ship/)
  })
})

// ---- owr-s2-29 (look round 3, C-O8; prototype rec.js custList: plain `<th>` heads; `nm ? flag t-blue msg "n new" : "—"`) ----------------
describe('owr-s2-29 — the customers list: no column menu on the design face; New messages "2 new" or "—"', () => {
  const facts = { byParty: new Map([['p1', WORK]]), problem: null, repliesComplete: true, limited: false }

  it('the design face: no ⋮ on any of its heads (suppressHeaderMenuButton on every column it builds); without lean: as before', () => {
    const built = customerColumnsOf({ prefix: '/w/DEMO', unread: {}, work: facts, today: '2026-11-24', lean: true }, words, words)
    for (const column of [...built.beforeName, built.nameColumn, ...built.leadingColumns]) expect(column.suppressHeaderMenuButton, column.colId).toBe(true)
    const plain = customerColumnsOf({ prefix: '/w/DEMO', unread: {}, work: facts, today: '2026-11-24' }, words, words)
    for (const id of ['needs', 'work', 'nextPromise', 'lastOrder']) expect(plain.leadingColumns.find((column) => column.colId === id)!.suppressHeaderMenuButton, id).toBeUndefined()
    expect(plain.nameColumn.suppressHeaderMenuButton).toBeUndefined()
  })

  it('New messages: a blue chip with the message mark "2 new" (a door to the conversation); none, or a thread the reader may not read: "—"', () => {
    const html = renderToString(createElement(LeanMessagesCell, { unread: { newCount: 2, lastAt: '2026-11-24T08:00:00Z', readable: true }, href: '/w/DEMO/sales/customers/p1?thread=new', record: 'Moda Demo', c: words }))
    expect(html).toContain('lean.newMessages:2')
    expect(html).toContain('href="/w/DEMO/sales/customers/p1?thread=new"')
    expect(html).toContain('data-chip="messages"')
    expect(html).toMatch(/class="fw-oc-flag fw-cl-lean-chip [^"]*"/)
    for (const unread of [undefined, { newCount: 0, lastAt: null }, { newCount: 3, lastAt: null, readable: false }]) {
      const quiet = renderToString(createElement(LeanMessagesCell, { unread, href: '#', record: 'X', c: words }))
      expect(quiet).toContain('—')
      expect(quiet).not.toContain('<a')
    }
    expect(read('./columns.tsx')).toContain('data ? lean ? <LeanMessagesCell unread={unread?.[data.id]}')
  })

  it('the words in en and it: "{count} new" and its hint', () => {
    expect((CATALOGUE.en['customers-list'] as Record<string, string>)['lean.newMessages_other']).toBe('{count} new')
    expect((CATALOGUE.it['customers-list'] as Record<string, string>)['lean.newMessages_other']).toBe('{count} nuovi')
    expect((CATALOGUE.it['customers-list'] as Record<string, string>)['lean.newMessages_one']).toBe('{count} nuovo')
    for (const locale of LOCALES) expect((CATALOGUE[locale]['customers-list'] as Record<string, string>)['lean.newMessagesHint_other'], locale).toMatch(/\{count\}.*\{record\}/)
  })
})
