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
  notSent: { waitsForYes: 1 },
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
  // owr-s2-32 step 1b (pin moved; look S2-23a / C-O8): no "More ▾" toggle in the count bar — the page's ONE More actions menu, in the top card.
  it('PartiesListView: the side’s top card in place of the head, given the page’s ONE More menu; the frame’s tools only while it says so', () => {
    const view = read('../../../parties/_shared/view/PartiesListView.tsx')
    expect(view).toContain('lean.top(leanMenu')
    expect(view).toContain("toolsShown={lean ? leanMoreShown : undefined")
    expect(view).not.toContain('aria-controls="fw-pty-lean-more"')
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
  it('the rows’ tick boxes square: N19 (2026-12-17) made it ONE rule for the whole Factory (shell/base.css); no wrapper of its own; never packages/ui', () => {
    expect(read('./list.css')).not.toContain('fw-cul')
    expect(read('../CustomersPage.tsx')).not.toContain('fw-cul')
    expect(read('../view/CustomersView.tsx')).not.toContain('fw-cul')
    expect(read('../../../../shell/base.css')).toMatch(/html:root \{\s*--nds-grid-checkbox-radius: var\(--nds-radius-xs\);\s*\}/)
  })
})

describe('owr-s2-32 step 1b (look S2-23a / C-O8; prototype rec.js:256-258 custList, ui.js:196 bulkBar) — the strip under the kept bar, ONE More', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  const view = read('../../../parties/_shared/view/PartiesListView.tsx')
  it('the design face only: the count bar stays above the strip, "Export" without a count, no More ▾ in the strip; every other face as before', () => {
    expect(view).toContain('...(lean ? { under: true, exportPlain: true } : { trailing: moreActs /* F-CL-103 */ })')
  })
  it('the count bar holds the order in words only ("5 customers · Most urgent first"): no button in it', () => {
    const right = view.slice(view.indexOf('const leanRight = lean ? ('), view.indexOf(') : null', view.indexOf('const leanRight = lean ? (')))
    expect(right).toContain("c(`sort.${sort.value}`)")
    expect(right).not.toMatch(/<Button|<Menu/)
  })
  it('the ONE More actions menu names every working act the design has no place for: the ticked rows\' other acts, the extras\' toggle, the re-check; New is the button beside it', () => {
    const menu = view.slice(view.indexOf('const leanMenuItems: MenuItemDef[] = lean'), view.indexOf('const leanMenu = lean ? ('))
    expect(menu).toContain('...bar.more.map(')
    expect(menu).toContain("{ id: 'tools', label: c('lean.tools'), checked: leanMoreShown")
    expect(menu).not.toContain("{ id: 'new'")
    expect(view.slice(view.indexOf('const leanMenu = lean ? ('))).toMatch(/items=\{leanMenuItems\}[\s\S]{0,160}\{newButton\}/)
    expect(menu).toContain('...moreItems')
    // the extras' row lost New and the ⋯ (now menu lines); Import, the Needs us door and Updated stay in it
    const tools = view.slice(view.indexOf('<span className="fw-pty-lean-more" id="fw-pty-lean-more">'), view.indexOf('</span>', view.indexOf('<span className="fw-pty-lean-more"')))
    expect(tools).not.toMatch(/newButton|moreMenu/)
    expect(tools).toContain('{headActions}')
    for (const locale of LOCALES) expect((CATALOGUE[locale]['customers-list'] as Record<string, string>)['lean.tools'], locale).toBeTruthy()
  })
  it('the top card draws the menu last in its head; the design view and the page pass it alike', () => {
    expect(read('./view/CustomersTop.tsx')).toContain('...(more ? [<Fragment key="more">{more}</Fragment>] : [])')
    expect(read('./use-customers-depth.tsx')).toContain('top: (more: ReactNode) => <CustomersTop ')
    expect(read('../view/CustomersView.tsx')).toContain('top: (more: ReactNode) => <CustomersTop ')
  })
})
