import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** What a page leaves on the screen when it is printed, and what may never make an empty sheet. */
const css = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The rules of every `@media print` of a file, in one string. */
const onPaper = (text: string): string => {
  const found: string[] = []
  for (let at = text.indexOf('@media print'); at >= 0; at = text.indexOf('@media print', at + 1)) {
    let depth = 0
    let end = text.indexOf('{', at)
    do {
      if (text[end] === '{') depth += 1
      if (text[end] === '}') depth -= 1
      end += 1
    } while (depth > 0 && end < text.length)
    found.push(text.slice(at, end).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' '))
  }
  return found.join('\n')
}

describe('on paper', () => {
  it('no grey ground of the screen, and no Copy button under a code', () => {
    const base = css('./base.css')
    const paper = onPaper(base)
    // The ground is a rule of the screen alone, so no sheet of any page gets it.
    expect(base.replace(/\s+/g, ' ')).toContain('@media screen { body { background-color: var(--nds-bg); } }')
    expect(base.match(/--nds-bg\)/g)).toHaveLength(1)
    expect(onPaper(css('./office/office-shell.css'))).toMatch(/\.fw-office, [^{]*\{[^}]*background: none;/)
    expect(paper).toContain('.nds-qr button { display: none; }')
  })

  it("the driver's pack: each document on its own whole sheet at its real size, and nothing of the screen's gaps between them", () => {
    const file = css('../areas/warehouse/shipments/shipments.css')
    const paper = onPaper(file)
    expect(paper).toContain('.fw-sh-pack, .fw-sh-pack-document, .fw-sh-pack-pdf, .fw-sh-pack-pages { display: block; }')
    expect(paper).toContain('.fw-sh-pack-document { page: fw-pack-paper; }')
    expect(paper).toContain('.fw-sh-pack-page { width: min(210mm, var(--paper-width, 210mm)); max-width: none; max-height: 296.5mm; }')
    expect(file.replace(/\s+/g, ' ')).toContain('@page fw-pack-paper { size: A4 portrait; margin: 0; @bottom-right { content: none; } }')
  })

  it("the plant's calendar: a month is never cut in two", () => {
    expect(onPaper(css('../areas/planning/settings/print/print.css'))).toContain('.fw-psp .nds-cal-mini, .fw-psp-section { break-inside: avoid-page; }')
  })

  it('the card of protective gear: the line that says who printed it stands on the sheet of the last person', () => {
    expect(onPaper(css('../areas/plant/ppe/ppe.css'))).toContain('.fw-ppe-card:not(:has(~ .fw-ppe-card)) { break-after: auto; }')
  })
})
