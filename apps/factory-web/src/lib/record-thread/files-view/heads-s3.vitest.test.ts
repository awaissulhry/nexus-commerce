import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { sectionMarkOf } from '../../../areas/sales/orders/record/marks'
import { saidStays } from '../../../portal/customer/orders/files-tab'
import { designScreen as portalOrder } from '../../../portal/customer/orders/record/fixtures'
import { FilesSaid } from '../../../portal/customer/orders/view/DocumentsTab'
import { Section } from '../../record-sections/Kit'
import { render, textOf } from '../parts/testing'
import { removedFilesOf } from './tiles'
import { OrderFilesBody } from './view/FilesView'

/**
 * s3-files (owner round 12-17, N31; pictures 14 and 16) — the Files tab's two card heads on both doors ("Waiting for files", "Files") in a
 * narrow room, the count in the office's head, the "Removed" fold's line, and the outcome of an act as a toast. Nothing is laid out here
 * (no browser): the rules are read as text, the marks from the drawn parts.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const css = read('./view/files-tiles.css').replace(/\/\*[\s\S]*?\*\//g, '')
const narrow = css.slice(css.indexOf('@container (max-width: 560px) {'), css.indexOf('\n}', css.indexOf('@container (max-width: 560px) {')))
const ruleOf = (text: string, selector: string): string => {
  const at = text.indexOf(`${selector} {`)
  return at < 0 ? '' : text.slice(at, text.indexOf('}', at) + 1)
}
const drawPortal = (id: string) => render(createElement(portalOrder.view, { model: portalOrder.cases.find((item) => item.id === id)!.model }))
const DOORS = [
  { door: 'office', side: '.fw-ft-heads .fw-pt-head.is-marked .fw-pt-head-r', title: '.fw-pt-head-t.is-marked .fw-pt-h2', each: ' > *' },
  { door: 'portal', side: '.fw-ft-heads .fw-pord-sec-acts', title: '.fw-pord-sec-h2', each: ' > :not(.fw-pord-sec-info)' },
]

describe('s3-files: the heads of "Waiting for files" and "Files" in a narrow room, one rule for both doors', () => {
  it('both tabs (and the Draft / Sent order\'s) carry the one class; the rule is the files list\'s, the two kits stay as they are', () => {
    expect(read('../../../areas/sales/orders/record/view/FilesTab.tsx')).toContain('<div className="fw-pt fw-of fw-ft-heads">')
    expect(read('../../../portal/customer/orders/view/DocumentsTab.tsx')).toContain('<div className="fw-pord-tab is-lm fw-ft-heads">')
    expect(read('../../../portal/customer/orders/view/RequestTabs.tsx').match(/fw-ft-heads/g)).toHaveLength(1)
    for (const kit of ['../../record-sections/record-sections.css', '../../../portal/customer/orders/view/sections.css']) expect(read(kit), kit).not.toContain('fw-ft-heads')
    // Only these two heads: every rule of the block starts from the class.
    for (const selector of narrow.split('\n').slice(1).flatMap((line) => line.split('{')[0]!.split(',')).map((part) => part.trim()).filter((part) => part.startsWith('.'))) expect(selector).toMatch(/^\.fw-ft-heads /)
  })

  it('the buttons: their own rows, two per row, the picture\'s door a row of its own, as high as the design\'s on a phone', () => {
    for (const { door, side, each } of DOORS) {
      expect(narrow, door).toContain(`${side}${each}`)
      expect(narrow, door).toContain(`${side} > .fw-ft-wide`)
    }
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-acts > :not(.fw-pord-sec-info)')).toContain('flex: 1 1 calc(50% - var(--nds-space-4));')
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-acts > .fw-ft-wide')).toContain('flex-basis: 100%;')
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-acts')).toContain('grid-column: 1 / -1; display: flex; flex-wrap: wrap;')
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-acts .nds-btn:not(.fw-pord-sec-info)')).toContain('min-height: 40px;')
    // The own row comes after the two-per-row rule of the same weight.
    expect(narrow.indexOf('.fw-pord-sec-acts > .fw-ft-wide')).toBeGreaterThan(narrow.indexOf('.fw-pord-sec-acts > :not(.fw-pord-sec-info) {'))
    const html = drawPortal('files')
    expect(html).toMatch(/<button type="button" class="nds-btn sm fw-ft-wide">(?:(?!<\/button>).)*The picture of the order…<\/button>/)
    expect(html.match(/fw-ft-wide/g)).toHaveLength(1)
    expect(read('../../../areas/sales/orders/record/view/FilesTab.tsx')).toContain('<Button key="picture" size="sm" variant={plain} className="fw-ft-wide"')
  })

  it('a title never breaks inside a word, and the ⓘ stays at the right of the first row', () => {
    for (const { door, title } of DOORS) expect(narrow, door).toContain(`.fw-ft-heads ${title}`)
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-h2')).toBe('.fw-ft-heads .fw-pord-sec-h2 { white-space: normal; overflow-wrap: normal; word-break: normal; }')
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-head')).toContain('grid-template-columns: auto minmax(0, max-content) 1fr;')
    expect(ruleOf(narrow, '.fw-ft-heads .fw-pord-sec-acts > .fw-pord-sec-info')).toContain('position: absolute; top: 15px;')
    expect(narrow).not.toMatch(/anywhere|break-all/)
  })
})

describe('s3-files: the counts and the Removed fold (picture 14)', () => {
  it('"Files 3" in the office\'s head as in the portal\'s: the number of the answer line; none at 0', () => {
    expect(read('../../../areas/sales/orders/record/view/FilesTab.tsx')).toContain("{...sectionMarkOf(zip, 'files', read?.total || null")
    const head = (count: number) => render(createElement(Section, { id: 'files', ...sectionMarkOf({}, 'files', count || null), title: 'Files', children: null }))
    expect(head(3)).toContain('<span class="fw-sec-n">3</span>')
    expect(head(0)).not.toContain('fw-sec-n')
    expect(drawPortal('files')).toContain('>Files</h2><span class="fw-pord-sec-n">3</span>')
  })

  it('the fold: its title, the count as the round chip, the hint at the right end; a phone hides the hint, Put back a row of its own', () => {
    const removed = { files: removedFilesOf([{ id: 'old', name: 'Old sizes.xlsx', contentType: 'application/pdf', sizeBytes: 900, status: 'REMOVED', removedAt: '2026-12-10T09:00:00Z', removedBy: { side: 'CUSTOMER' as const, name: 'Ada Seed' }, canPutBack: true }]), problem: false }
    const html = render(createElement(OrderFilesBody, { model: { read: { order: { id: 'so-seed-0002', number: 'SEED-SO-0002' }, groups: [], total: 0, truncated: false }, problem: null, selected: [], canShare: false, removed }, party: null }))
    expect(html).toContain('<span>Removed</span> <span class="fw-ft-n">1</span><span class="fw-ft-removed-hint">A removed file stays here and can come back</span>')
    expect(ruleOf(css, '.fw-ft-n')).toMatch(/min-width: 20px;.*border-radius: var\(--nds-radius-pill\); background: var\(--nds-surface-sunken\);/)
    expect(ruleOf(css, '.fw-ft-removed > .nds-disclosure-summary > span')).toContain('flex: 1 1 auto;')
    expect(ruleOf(css, '.fw-ft-removed-hint')).toContain('margin-left: auto;')
    const phone = css.slice(css.lastIndexOf('@container ft (max-width: 640px) {'))
    expect(phone).toContain('.fw-ft-removed-hint { display: none; }')
    expect(phone).toContain('.fw-ft-removed-row > :is(.nds-btn, .nds-tooltip) { flex: 1 1 100%; }')
  })
})

describe('s3-files: "The file is on the order." is a short message, not a line that stays', () => {
  it('what worked leaves no line; what failed stays as a line until the next act', () => {
    expect(['add.done', 'ask.done', 'ask.cancelled', 'ask.accepted', 'ask.againDone'].filter(saidStays)).toEqual([])
    expect(['add.failed', 'add.waits', 'zipFailed', 'ask.cancelFailed', 'ask.acceptFailed'].every(saidStays)).toBe(true)
    expect(render(createElement(FilesSaid, { said: 'add.done' }))).toBe('')
    expect(render(createElement(FilesSaid, { said: null }))).toBe('')
    const failed = render(createElement(FilesSaid, { said: 'add.failed' }))
    expect(failed).toContain('role="status"')
    expect(textOf(failed)).toBe('The file was not added. Try again in a moment.')
  })

  it('said once: the outcome is forgotten after the toast, and a Remove already said is not said again when the tab is opened again', () => {
    const tab = read('../../../portal/customer/orders/view/DocumentsTab.tsx')
    expect(tab).toContain("toast(page(`filesTab.${worked}`), 'success', { duration: 4000 })\n      onSaid?.()")
    expect(read('../../../portal/customer/orders/files-tab.ts')).toContain('onFilesSaid: () => setSaid(null),')
    for (const view of ['DocumentsTab', 'RequestTabs']) expect(read(`../../../portal/customer/orders/view/${view}.tsx`), view).toContain('<FilesSaid said={acts?.said ?? null} added={acts?.addOutcome} onSaid={actions?.onFilesSaid} />')
    expect(read('./view/FilesView.tsx')).toContain('if (!undo || UNDO_SAID.has(undo)) return')
    // One place for both messages: the tab's and the list's.
    for (const view of ['DocumentsTab', 'RequestOrderView']) expect(read(`../../../portal/customer/orders/view/${view}.tsx`), view).toContain('<FilesToasts>')
  })
})
