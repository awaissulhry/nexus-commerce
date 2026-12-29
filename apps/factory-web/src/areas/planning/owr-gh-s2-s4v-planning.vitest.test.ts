import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { productWidthOf, roomOf, WIDTHS } from '../../lib/agreed-grid/model'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { ALLOCATION } from './allocation/fixtures'
import { cardOf, NAMESPACE as ALLOCATION_NAMESPACE } from './allocation/model'

/**
 * owr-gh-s2-s4v-planning (glitch hunt 2026-12-07, lead 43's visual review; S4's open look rows, given to lane OWR-S2). What the shots
 * (code a5693de2f6, 1440 px unless said) showed and what this pins:
 *   V03-P05 / V13-P11 the agreed grid (office Finance + portal): the leather chip navy on navy in dark; "Race suit No.…" twice; the add
 *           row's picker "Touring ja" with no "…".
 *   V09-P01 What to buy & make: "order by 28/11/2026 · 14 days l…"; sales' Promise dates: "SEED-SO-W39-02 · li…", "Work order's due…".
 *   V09-P02 Lines & subcontractors: "… · due 1 …" on the Not allocated cards; "1 pcs".   V09-P03 Planning board: "Sun 13 Dec" under the
 *           box's edge; "due 8 Jan · 1 op…" in the tray.   V09-P04 Capacity: "Wk 53 · 28 Dec–3 J…".   V09-P05 Demand: the numbers
 *           between two week heads.   V09-P06 Exceptions: "needed 1…".   V09-P07 Leather: "SEED-SO-0001 · line…" twice, "Area needed (…",
 *           "Still nee…", "* × 8".   V09-P08 the cut plan's Print stretched into a bar.   V09-P10 MPS: item names cut beside empty room.
 *   V09-P15 Planning settings: "Changed by …" read as a cut word.   V09-P16 the plant calendar print: two year pickers.
 * No DOM here (environment node): widths, classes and words are pinned in the source; the card words are drawn in both languages.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each one-line column def (`colId: '…' … minWidth: N`) in `text` between two markers. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const start = text.indexOf(from)
  const block = text.slice(start, text.indexOf(to, start) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([a-z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const sum = (widths: Record<string, number>): number => Object.values(widths).reduce((total, width) => total + width, 0)
/** A table's card at 1440 px (the shots): 1,312 px between its outer borders, less its two 1 px borders and the 43 px box column. */
const ROOM_1440 = 1312 - 2 - 43

describe('owr-gh-s2-s4v-planning — the agreed grid (office Finance and portal Orders, lib/agreed-grid)', () => {
  const css = source('../../lib/agreed-grid/agreed-grid.css')
  const grid = source('../../lib/agreed-grid/view/AgreedGrid.tsx')

  it('the leather chip: the chrome’s light words on the chrome in both themes (--nds-text-inverse is navy in dark)', () => {
    const rule = css.slice(css.indexOf('.fw-agr-mat {'), css.indexOf('}', css.indexOf('.fw-agr-mat {')))
    expect(rule).toContain('background: var(--nds-chrome-bg);')
    expect(rule).toContain('color: var(--nds-chrome-fg-strong);')
    expect(rule).not.toContain('--nds-text-inverse')
  })

  it('the product column follows the grid’s room: 300 at 1440 (three steps), the design’s 230 on a phone or when the steps fill the card', () => {
    // a card at 1440 is 1,312 px wide; "Race suit No. 46" + its leather (~244 px) and "Touring jacket" + its leather picker (~267) fit 300
    expect(productWidthOf(roomOf(1312), 3, WIDTHS.stepOffice)).toBe(300)
    expect(productWidthOf(roomOf(1312), 3, WIDTHS.stepPortal)).toBe(300)
    // four steps already pass the card: the product never adds to the scroll
    expect(productWidthOf(roomOf(1312), 4, WIDTHS.stepOffice)).toBe(230)
    // a phone (~357 px), a laptop's narrower card, the first drawing (no room measured yet)
    expect(productWidthOf(roomOf(357), 3, WIDTHS.stepOffice)).toBe(230)
    expect(productWidthOf(roomOf(1120), 3, WIDTHS.stepOffice)).toBe(251)
    expect(productWidthOf(0, 3, WIDTHS.stepOffice)).toBe(230)
    expect(roomOf(1317)).toBe(1312)
    // a FIXED column: NexusGrid hands a resizable column's `width` to AG once (initialWidth), and AG never flexes a pinned column
    const product = grid.slice(grid.indexOf("colId: 'product',"), grid.indexOf('cellRenderer: ProductCell,'))
    expect(product).toContain('resizable: false,\n      width: productWidth,\n      minWidth: productWidth,')
    expect(grid).toContain("const productWidth = productWidthOf(room, steps.length, door === 'office' ? WIDTHS.stepOffice : WIDTHS.stepPortal)")
    expect(grid).toContain('const { ref, value: room } = useRoomWidth(roomOf, 0)')
    // the steps still share the width (the design's pin, agreed-grid.vitest.test.ts)
    expect(grid).toContain('flex: 1, // the steps share the card')
  })

  it('a picker’s name longer than its room ends in "…", never cut mid-word', () => {
    expect(css).toMatch(/\.fw-agr-pick \{\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;\n {2}white-space: nowrap;\n\}/)
  })
})

describe('owr-gh-s2-s4v-planning — Planning tables at 1440', () => {
  it('What to buy & make: "order by 28/11/2026 · 14 days lead time" whole; Why keeps its head; the names carry their words on hover', () => {
    const view = source('./mrp/view/PlanView.tsx')
    const widths = minWidths(view, "{ colId: 'material'", 'actionsColumn<PlanLine>(')
    // N12 (Owner 2026-12-17): the row's ⋯ is the design system's actionsColumn, last, pinned right and sized by itself
    expect(view).toContain("actionsColumn<PlanLine>({ items: rowItems, menuLabel: (data: PlanLine) => t('plan.rowMenu', { material: data.item.code }) }),\n    ]")
    expect(widths.dates).toBeGreaterThanOrEqual(205 + 28)
    expect(widths.why).toBe(240)
    expect(widths.buy).toBe(120)
    expect(view).toContain('<span className="fw-by-ellipsis" title={`${data.item.code} · ${data.item.name}`}>')
    expect(view).toContain('<span className="fw-by-ellipsis" title={data.supplier.name}>')
  })

  it('Promise dates: an order line and 5 of 6 finish reasons whole, and the ten columns still fit the card', () => {
    const view = source('./promise/view/LinesSection.tsx')
    const widths = minWidths(view, "colId: 'order'", 'actionsColumn<PromiseLine>(')
    expect(Object.keys(widths)).toEqual(['order', 'style', 'first', 'current', 'finish', 'slack', 'risk', 'certificate', 'changes'])
    // N12 (Owner 2026-12-17): the tenth column is the design system's ⋯ (actionsColumn, last, pinned right): 56 px for a ⋯ alone
    expect(view).toContain('actionsColumn<PromiseLine>({ items: rowItems,')
    expect(widths.order).toBe(206)
    expect(widths.finish).toBe(150)
    expect(sum(widths) + 56).toBeLessThanOrEqual(ROOM_1440)
  })

  it('Capacity: a week head "Wk 53 · 28 Dec–3 Jan" whole with its ⋮; four weeks still fit the card', () => {
    const view = source('./capacity/view/CapacityView.tsx')
    expect(view).toContain("minWidth: bucket.kind === 'DAY' ? 128 : bucket.kind === 'WEEK' ? 180 : 150,")
    const lane = Number(/colId: 'lane'[^\n]*?minWidth: (\d+)/.exec(view)?.[1])
    const overall = Number(/colId: 'overall'[^\n]*?minWidth: (\d+)/.exec(view)?.[1])
    const end = Number(/colId: 'end'[^\n]*?minWidth: (\d+)/.exec(view)?.[1])
    expect(lane + 4 * 180 + overall + end).toBeLessThanOrEqual(ROOM_1440)
  })

  it('Demand: Total and every week stand right, over their right-aligned numbers', () => {
    const view = source('./demand/view/TimePhasedGrid.tsx')
    expect(view).toMatch(/colId: 'total'[^\n]*type: 'rightAligned'/)
    expect(view).toMatch(/\.\.\.plain,\n {12}type: 'rightAligned',\n {12}colId: `b:\$\{key\}`,/)
  })

  it('Exceptions: the "What" sentence wraps and its row grows', () => {
    const view = source('./exceptions/view/ExceptionsView.tsx')
    expect(view).toMatch(/colId: 'what'[^\n]*autoHeight: true/)
    expect(view).toContain('<span className="fw-exc-cell-sub fw-exc-wrap">{sentenceOf(data, words)}</span>')
    const css = source('./exceptions/exceptions.css')
    expect(css).toMatch(/\.fw-exc-what \{\n {2}padding-block: var\(--nds-space-6\);\n\}/)
    expect(css).toMatch(/\.fw-exc-wrap \{\n {2}overflow-wrap: anywhere;\n {2}white-space: normal;\n\}/)
  })

  it('Leather: "SEED-SO-0001 · line 10" whole in both tables; the heads "Area needed (with loss)" and "Still needed" whole', () => {
    const need = minWidths(source('./leather/view/NeedSection.tsx'), "{ colId: 'order'", 'actionsColumn<NeedRow>(')
    expect(need.order).toBe(196)
    expect(need.area).toBe(192)
    const protectors = minWidths(source('./leather/view/ProtectorsSection.tsx'), "{ colId: 'order'", "cellRenderer: SubstituteCell }")
    expect(protectors.order).toBe(196)
    expect(protectors.need).toBe(132)
    expect(protectors.certificate).toBe(246)
  })

  it('MPS: an item’s "code · name" whole; the five columns fit the card', () => {
    const widths = minWidths(source('./mps/view/StrategySection.tsx'), "colId: 'item'", "cellRenderer: ChangedCell }")
    expect(widths.item).toBe(360)
    expect(sum(widths)).toBeLessThanOrEqual(ROOM_1440)
  })
})

describe('owr-gh-s2-s4v-planning — boards, print sheets and words', () => {
  it('Lines & subcontractors: a card’s facts wrap (the due day stays); one piece is "1 pc" / "1 pz"', () => {
    expect(source('./allocation/allocation.css')).toMatch(/\.fw-al-board \.nds-pb-card-detail \{\n {2}white-space: normal;\n\}/)
    const base = ALLOCATION.cards[0]!
    const say = (lang: 'en' | 'it', pieces: number): string | undefined => {
      const t = createTranslator(lang, messagesFor(lang, [ALLOCATION_NAMESPACE])[ALLOCATION_NAMESPACE]!)
      return cardOf({ ...base, pieces }, { t, locale: lang }).detail
    }
    expect(say('en', 1)).toContain(' · 1 pc · ')
    expect(say('en', 7)).toContain(' · 7 pcs · ')
    expect(say('it', 1)).toContain(' · 1 pz · ')
    expect(say('it', 7)).toContain(' · 7 pz · ')
    expect(at(words('en', 'planning-allocation'), 'card.detail_one')).toBe('{style} · {pieces} pc · {due}')
    expect(at(words('it', 'planning-allocation'), 'card.detail_other')).toBe('{style} · {pieces} pz · {due}')
  })

  it('Planning board: a week of days fits the box beside the tray at 1440; a card’s number, facts and marks wrap, on a day and in the tray', () => {
    const css = source('./board/board.css')
    expect(css).toMatch(/\.fw-pb-board \.nds-pb \{\n {2}--nds-pb-cell-min: 128px;\n\}/)
    // the DS lane column 168 px + 7 days; the box: 1,380 px of page − the 296 px tray − its 12 px gap − 2 px of border
    expect(168 + 7 * 128).toBeLessThanOrEqual(1380 - 296 - 12 - 2)
    expect(css).toMatch(/\.fw-pb-board \.nds-pb-card-label,\n\.fw-pb-board \.nds-pb-card-detail \{\n {2}overflow: visible;\n {2}white-space: normal;/)
    expect(css).toMatch(/\.fw-pb-board \.nds-pb-card-marks \.nds-tag \{\n {2}max-width: 100%;\n {2}white-space: normal;\n\}/)
  })

  it('Leather: a protector for every size says so in words, never "* × 8"', () => {
    expect(source('./leather/view/ProtectorsSection.tsx')).toContain("size.size === '*' ? t('protectors.everySize', { pieces: size.pieces }) : `${sized(size.size)} × ${size.pieces}`")
    expect(at(words('en', 'planning-leather'), 'protectors.everySize')).toBe('all sizes × {pieces}')
    expect(at(words('it', 'planning-leather'), 'protectors.everySize')).toBe('tutte le taglie × {pieces}')
  })

  it('the cut plan on paper: Print keeps its own size', () => {
    expect(source('./leather/leather.css')).toMatch(/\.fw-lp-print-button \{\n {2}align-self: flex-start;\n\}/)
  })

  it('Planning settings: the audit link reads as the other settings pages’, in en and it', () => {
    expect(at(words('en', 'planning-settings'), 'ps.changedBy')).toBe('History (audit log)')
    expect(at(words('it', 'planning-settings'), 'ps.changedBy')).toBe('Cronologia (registro delle modifiche)')
    expect(at(words('en', 'purchasing-settings'), 'head.history')).toBe('History (audit log)')
  })

  it('the plant calendar print: one year picker — the sheet’s own; the calendar’s ‹ › that could not move the year are not drawn', () => {
    expect(source('./settings/print/print.css')).toMatch(/\.fw-psp \.nds-cal-nav \{\n {2}display: none;\n\}/)
    const view = source('./settings/print/view/CalendarPrintView.tsx')
    expect(view).toContain('<Link href={yearHref(model.year - 1)} aria-label={t(\'print.previousYear\')}>')
    expect(view).toContain('month={`${model.year}-01`}')
  })
})
