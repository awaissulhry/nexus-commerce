import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { HIDE_TILES } from '../warehouse/hides/model'

/**
 * owr-s5-gh-visual-2 (glitch hunt 2026-12-07, the visual review of BASE's crawler shots; lane S5's open cutting, scrap and hides
 * rows). What the shots showed, at 1440 and 390 px:
 *   V11-P07 Cutting — a header shrunk to "T…", others cut ("Material and co…", "Pieces …", "Hides or …", "Yield …"); values cut so
 *           the meaning is gone ("on the rec…", "3 lays · 2 pli…", "0 of 0 tickets d…", "0 of 7 garme…", "SEED-LIN-200 · …").
 *   V11-P08 a cut order — the lay's ticket line cut so its state is hidden ("Ticket SEED-CTA-2026-00003 · Star…").
 *   V11-P21 Scrap & rework — the Pieces header shrunk to "P…"; "Bundle, siz…", "Lot / hide and…", "SEED-BN-00…",
 *           "BLK 52 · whole …", "Visible stitc…".
 *   V12-P04 Hides — "— · their lot waits for quality", "— · held whole for work orders"; at 390 the summary's second line starts
 *           with a dot ("· Updated 04:42 · Live updates paused").
 * No DOM here (environment node): classes, props and words are pinned in the source and the catalogues.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The column def's line. */
const columnLine = (text: string, colId: string): string => text.split('\n').find((line) => line.includes(`colId: '${colId}'`)) ?? ''

describe('owr-s5-gh-visual-2 — Cutting (V11-P07)', () => {
  it('a grown cell keeps 4 px off its rules; a line that wraps and every second line of a grown cell wrap', () => {
    const css = source('./cutting/cutting.css')
    expect(css).toMatch(/\.fw-cutting-cell\.fw-cutting-grow \{\n {2}padding-block: var\(--nds-space-4\);\n\}/)
    expect(css).toMatch(/\.fw-cutting-wrap,\n\.fw-cutting-grow > \.fw-cutting-sub \{\n {2}white-space: normal;\n {2}overflow-wrap: break-word;\n\}/)
    // The one-line kinds are as they were.
    expect(css).toMatch(/\.fw-cutting-ellipsis \{\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;\n {2}white-space: nowrap;\n\}/)
  })

  it('the long headers wrap, the texts wrap and the row grows; "Table" holds its name and its menu', () => {
    const view = source('./cutting/view/CuttingView.tsx')
    for (const id of ['material', 'pieces', 'hides', 'yield']) expect(columnLine(view, id), id).toContain('wrapHeaderText: true, autoHeaderHeight: true, autoHeight: true')
    for (const id of ['cut', 'state']) expect(columnLine(view, id), id).toContain('autoHeight: true')
    for (const id of ['customer', 'lot']) expect(columnLine(view, id), id).toContain('wrapText: true, autoHeight: true')
    expect(columnLine(view, 'table')).toContain('minWidth: 90')
    expect(columnLine(view, 'kind')).toContain('minWidth: 80')
    expect(columnLine(view, 'customer')).toContain('minWidth: 110')
    expect(columnLine(view, 'date')).toContain('minWidth: 100')
    expect(view.match(/className="fw-cutting-cell fw-cutting-grow"/g)?.length).toBeGreaterThanOrEqual(7)
    expect(view).toContain(`<span className="fw-cutting-hint fw-cutting-wrap">{o('list.yieldOnRecord')}</span>`)
    expect(view).toContain('<span className="fw-cutting-num fw-cutting-wrap">{o(plan.key, plan.params)}</span>')
  })
})

describe('owr-s5-gh-visual-2 — a cut order (V11-P08)', () => {
  it('the lay holds a whole ticket line, and wraps on a narrower card', () => {
    const tabs = source('./cutting/orders/record/view/tabs.tsx')
    expect(columnLine(tabs, 'lay')).toContain('minWidth: 250, flex: 1.1, autoHeight: true')
    expect(tabs).toContain('<span className="fw-cutting-cell fw-cutting-grow">\n          <span className="fw-cutting-inline">')
  })
})

describe('owr-s5-gh-visual-2 — Scrap & rework (V11-P21)', () => {
  it('Pieces holds its name; the long headers wrap; bundle, operation, reason and lot wrap and the row grows', () => {
    const css = source('./scrap/scrap.css')
    expect(css).toMatch(/\.fw-scrap-cell\.fw-scrap-grow \{\n {2}padding-block: var\(--nds-space-4\);\n\}/)
    expect(css).toMatch(/\.fw-scrap-wrap,\n\.fw-scrap-grow > \.fw-scrap-sub \{\n {2}white-space: normal;\n {2}overflow-wrap: break-word;\n\}/)
    const view = source('./scrap/view/ScrapView.tsx')
    expect(columnLine(view, 'pieces')).toContain('minWidth: 90')
    expect(columnLine(view, 'kind')).toContain('minWidth: 120')
    expect(columnLine(view, 'operation')).toContain('minWidth: 105, flex: 0.9, wrapText: true, autoHeight: true')
    expect(columnLine(view, 'bundle')).toContain('wrapHeaderText: true, autoHeaderHeight: true, autoHeight: true')
    expect(columnLine(view, 'lot')).toContain('wrapHeaderText: true, autoHeaderHeight: true, wrapText: true, autoHeight: true')
    expect(columnLine(view, 'reason')).toContain('autoHeight: true')
    expect(view).toContain('<span className="fw-scrap-wrap" title={data.reasonCode}>')
  })
})

describe('owr-s5-gh-visual-2 — Hides (V12-P04)', () => {
  it('a tile with no area says its words alone, in both languages, for every tile', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, messagesFor(locale, ['warehouse-lots'])['warehouse-lots'] ?? {})
      for (const tile of HIDE_TILES) {
        const words = t(`hd.tileHintNone.${tile.id}`)
        expect(words, `${locale} ${tile.id}`).not.toContain('hd.tileHintNone')
        expect(words, `${locale} ${tile.id}`).not.toContain('—')
      }
    }
    expect(createTranslator('en', messagesFor('en', ['warehouse-lots'])['warehouse-lots'] ?? {})('hd.tileHintNone.quarantine')).toBe('Their lot waits for quality')
    const view = source('../warehouse/hides/list/view/HidesListView.tsx')
    expect(view).toContain("area === null ? t('hd.tileHint.unknown') : area === '—' ? t(`hd.tileHintNone.${tile.id}`) : t(`hd.tileHint.${tile.id}`, { area })")
  })

  it('the summary keeps each dot at the end of a line, never at the start of the next', () => {
    const view = source('../warehouse/hides/list/view/HidesListView.tsx')
    expect(view.match(/\{'\\u00a0· '\}/g)).toHaveLength(2)
  })
})
