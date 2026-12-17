import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'

/**
 * owr-s2-17 (look S2-5, Batch E; P/portal.js composeWin + v2.css:1269-1273, :832) — the New order window as the design: "The
 * date you want it" in Still open before anything is typed; ONE "Attach" and no drop box (a file dropped anywhere on the window joins); "ⓘ No line yet. …"; Send pressable before
 * the first word (a press says "Type a subject first. One word is enough."). Made-up data. Written, not run (the Owner's rule).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('S2-5 — Still open before the draft exists: "The date you want it"', () => {
  it('before the draft exists the window still lists "The date you want it" while no date is typed', () => {
    const page = read('./NewOrderPage.tsx')
    expect(page).toContain(": [{ id: 'date', label: dw.t('still.date'), what: null, rowId: null }]")
    expect(page).toContain(': header.requestedDate')
  })

})

describe('S2-5 — Files and Lines as the design', () => {
  it('ONE "Attach" for every file (an Excel or CSV file is a file of sizes); no drop box: the window takes the drop', () => {
    const view = read('../../../lib/order-draft/view/DraftWindow.tsx')
    expect(view).toContain("<div className={dragging ? 'fw-odw is-drop' : 'fw-odw'} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>")
    expect(view).toContain('attach(list, actions.onFiles)')
    expect(read('../../../lib/order-draft/order-draft.css')).toContain('.fw-odw.is-drop { outline: 3px dashed var(--nds-primary); outline-offset: -6px;')
    expect(CATALOGUE.en['order-draft']!['top.attach']).toBe('Attach')
    expect(CATALOGUE.it['order-draft']!['top.attach']).toBe('Allega')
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
