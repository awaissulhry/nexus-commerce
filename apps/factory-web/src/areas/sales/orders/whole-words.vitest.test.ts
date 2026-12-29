import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Words stand whole at every width, with long names: a state goes on below inside its own colour, a name breaks between its words, and what stands
 * beside it makes room. Measured in a browser from 360 to 1470 px; here the rules that did it are held.
 */
const css = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** What the first rule with this selector says. */
const rule = (sheet: string, selector: string): string => {
  const at = sheet.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return sheet.slice(at, sheet.indexOf('}', at))
}

describe('words that stand whole', () => {
  it('a line of an order: the state and what to do with it take two lines, on a phone both stand under the name', () => {
    const sheet = css('../../../lib/lines-grid/lines-grid.css')
    expect(rule(sheet, '.fw-lg-state')).toContain('flex-wrap: wrap;')
    expect(rule(sheet, '.fw-lg-cardchip')).toMatch(/flex: 1 1 100%;[\s\S]*order: 1;/)
    expect(rule(sheet, '.fw-lg-card :is(.fw-lg-celltext, .fw-lg-cellsub)')).toContain('white-space: normal;')
  })
  it('a state in a section goes on below, and a row of marks takes another line', () => {
    expect(rule(css('../../../lib/record-sections/record-sections.css'), '.fw-pt :is(.nds-pill, .nds-tag):not(.is-truncated)')).toMatch(/max-width: 100%; white-space: normal;/)
    expect(rule(css('./record/view/lines/lines.css'), '.fw-lt-quiet')).toContain('flex-wrap: wrap;')
  })
  it('the facts take the room of their own list, and the rows of a section ask the section: no card of the overview is around them', () => {
    const facts = css('./record/view/overview/flow-parts.css')
    expect(rule(facts, '.fw-flow-kv')).toContain('minmax(min(170px, 50% - var(--nds-space-18) / 2), 1fr)')
    expect(facts).not.toMatch(/@container[^{]*\{\s*\.fw-flow-kv \{/)
    expect(css('../../../lib/record-overview/record-overview.css')).toMatch(/@container sec \(max-width: 479px\) \{\s*\.fw-so-ov-row \{/)
  })
  it('the last change of "Review and save" has its label before its value, as the others have', () => {
    const sheet = css('./record/view/lines/review-save.css')
    const phone = sheet.slice(sheet.indexOf('display: block;'))
    expect(phone).not.toContain('tr:last-child td')
    expect(sheet).toContain('.fw-lt-review-tbl td[data-l]::before {')
  })
  it('a long name on the board, in the title of a customer’s sheet and in the log of changes breaks between its words', () => {
    for (const [path, selector] of [
      ['./orders.css', '.fw-so-card-customer'],
      ['./list/sheet/sheet.css', '.fw-sheet-title'],
      ['../../../lib/change-log/change-log.css', '.fw-clog-who'],
      ['../../../lib/orders-sheet/view/office-cards.css', '.fw-oc-tile-l'],
    ] as const) {
      const said = rule(css(path), selector)
      expect(said, selector).toContain('overflow-wrap: break-word;')
      expect(said, selector).not.toMatch(/nowrap|ellipsis/)
    }
  })
})
