import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render } from '../../lib/record-thread/parts/testing'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { designScreen as declarationScreen } from './declarations/record/fixtures'
import { designScreen as labelScreen } from './labels/record/fixtures'

/**
 * owr-gh-s2-nl-compliance (glitch hunt 2026-12-07, lead 43's visual review of BASE's crawler shots; the rows with lane
 * "none (compliance)", plan-S2-nolane.md row nl-compliance). What the shots showed on the compliance pages, at 1440 and 390 px:
 *   V04-P19 Rules & markets at 390 — four of the seven tabs off the right edge with no "›" (the strip did not scroll).
 *   V04-P27 Tests & substances — a Material cell of 3 lines (code + "PPE component" chip, the name) in a 2-line row; the name and
 *           "Lab report on th…" cut.
 *   V04-P02 Certificates — "EN 17092 garment · class A⁄": class AA and A looked the same.
 *   V04-P09 Labels & marking — "Cannot print fo" (the markets hidden), the "Proof waiting appro" chip, the header "Langua…".
 *   V04-P20 Sourcing & claims — "233 days left · 28/07/2(": the date lost its year.
 *   V04-P04 Declarations — Kind "User inform…" beside the Style column's empty room.
 *   V04-P05 a declaration — the standard "EN 1621-" / "1:2012" broken at its hyphen.
 *   V04-P10 a label — the band said "PPE garment label" on a Fibre & care label.
 *   V04-P22 the status board on paper — "What blocks" in a third of the width, 4 lines beside an empty gap.
 *   V04-P01/P17/P21 the readiness and report tiles — "Lots in stock without Cr" / "VI evidence" (the unit split).
 * No DOM here (environment node): widths and props are pinned in the source; the band and the declaration's standards are drawn.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[] }))
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      return createElement(actual.RecordFrame, props)
    },
  }
})
// As record-bands.vitest.test.ts: the record frames read the office shell's band slot as it is now.
vi.mock('../../shell/office/band-slot', async (original) => {
  const actual = await original<typeof import('../../shell/office/band-slot')>()
  const slot = { element: null, claim: () => () => undefined }
  return { ...actual, useBandSlot: () => slot }
})

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column between two markers: `colId: 'x' … minWidth: n` or `column('x', … minWidth: n`. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const start = text.indexOf(from)
  const block = text.slice(start, text.indexOf(to, start) + to.length)
  return Object.fromEntries([...block.matchAll(/(?:colId: '|column\(')([a-zA-Z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const sum = (widths: Record<string, number>): number => Object.values(widths).reduce((total, width) => total + width, 0)
/** The table's card at 1440 px: 1,312 px between its outer borders, less its two 1 px borders and the 43 px box column. */
const ROOM_1440 = 1312 - 2 - 43
/** N12: the row's ⋯ is the design system's `actionsColumn` (pinned right, it fits its own button): 56 px at first paint, a 28 px button + 2 × 14 px cell padding (`actionsColumnWidth`, packages/ui). */
const ACTIONS_MENU = 56
const NBSP = ' '

interface Screen {
  readonly view: ComponentType<{ model: never }>
  readonly cases: readonly { readonly id: string; readonly model: unknown }[]
}
const caseOf = (screen: unknown, id: string): unknown => {
  const found = (screen as Screen).cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found.model
}
const draw = (screen: unknown, model: unknown, lang: 'en' | 'it' = 'en'): { html: string; band: RecordBand } => {
  seen.bands.length = 0
  const html = render(createElement((screen as Screen).view, { model: model as never }), lang)
  return { html, band: seen.bands.at(-1) as RecordBand }
}

describe('owr-gh-s2-nl-compliance — tables whose cells keep what they say', () => {
  it('Tests & substances: Material and Evidence wrap and the row grows (AG autoHeight), never a third line cut by the row line', () => {
    const view = source('./tests/view/LotsView.tsx')
    expect(view).toContain("{ ...column('material', t('list.col.material'), MaterialCell, { flex: 2, minWidth: 200 }), wrapText: true, autoHeight: true },")
    expect(view).toMatch(/\{ colId: 'evidence', headerName: t\('list\.col\.evidence'\), sortable: false, flex: 1\.1, minWidth: 140, wrapText: true, autoHeight: true, valueGetter:/)
    // No width grew: the owner's lab-cost table keeps the columns it had.
    expect(view).toContain('actionsColumn<Lot>({ items: rowItems, ')
    expect(minWidths(view, "column('lot'", 'actionsColumn<Lot>(')).toEqual({ lot: 150, material: 200, crVi: 190, evidence: 140, tested: 110, status: 130, hold: 160 })
  })

  it('Certificates: "Standard · kind · class" holds "EN 17092 garment · class AAA" (AA and A no longer look the same)', () => {
    const widths = minWidths(source('./certificates/view/CertificatesListView.tsx'), "column('number'", 'actionsColumn<Certificate>(')
    expect(widths.standard).toBe(212)
    expect(widths.standard).toBeGreaterThanOrEqual(181 + 28)
  })

  it('Labels & marking: the markets it cannot print for wrap, the header and the proof chip fit, the columns stay in the card', () => {
    const view = source('./labels/view/LabelsListView.tsx')
    expect(view).toContain("{ ...column('languages', t('list.col.languages'), LanguagesCell, { flex: 0.8, minWidth: 140 }), wrapText: true, autoHeight: true },")
    expect(view).toContain('actionsColumn<LabelTemplate>({ items: rowItems, ')
    const widths = minWidths(view, "column('label'", 'actionsColumn<LabelTemplate>(')
    expect(widths.checks).toBe(165)
    expect(Object.keys(widths)).toEqual(['label', 'kind', 'style', 'languages', 'maker', 'status', 'size', 'checks'])
    expect(sum(widths) + ACTIONS_MENU).toBeLessThanOrEqual(ROOM_1440)
  })

  it('Sourcing & claims: "Valid to" keeps the year; a longer line wraps; the columns stay in the card', () => {
    const view = source('./sourcing/view/ClaimsSection.tsx')
    expect(view).toMatch(/\{ colId: 'validUntil', headerName: t\('claims\.col\.validUntil'\), minWidth: 210, flex: 1, wrapText: true, autoHeight: true,/)
    const widths = minWidths(view, "{ colId: 'code'", "t('claims.notUsed')")
    expect(Object.keys(widths)).toEqual(['code', 'wording', 'scope', 'evidence', 'validUntil', 'approver', 'state', 'uses'])
    expect(sum(widths)).toBeLessThanOrEqual(ROOM_1440)
    // "233 days left · 28/07/2027" (en) and "233 giorni rimasti · 28/07/2027" (it), ~5.75 px a letter, + 2 × 14 px padding.
    for (const lang of ['en', 'it'] as const) {
      const line = at(words(lang, 'compliance-sourcing'), 'validity.left_other').replace('{count}', '233').replace('{date}', '28/07/2027')
      expect(Math.ceil(line.length * 5.75) + 28, lang).toBeLessThanOrEqual(widths.validUntil!)
    }
  })

  it('Declarations: the language grid\'s Kind holds "User information"', () => {
    expect(source('./declarations/view/DeclarationsView.tsx')).toMatch(/\{ colId: 'kind', headerName: t\('coverage\.col\.kind'\), minWidth: 150, flex: 0\.7,/)
  })
})

describe('owr-gh-s2-nl-compliance — tabs, words and paper', () => {
  it('Rules & markets: the seven tabs scroll with the fade and the arrows at 390', () => {
    expect(source('./settings/view/RulesMarketsView.tsx')).toMatch(/active=\{tab\}\n {8}overflow="scroll"\n {6}\/>/)
  })

  it('the readiness and report tiles keep "Cr VI" on one line (a no-break space), en and it', () => {
    expect(at(words('en', 'compliance-status'), 'tile.lotsWithoutCrVi')).toBe(`Lots in stock without Cr${NBSP}VI evidence`)
    expect(at(words('it', 'compliance-status'), 'tile.lotsWithoutCrVi')).toBe(`Lotti a magazzino senza prova Cr${NBSP}VI`)
    expect(at(words('en', 'compliance-reports'), 'kpi.crViLots')).toBe(`Lots used with Cr${NBSP}VI evidence`)
    expect(at(words('it', 'compliance-reports'), 'kpi.crViLots')).toBe(`Lotti usati con prova cromo${NBSP}VI`)
  })

  it('the status board on paper: "What blocks" takes the room the state and who clears it do not need', () => {
    expect(source('./status/print/view/StatusPrintView.tsx')).toMatch(/columns=\{\[t\('all\.col\.severity'\), t\('all\.col\.line'\), t\('all\.col\.who'\)\]\}\n[^\n]*\n[^\n]*\n {16}widths=\{\['16%', undefined, '20%'\]\}/)
  })
})

describe('owr-gh-s2-nl-compliance — drawn', () => {
  it('a declaration\'s standards: each number whole, the line breaks only after a comma', () => {
    type SignedCase = { readonly model: { readonly read: { readonly value: { readonly row: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown>
    const signed = caseOf(declarationScreen, 'signed') as SignedCase
    const value = signed.model.read.value
    const two = { ...signed, model: { ...signed.model, read: { ...signed.model.read, value: { ...value, row: { ...value.row, standards: ['EN 17092-3:2020', 'EN 1621-1:2012'] } } } } }
    const { html } = draw(declarationScreen, two)
    expect(html).toContain('<span class="fw-decl-keep">EN 17092-3:2020</span>, <span class="fw-decl-keep">EN 1621-1:2012</span>')
    expect(source('./declarations/declarations.css')).toMatch(/\.fw-decl-keep \{\n {2}white-space: nowrap;\n\}/)
  })

  it('a label\'s band names its own kind: "Fibre & care" on a fibre-and-care label, "PPE garment label" on a PPE one (en, it)', () => {
    type LabelCase = { readonly detail: { readonly value: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown>
    const active = caseOf(labelScreen, 'active') as LabelCase
    const care = { ...active, detail: { ...active.detail, value: { ...active.detail.value, kind: 'FIBRE_CARE' } } }
    for (const lang of ['en', 'it'] as const) {
      expect(draw(labelScreen, care, lang).band.ref, lang).toBe(at(words(lang, 'compliance-labels-depth'), 'kind.FIBRE_CARE'))
      expect(draw(labelScreen, active, lang).band.ref, lang).toBe(at(words(lang, 'labels'), 'record.kind'))
    }
  })
})
