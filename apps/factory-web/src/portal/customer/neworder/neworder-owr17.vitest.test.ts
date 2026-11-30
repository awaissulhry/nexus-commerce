import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { StillOpen } from '../../../lib/order-draft/view/StillOpen'

/**
 * owr-s2-17 (look S2-5, Batch E; P/portal.js composeWin + v2.css:1269-1273, :832) — the New order window as the design: ONE side panel
 * with lines between its parts and small capital heads; "The date you want it" in Still open before anything is typed; the three file
 * kinds as outlined buttons and no drop box (a file dropped anywhere on the window joins); "ⓘ No line yet. …"; Send pressable before
 * the first word (a press says "Type a subject first. One word is enough."). Made-up data. Written, not run (the Owner's rule).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('S2-5 — the New order window’s side: ONE panel, capital heads, "The date you want it"', () => {
  // owr-s2-28 (pin moved, look round 3 S2-5): the panel is no card — it IS the window's side column on its right edge (order-draft.css).
  it('the three parts sit in ONE panel, a line between them; the heads are small capital labels', () => {
    const view = read('../../../lib/order-draft/view/DraftWindow.tsx')
    expect(view).toContain('<div className="fw-odw-panel">')
    expect(view.match(/className="fw-odw-panel"/g)?.length).toBe(1)
    expect(view).not.toContain('<Card padded className="fw-odw-panel">')
    expect(view).toContain('look="window" subjectNeeded={!model.header.subject.trim() && !model.header.note.trim()} bare />')
    expect(view).toContain('<h3 id="odw-next" className="fw-odw-cap">')
    const css = read('../../../lib/order-draft/order-draft.css')
    expect(css).toContain('.fw-odw-panel > * + * { border-top: 1px solid var(--nds-border-subtle); padding-top: var(--nds-space-14); }')
    expect(css).toContain('text-transform: uppercase; letter-spacing: 0.04em;')
  })

  it('a bare Still open draws no card of its own and its head is the capital label; "A subject — one word is enough" then "The date you want it"', () => {
    const entries = [{ id: 'date', label: 'The date you want it', what: null, rowId: null }]
    const bare = render(createElement(StillOpen, { entries, openCount: 1, noProducts: true, look: 'window', subjectNeeded: true, bare: true }))
    expect(bare).not.toContain('nds-card')
    expect(bare).toContain('class="fw-odw-cap"')
    const text = textOf(bare)
    expect(text.indexOf('A subject')).toBeLessThan(text.indexOf('The date you want it'))
    expect(text).toMatch(/Still open\s*2/)
    const card = render(createElement(StillOpen, { entries, openCount: 1, noProducts: true, look: 'window' }))
    expect(card).toContain('nds-card')
  })

  it('before the draft exists the window still lists "The date you want it" while no date is typed', () => {
    const page = read('./NewOrderPage.tsx')
    expect(page).toContain(": [{ id: 'date', label: dw.t('still.date'), what: null, rowId: null }]")
    expect(page).toContain(': header.requestedDate')
  })

  it('"No line: sent as a message" (en) and its Italian', () => {
    expect(CATALOGUE.en['order-draft']!['window.summaryNone']).toBe('No line: sent as a message')
    expect(CATALOGUE.it['order-draft']!['window.summaryNone']).toBe('Nessuna riga: inviato come messaggio')
  })
})

describe('S2-5 — Files and Lines as the design', () => {
  it('A mockup · A size file · Another file as outlined buttons; no drop box in the window (the window takes the drop)', () => {
    const view = read('../../../lib/order-draft/view/DraftWindow.tsx')
    expect(view).toContain('<Button size="sm" variant="secondary" heldReason={model.files.addHeld} onClick={() => inputs.current[kind.part]?.click()}>')
    expect(view).toContain('logo drop={false} />')
    expect(view).toContain("<div className={dragging ? 'fw-odw is-drop' : 'fw-odw'} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>")
    expect(view).toContain("if (list.length > 0) actions.onFiles?.('REFERENCE', list)")
    const files = read('../../../lib/order-draft/view/files.tsx')
    expect(files).toContain(') : !drop ? null : (')
    expect(read('../../../lib/order-draft/order-draft.css')).toContain('.fw-odw.is-drop { outline: 3px dashed var(--nds-primary); outline-offset: -6px;')
    // the hint stays true: "Drop a file on this window, or attach one."
    expect(CATALOGUE.en['order-draft']!['window.filesHint']).toBe('Drop a file on this window, or attach one.')
  })

  it('"ⓘ No line yet. …" — the info mark before the words', () => {
    const table = read('../../../lib/order-lines/view/OrderLinesTable.tsx')
    expect(table).toContain('<p className="fw-ol-quiet fw-ol-none">')
    expect(table).toContain("<Info size={14} aria-hidden /> {t('empty')}")
  })
})

describe('S2-5 — Send pressable before the first word', () => {
  it('no held Send before the draft exists; a press says the design’s words and puts the cursor in the Subject', () => {
    const page = read('./NewOrderPage.tsx')
    expect(page).toContain('sendHeld: request ? sendWords : null,')
    expect(page).toContain("setNoSendSaid(dw.t('window.sendFirst'))")
    expect(page).toContain("document.getElementById('od-subject')?.focus()")
    expect(CATALOGUE.en['order-draft']!['window.sendFirst']).toBe('Type a subject first. One word is enough.')
    expect(CATALOGUE.it['order-draft']!['window.sendFirst']).toBe('Scrivete prima un oggetto. Basta una parola.')
  })
})
