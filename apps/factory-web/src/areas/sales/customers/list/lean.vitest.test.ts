import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { PartyWorkBand } from '../../../parties/_shared/api'
import { barOf, SHARED_ORDER } from '../../../parties/_shared/bar'
import { CUSTOMER_ACT_ORDER, CUSTOMER_HIDDEN_COLUMNS, WIDE_ONLY_COLUMNS } from './model'
import { LEAN_GROUPS, LEAN_HIDDEN_COLUMNS, LEAN_PROMOTED, LEAN_TILE_LOOK, leanAnswerOf, leanShown, leanTilesOf } from './lean'

/**
 * owr-s2-10b step 1 (O8; prototype rec.js custList, `LF2/look/S2.md` row C-O8) — the customers list as the design: the "All customers"
 * card (its count, the sentence "n customers need you now. m orders in work.", six group tiles of the customers' ORDERS), the design's
 * columns first (Customer · Needs us · Work · Next promise · New messages), the bar "Add a task · Export N", today's extras in ONE "More".
 * Written, not run (Owner rule: checks only at the end).
 */

const band = (over: Partial<Record<string, { customers: number; orders: number | null }>> = {}): PartyWorkBand => ({
  groups: [
    { group: 'NEEDS_US', customers: 2, orders: null, ...over.NEEDS_US },
    { group: 'NOT_SENT', customers: 1, orders: 1, ...over.NOT_SENT },
    { group: 'NOT_STARTED', customers: 0, orders: 0, ...over.NOT_STARTED },
    { group: 'IN_PRODUCTION', customers: 3, orders: 4, ...over.IN_PRODUCTION },
    { group: 'READY', customers: 1, orders: 2, ...over.READY },
    { group: 'SHIPPED', customers: 1, orders: 1, ...over.SHIPPED },
    { group: 'DONE', customers: 1, orders: 1, ...over.DONE },
  ] as PartyWorkBand['groups'],
  needsUs: { requests: 1, replies: 1, late: 1, repliesComplete: true },
  notSent: { waitsForYes: 1, waitsForDeposit: 0 },
  limited: false,
})

describe('O8: the "All customers" card — six tiles of orders, in the design’s order, words and marks', () => {
  it('the six groups in order (Needs us is the sentence, not a tile), each with its icon and tone (printer violet … checks emerald)', () => {
    expect(LEAN_GROUPS).toEqual(['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DONE'])
    expect(LEAN_GROUPS.map((group) => LEAN_TILE_LOOK[group].tone)).toEqual(['violet', 'blue', 'orange', 'emerald', 'cyan', 'emerald'])
    expect(LEAN_GROUPS.map((group) => LEAN_TILE_LOOK[group].key)).toEqual(LEAN_GROUPS.map((group) => `lean.group.${group}`))
  })

  it('a tile counts the band’s ORDERS of its group (the server’s numbers), 0 when the band lacks it; "—" (null) while it reads', () => {
    expect(leanTilesOf(band()).map((tile) => tile.count)).toEqual([1, 0, 4, 2, 1, 1])
    const lacking = { ...band(), groups: band().groups.filter((group) => group.group !== 'READY') }
    expect(leanTilesOf(lacking).find((tile) => tile.group === 'READY')?.count).toBe(0)
    expect(leanTilesOf(null).every((tile) => tile.count === null)).toBe(true)
  })

  it('the sentence: the customers who need us now; the orders in work = every group but Delivered (never summed from loaded rows)', () => {
    expect(leanAnswerOf(band())).toEqual({ needs: 2, inWork: 8 })
    expect(leanAnswerOf(band({ DONE: { customers: 9, orders: 40 } }))?.inWork).toBe(8)
    expect(leanAnswerOf(null)).toBeNull()
  })
})

describe('O8: the design’s columns first, the rest in Customise; the face only for a reader of the work', () => {
  it('hidden at first: the identity columns, Last order, Overdue, the Picture and the row’s ⋯ — still in Customise and in the file', () => {
    for (const id of [...CUSTOMER_HIDDEN_COLUMNS, ...WIDE_ONLY_COLUMNS, 'picture', 'actions']) expect(LEAN_HIDDEN_COLUMNS).toContain(id)
    for (const id of ['name', 'needs', 'work', 'nextPromise', 'messages']) expect(LEAN_HIDDEN_COLUMNS).not.toContain(id)
  })

  it('drawn with parties.view + orders.view and customers in the company; else today’s face (the empty state carries an empty company)', () => {
    expect(leanShown(true, false)).toBe(true)
    expect(leanShown(false, false)).toBe(false)
    expect(leanShown(true, true)).toBe(false)
  })

  // owr-s2-20 (pin moved: Block was in More ▾): the Owner's "One hold" — the customers' bar has no Block (SHARED_ORDER.customers names none).
  it('the bar: Add a task, then Export N; Set production supervisor, Check VIES and Archive in its More ▾ (no Block: owr-s2-20)', () => {
    const acts = [
      { id: 'archive', order: SHARED_ORDER.customers.archive! },
      { id: 'supervisor', order: CUSTOMER_ACT_ORDER.supervisor },
      { id: 'vies', order: SHARED_ORDER.customers.vies! },
      { id: 'task', order: CUSTOMER_ACT_ORDER.task },
    ]
    expect(SHARED_ORDER.customers.block).toBeUndefined()
    const lean = barOf(acts, true, LEAN_PROMOTED)
    expect(lean.promoted.map((act) => act.id)).toEqual(['task'])
    expect(lean.more.map((act) => act.id)).toEqual(['supervisor', 'vies', 'archive'])
    // every other list keeps its bar: two beside Export N, three without it
    expect(barOf(acts, true).promoted.map((act) => act.id)).toEqual(['task', 'supervisor'])
    expect(barOf(acts, false).promoted).toHaveLength(3)
  })
})

describe('O8: the shared list and frame change only the customers’ face', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  it('PartiesListView: the side’s top card in place of the head, ONE More toggle, the frame’s tools only while More is open', () => {
    const view = read('../../../parties/_shared/view/PartiesListView.tsx')
    expect(view).toContain('lean.top')
    expect(view).toContain("toolsShown={lean ? leanMoreShown : undefined")
    expect(view).toContain("aria-controls=\"fw-pty-lean-more\"")
    expect(view).toContain("c('lean.more')")
    expect(view).toContain('barOf([...(depth?.acts ?? []), ...sharedActs], exportShown, lean?.promoted)')
  })
  it('ListFrame: toolsShown is opt-in — absent, every list draws its Views ▾ and Export ▾ as before', () => {
    const frame = read('../../../../list-frame/ListFrame.tsx')
    expect(frame).toContain('toolsShown?: boolean')
    expect(frame).toContain('const frameTools = toolsShown === false ? null') // owr-b-21 (pin moved): the list frame has no print view
  })
  it('the customers page passes the face; Suppliers never does', () => {
    expect(read('./use-customers-depth.tsx')).toContain('lean: leanFace')
    expect(read('../../../parties/_shared/PartiesList.tsx')).not.toContain('lean:')
  })
})

describe('O8: every word of the face in en and it, the same placeholders, no "⋯"', () => {
  it('lean.* (the six tile words too) and the reused band.label / band.needsNow', () => {
    const keys = ['info', 'needs_one', 'needs_other', 'inWork_one', 'inWork_other', 'reading', 'tiles', 'tile', 'tileOn', 'showAll', 'count_one', 'count_other', 'rows_one', 'rows_other', 'more', 'moreHeld', 'task', ...LEAN_GROUPS.map((group) => `group.${group}`)]
    for (const locale of LOCALES) {
      const lean = (CATALOGUE[locale]['customers-list'] ?? {}) as Record<string, string>
      for (const key of keys) {
        const value = lean[`lean.${key}`]
        expect(value, `${locale} lean.${key}`).toBeTruthy()
        expect(value).not.toContain('⋯')
        expect((value!.match(/\{\w+\}/g) ?? []).sort(), key).toEqual(((CATALOGUE.en['customers-list'] as Record<string, string>)[`lean.${key}`]!.match(/\{\w+\}/g) ?? []).sort())
      }
      for (const key of ['band.label.all', 'band.label.yours', 'band.needsNow']) expect(lean[key], `${locale} ${key}`).toBeTruthy()
    }
    expect((CATALOGUE.en['customers-list'] as Record<string, string>)['lean.group.NOT_SENT']).toBe('Waiting for the print')
    expect((CATALOGUE.en['customers-list'] as Record<string, string>)['lean.group.DONE']).toBe('Delivered')
  })
})

describe('owr-s2-32 step 1 (look S2-23a / C-O8; prototype rec.js:258 bulkBar, v2.css:443 `.sheet .ck`) — the strip’s Add a task and square row ticks', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  it('Add a task in the design’s words: no "…", no count, in en and it', () => {
    expect((CATALOGUE.en['customers-list'] as Record<string, string>)['lean.task']).toBe('Add a task')
    expect((CATALOGUE.it['customers-list'] as Record<string, string>)['lean.task']).toBe('Aggiungi un’attività')
  })
  it('the design face relabels ONLY Add task, with the design’s plus (the page and the design view share leanBarActs)', () => {
    const columns = read('./columns.tsx')
    expect(columns).toContain("act.id === 'task' ? { ...act, label: c('lean.task'), icon: <Plus size={13} aria-hidden /> } : act")
    expect(read('./use-customers-depth.tsx')).toContain('acts: lean ? leanBarActs(acts, c) : acts')
    expect(read('../view/CustomersView.tsx')).toContain('lean ? leanBarActs(')
  })
  it('the rows’ tick boxes square: the page’s wrapper names the DS’s smallest radius, draws no box of its own; never packages/ui', () => {
    const css = read('./list.css')
    expect(css).toMatch(/\.fw-cul \{\s*display: contents;\s*--nds-grid-checkbox-radius: var\(--nds-radius-xs\);\s*\}/)
    expect(read('../CustomersPage.tsx')).toContain('<div className="fw-cul">')
    expect(read('../view/CustomersView.tsx')).toContain('<div className="fw-cul">')
  })
})
