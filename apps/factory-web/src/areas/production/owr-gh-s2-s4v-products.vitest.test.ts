import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { designScreen } from './teams/fixtures'
import { TeamsBoardView } from './teams/view/TeamsBoardView'

/**
 * owr-gh-s2-s4v-products (glitch hunt 2026-12-07, the closure audit's OPEN rows of S4's products and production pages, given to S2).
 * What the shots showed (1440 and 390 px) and what changed:
 *   V11-P23#1 Teams, "All sites" — the green answer band held only its icon: the band now asks for the site (words + site buttons).
 *   V10-P02#2 Changes — "From the floor (n…": a floor request with no number wraps to two lines.
 *   V10-P03#1 / V10-P04#1 a change order / request — the Priority chip stretched across its field: it keeps its own width.
 *   V10-P06#3 Materials — "Kind · sour…", "Standard c…": both 150, the room from Default supplier and Evidence.
 *   V10-P09#1 / #2 an operation — a read field's hint wraps; the machine hint's own "…" read as a cut: new words.
 *   V10-P11#3 an option group — the grid's 150 px auto-height body left an empty block under one option.
 *   V10-P17#1 a size scale at 390 — the actions stacked on two lines, the lock under "10", no Actions header.
 *   V10-P20#1 the tech pack check — the Check button sat on the hint line, not level with the code box.
 *   V11-P14#2 Work instructions — "Styles where u…".   V11-P16#2 Labour — "Work order / bundl…".
 *   V11-P18#1 Overview — "2 waiting in" / "all".   V11-P19#1 Reports — "Hide" / "s".   V11-P20#2 the report print — "(A1) (Line)".
 *   V11-P22#1 Floor rules — a ~200 px empty band; #2 at 390 the Basis select hid "(RSU or RSA)".
 *   V11-P24#3 Work orders — "Batch SEED-BT-0…" on several rows (and "PROTO-WO-0103-" clipped).
 * No DOM here (environment node): widths and classes are pinned in the source, the teams band is drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column def in `text` between two markers. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const block = text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([A-Za-z.]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const sum = (widths: Record<string, number>, leave: readonly string[] = []): number => Object.entries(widths).reduce((total, [id, width]) => (leave.includes(id) ? total : total + width), 0)

describe('owr-gh-s2-s4v-products — Teams: the answer band is never only its icon (V11-P23#1)', () => {
  const model = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
  const band = (html: string): string => html.slice(html.indexOf('fw-fs-ans '), html.indexOf('fw-fs-ans-c'))

  it('"All sites" with several sites: the band asks for the site — its words and a button a site; no second row below', () => {
    const html = render(createElement(TeamsBoardView, { model: model('site') }))
    expect(band(html)).toContain('class="fw-fs-ans-p fw-tm-sites"')
    expect(textOf(band(html))).toContain('Teams work on one site. Choose the site:')
    expect(textOf(band(html))).toContain('Site A1')
    expect(textOf(band(html))).toContain('Site B2')
    expect(html.match(/fw-tm-sites/g)).toHaveLength(1)
    expect(html).not.toContain('<p class="fw-fs-ans-p" role="status"></p>')
    expect(textOf(band(render(createElement(TeamsBoardView, { model: model('site') }), 'it')))).not.toMatch(/\bsite\.choose\b/)
  })

  it('reading: a skeleton line in the band; ready: the counts as before', () => {
    expect(band(render(createElement(TeamsBoardView, { model: model('reading') })))).toContain('nds-skeleton')
    expect(textOf(band(render(createElement(TeamsBoardView, { model: model('manager') }))))).toMatch(/3 teams\s*· 4 orders with a team/)
  })
})

describe('owr-gh-s2-s4v-products — Products', () => {
  it('Changes: a floor request with no number wraps to two lines (V10-P02#2)', () => {
    expect(source('../products/changes/view/ChangesListView.tsx')).toContain("<Link className={`fw-chg-link fw-chg-code${data.number ? '' : ' fw-chg-wrap'}`} href={hrefOf(model.prefix, data)}>")
    expect(source('../products/changes/changes.css')).toMatch(/\.fw-chg-cell > \.fw-chg-wrap \{\n {2}display: -webkit-box;\n {2}-webkit-box-orient: vertical;\n {2}-webkit-line-clamp: 2;\n {2}white-space: normal;\n\}/)
  })

  it('a change order and a change request: the read-only Priority chip keeps its own width in its field (V10-P03#1, V10-P04#1)', () => {
    expect(source('../products/changes/parts.tsx')).toContain("fit ? 'fw-chg-fit' : ''")
    expect(source('../products/changes/record/view/OrderTabs.tsx')).toContain('<PriorityTag priority={order.priority} fit />')
    expect(source('../products/changes/record/view/RequestTabs.tsx')).toContain('<PriorityTag priority={request.priority} fit />')
    expect(source('../products/changes/changes.css')).toMatch(/\.fw-chg-fit \{\n {2}align-self: flex-start;\n\}/)
  })

  // N12 (Owner 2026-12-17): the ⋯ is the design system's actionsColumn now — it sizes itself, so its old 72 px left the sum (1,288 − 72).
  it('Materials: "Kind · sourcing" and "Standard cost" have room; without the cost column the data columns sum to 1,216 beside the ⋯ (V10-P06#3)', () => {
    const view = source('../products/materials/view/MaterialsListView.tsx')
    const widths = minWidths(view, "{ colId: 'code'", 'actionsColumn<MaterialRow>({')
    expect(widths).toMatchObject({ kind: 150, cost: 150, supplier: 160, compliance: 140 })
    expect(sum(widths, ['cost'])).toBe(1216)
  })

  it('an operation: a read field\'s hint wraps; the machine hint is a whole sentence, no "…" read as a cut (V10-P09#1, #2)', () => {
    expect(source('../products/library/parts.tsx')).toContain('{hint && <span className="fw-lib-sub fw-lib-readfield-hint">{hint}</span>}')
    expect(source('../products/library/library.css')).toMatch(/\.fw-lib-sub\.fw-lib-readfield-hint \{\n {2}overflow: visible;\n {2}white-space: normal;/)
    expect(at(words('en', 'library'), 'operation.machineHint')).toBe('Like flat-bed, post-bed, twin-needle or press.')
    expect(at(words('it', 'library'), 'operation.machineHint')).toBe('Ad esempio piana, a colonna, due aghi o pressa.')
  })

  it('an option group: its sheets are their rows\' height — no 150 px empty body under one option (V10-P11#3)', () => {
    const css = source('../products/options/options.css')
    expect(css).toMatch(/\.fw-opt-grid \.ag-root-wrapper \{\n {2}--ag-auto-height-min-body-height: 0px;\n\}/)
    expect(css).toMatch(/\.fw-opt-grid \.ag-layout-auto-height \.ag-grid-scrolling-rows \{\n {2}min-height: 0;\n\}/)
  })

  it('a size scale at 390: the Actions header stays, ↑ ↓ are icon buttons, the actions and the lock keep one line (V10-P17#1)', () => {
    const view = source('../products/sizes/record/view/ScaleRecordView.tsx')
    expect(view).toContain('<table className="fw-lib-measures fw-lib-sizes" aria-label={t(\'scale.sizes.title\')}>')
    expect(view).toContain("<th scope=\"col\">{t('scale.sizes.col.actions')}</th>")
    expect(view.match(/<Button size="sm" variant="quiet" className="icon" aria-label=\{t\('scale\.sizes\.(up|down)'/g)).toHaveLength(2)
    const css = source('../products/library/library.css')
    expect(css).toMatch(/\.fw-lib-sizes th\[scope='row'\] \.fw-lib-inline \{\n {2}flex-wrap: nowrap;\n\}/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{[\s\S]*\.fw-lib-sizes \.fw-lib-actions \{\n {4}flex-wrap: nowrap;\n {4}gap: var\(--nds-space-4\);\n {2}\}/)
  })

  it('the tech pack check: the Check button is level with the code box (V10-P20#1)', () => {
    expect(source('../products/styles/techpack/techpack.css')).toMatch(/\.fw-tp-scan-form \{\n {2}display: flex;\n {2}flex-wrap: wrap;\n {2}align-items: center;/)
  })
})

describe('owr-gh-s2-s4v-products — Production', () => {
  it('Work instructions: "Styles where used" has room; the sum stays 1,312 (V11-P14#2)', () => {
    const widths = minWidths(source('./instructions/view/InstructionsListView.tsx'), "{ colId: 'operation'", 'actionsColumn<InstructionRow>(')
    expect(widths).toMatchObject({ styles: 170, media: 105, seen: 115 })
    // N12 (Owner 2026-12-17): the ⋯ column's 72 px is the design system's actionsColumn now (it measures its own button).
    expect(sum(widths) + 72).toBe(1312)
  })

  it('Labour: the work column\'s header wraps to two lines and takes 10 px from Line (V11-P16#2)', () => {
    const view = source('./labour/view/QueueList.tsx')
    expect(view).toContain("{ colId: 'line', headerName: t('col.line'), minWidth: 100,")
    expect(view).toContain("{ colId: 'work', headerName: t('col.work'), minWidth: 180, flex: 1, wrapHeaderText: true, autoHeaderHeight: true,")
  })

  it('Overview: "2 waiting in all" stays on one line (V11-P18#1)', () => {
    expect(source('./overview/view/OverviewView.tsx')).toContain('<span className="nds-summary-sub fw-pov-nowrap">{t(\'ovw.requestsWaiting\', { count: row.requestsWaiting })}</span>')
    expect(source('./overview/overview.css')).toMatch(/\.fw-pov-nowrap \{\n {2}white-space: nowrap;\n\}/)
  })

  it('Reports, per hide lot: "Hides" has 12% of the table (V11-P19#1)', () => {
    expect(source('./reports/yield/view/YieldPanel.tsx')).toContain("widths={['20%', '18%', '12%', '14%', '22%', undefined]}")
  })

  it('the report print: the kind follows a "·", never a second bracket (V11-P20#2)', () => {
    const view = source('./reports/print/view/ReportPrintView.tsx')
    expect(view).toContain('<h2 className="fw-prr-h3">{`${title} · ${t(`kind.${lane.kind}`)}`}</h2>')
    expect(view).not.toContain('(${t(`kind.${lane.kind}`)})')
  })

  it('Floor rules: the right column spans two rows (no empty band); the basis names fit a phone select, en + it (V11-P22#1, #2)', () => {
    expect(source('./settings/floor-rules.css')).toMatch(/@media \(min-width: 1100px\) \{[\s\S]*?\.fw-fr-grid > \.fw-fr-stack \{\n {4}grid-row: span 2;\n {2}\}/)
    for (const lang of ['en', 'it'] as const) {
      const basis = words(lang, 'floor-rules')
      for (const kind of ['UNION_AGREEMENT', 'INL_AUTHORISATION', 'NOT_REQUIRED']) expect(at(basis, `fr.basis.${kind}`).length, `${lang} ${kind}`).toBeLessThanOrEqual(42)
    }
    expect(at(words('en', 'floor-rules'), 'fr.basis.UNION_AGREEMENT')).toBe('Union agreement (RSU or RSA)')
    expect(at(words('it', 'floor-rules'), 'fr.basis.UNION_AGREEMENT')).toBe('Accordo sindacale (RSU o RSA)')
    expect(at(words('en', 'floor-rules'), 'fr.basis.INL_AUTHORISATION')).toContain('(INL)')
    expect(at(words('it', 'floor-rules'), 'fr.basis.INL_AUTHORISATION')).toContain('(INL)')
  })

  it('Work orders: the number and its batch read whole — "PROTO-WO-0103-2", "Batch PROTO-BT-0103-2" (V11-P24#3)', () => {
    const widths = minWidths(source('./work-orders/view/WorkOrdersListView.tsx'), "{ colId: 'picture'", 'actionsColumn<WorkOrderRow>(')
    // ~8.2 px a character of the bold number, ~6.4 of the batch line, 2 × 14 px padding.
    expect(widths.number).toBe(165)
    expect(widths.number).toBeGreaterThanOrEqual(Math.ceil(21 * 6.4) + 28)
  })
})
