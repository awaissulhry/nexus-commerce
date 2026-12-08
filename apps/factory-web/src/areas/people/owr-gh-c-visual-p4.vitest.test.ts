import { readFileSync } from 'node:fs'
import type { ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { renderView } from '../../lib/record-thread/parts/testing'
import { designScreen as staffScreen } from './employees/print/fixtures'
import type { StaffPrintModel } from './employees/print/view/StaffPrintView'
import { designScreen as matrixScreen } from './skills/print/fixtures'
import type { MatrixPrintModel } from './skills/print/view/MatrixPrintView'

/**
 * owr-gh-c-visual-p4 (glitch hunt V05-P11, V05-P25): the People print tables on a phone. The staff list stacks (each person a block,
 * each cell after its column's name, as the DS SummaryTable's `stackOnPhone`); the skills matrix keeps its columns and scrolls sideways
 * with the design's hint. Paper keeps both tables as they were.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const caseOf = <M,>(screen: { cases: readonly { id: string; model: unknown }[] }, id: string): M => {
  const found = screen.cases.find((entry) => entry.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return (typeof found.model === 'function' ? (found.model as (locale: string) => M)('en') : found.model) as M
}

describe('V05-P11 the staff list on a phone: each person a block, never 14 columns cut at the edge', () => {
  const html = renderView(staffScreen.view as ComponentType<{ model: StaffPrintModel }>, caseOf<StaffPrintModel>(staffScreen, 'list'))

  it('every cell names its column (data-label), in the order of the heads', () => {
    expect(html).toContain('class="fw-pp-table fw-pp-table-stack"')
    const heads = [...html.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((match) => match[1])
    const firstRow = html.slice(html.indexOf('<tbody>'), html.indexOf('</tr>', html.indexOf('<tbody>')))
    const labels = [...firstRow.matchAll(/data-label="([^"]*)"/g)].map((match) => match[1])
    expect(heads).toHaveLength(14)
    expect(labels).toEqual(heads)
    expect(html.match(/<td(?![^>]*data-label)/g)).toBeNull()
  })

  it('the screen of a phone only: paper keeps the table', () => {
    const css = source('./_shared/people.css')
    expect(css).toMatch(/@media screen and \(max-width: 760px\) \{\s*\.fw-pp-table-stack,/)
    expect(css).toMatch(/\.fw-pp-table-stack td::before \{\s*content: attr\(data-label\);\s*content: attr\(data-label\) \/ '';/)
    expect(css).not.toMatch(/@media print[^@]*fw-pp-table-stack/)
  })
})

describe('V05-P25 the skills matrix on a phone: it scrolls sideways and says there is more', () => {
  const html = renderView(matrixScreen.view as ComponentType<{ model: MatrixPrintModel }>, caseOf<MatrixPrintModel>(matrixScreen, 'sheet'))

  it('the matrix frame sits in the sideways-scroll hint (soft edge and "›")', () => {
    const hint = html.indexOf('class="fw-shint fw-sk-print-hint"')
    expect(hint).toBeGreaterThan(0)
    expect(html.indexOf('class="fw-sk-print-frame"')).toBeGreaterThan(hint)
    expect(html).toContain('class="fw-shint-more"')
  })

  it('paper shows the whole matrix and no hint', () => {
    expect(source('./skills/skills.css')).toMatch(/@media print \{[\s\S]*\.fw-sk-print-hint \.fw-shint-edge,\s*\.fw-sk-print-hint \.fw-shint-more \{\s*display: none;/)
  })
})
