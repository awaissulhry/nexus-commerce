import { describe, expect, it } from 'vitest'
import { designProblems, readyDesign, type PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { addColumn, addThing, changeSheet, changeThing, columnLetter, fitsEveryPaper, historyOf, mayLand, moveColumn, moveThing, nudgeThing, ownColumnKey, paysInWords, placeOf, pullEdge, putIn, redone, refusedWords, saysOf, sheetOf, shownRows, shownWords, spanThing, startAgain, stepped, takeColumn, takeOff, toolHeld, typedWords, undone, unsaidOn, usualPlace, valuesFor, widthColumn } from './model'
import { columnAt, landingAt, type PaperBoxes } from './pull'

/** The designer's acts: every one gives a design the server takes, nothing covers anything, nothing the law wants goes. */
const CLEAR = readyDesign('CLEAR')
const rows = (design: PaperDesign, part: 'top' | 'after' | 'foot' = 'top') => shownRows(design, part, 'INVOICE').map((row) => row.cells.map((cell) => `${cell.thing.id}@${cell.at}+${cell.span}`).join(' '))
const ok = (design: PaperDesign): PaperDesign => {
  expect(designProblems(design)).toEqual([])
  return design
}

describe('pulling', () => {
  it('to the middle of its own row, beside others in another, or to a row of its own', () => {
    expect(rows(CLEAR)).toEqual(['logo@0+6 title@6+6', 'company@0+6', 'party@0+6 places@6+6', 'facts@0+12'])
    const beside = ok(moveThing(CLEAR, 'INVOICE', 'company', { part: 'top', rowId: 'to', at: 0 }).design)
    expect(rows(beside)).toEqual(['logo@0+6 title@6+6', 'company@0+4 party@4+4 places@8+4', 'facts@0+12'])
    const own = ok(moveThing(CLEAR, 'INVOICE', 'logo', { part: 'top', index: 4 }).design)
    expect(rows(own)).toEqual(['title@6+6', 'company@0+6', 'party@0+6 places@6+6', 'facts@0+12', 'logo@0+6'])
    // Beside itself is where it stands.
    expect(moveThing(CLEAR, 'INVOICE', 'company', { part: 'top', index: 2 }).design).toBe(CLEAR)
  })
  it('never where it may not stand: the total stays under the lines, the page number in the foot', () => {
    expect(moveThing(CLEAR, 'INVOICE', 'totals', { part: 'top', index: 0 }).design).toBe(CLEAR)
    expect(moveThing(CLEAR, 'INVOICE', 'page', { part: 'after', index: 0 }).design).toBe(CLEAR)
    expect(moveThing(CLEAR, 'INVOICE', 'pay', { part: 'after', rowId: 'fill', at: 0 }).design).toBe(CLEAR)
  })
  it('from under the lines to the top it stands on this paper alone; the other papers keep theirs', () => {
    const moved = moveThing(CLEAR, 'INVOICE', 'pay', { part: 'top', index: 4 })
    ok(moved.design)
    expect(placeOf(moved.design, 'INVOICE', moved.id)?.cell.thing.only).toEqual(['INVOICE'])
    expect(shownRows(moved.design, 'top', 'QUOTE').some((row) => row.cells.some((cell) => cell.thing.kind === 'pay'))).toBe(false)
  })
  it('with the keys: up, down, over the lines, and a change of places', () => {
    const swapped = ok(nudgeThing(CLEAR, 'INVOICE', 'logo', 'right').design)
    expect(rows(swapped)[0]).toBe('logo@6+6 title@0+6')
    const text = addThing(CLEAR, 'INVOICE', 'text', { part: 'top', index: 4 })!
    const under = nudgeThing(text.design, 'INVOICE', text.id, 'down')
    expect(placeOf(ok(under.design), 'INVOICE', under.id)?.part).toBe('after')
    const back = nudgeThing(under.design, 'INVOICE', under.id, 'up')
    expect(placeOf(ok(back.design), 'INVOICE', back.id)?.part).toBe('top')
  })
})

describe('bigger and smaller', () => {
  it('the others give room, down to what each needs to be read; alone it goes up to the full width', () => {
    expect(rows(ok(spanThing(CLEAR, 'INVOICE', 'logo', 12)))[0]).toBe('logo@0+9 title@9+3')
    expect(rows(ok(spanThing(CLEAR, 'INVOICE', 'company', 12)))[1]).toBe('company@0+12')
    expect(rows(ok(spanThing(CLEAR, 'INVOICE', 'logo', 3)))[0]).toBe('logo@0+3 title@6+6')
    // What the law wants is never made too small: not pushed, not pressed, not pulled.
    expect(rows(ok(spanThing(CLEAR, 'INVOICE', 'totals', 1)), 'after')[0]).toBe('pay@0+6 totals@6+5')
    expect(rows(ok(spanThing(CLEAR, 'INVOICE', 'pay', 12)), 'after')[0]).toBe('pay@0+7 totals@7+5')
    expect(sheetOf(ok(widthColumn(CLEAR, 'INVOICE', 'amount', 1)), 'INVOICE').columns.find((column) => column.key === 'amount')!.width).toBe(130)
    expect(sheetOf(ok(pullEdge(CLEAR, 'INVOICE', 'quantity', 900)), 'INVOICE').columns.find((column) => column.key === 'unitPrice')!.width).toBe(100)
    // Three things that need more than twelve steps never share a row.
    expect(mayLand(CLEAR, 'INVOICE', 'notices', { part: 'after', rowId: 'sum', at: 6 })).toBe(false)
  })
})

describe('taking off', () => {
  it('what a person put there goes, what the law wants stays', () => {
    expect(takeOff(CLEAR, 'INVOICE', 'title')).toBe(CLEAR)
    expect(rows(ok(takeOff(CLEAR, 'INVOICE', 'logo')))[0]).toBe('title@6+6')
    expect(takeColumn(CLEAR, 'INVOICE', 'amount')).toBe(CLEAR)
    expect(sheetOf(ok(takeColumn(CLEAR, 'INVOICE', 'size')), 'INVOICE').columns.map((column) => column.key)).not.toContain('size')
  })
})

describe('the tools', () => {
  it('put their thing where it usually stands; "How to pay" once', () => {
    for (const tool of ['text', 'line', 'picture', 'space', 'signature'] as const) ok(addThing(CLEAR, 'INVOICE', tool, usualPlace(CLEAR, 'INVOICE', tool))!.design)
    expect(toolHeld(CLEAR, 'INVOICE', 'pay')).toBe('tool.payThere')
    // On an invoice it stays: its terms and the account stand nowhere else.
    expect(takeOff(CLEAR, 'INVOICE', 'pay')).toBe(CLEAR)
    const without = ok(takeOff(CLEAR, 'QUOTE', 'pay'))
    expect(without).not.toBe(CLEAR)
    ok(addThing(without, 'QUOTE', 'pay', { part: 'top', index: 0 })!.design)
    expect(usualPlace(CLEAR, 'INVOICE', 'signature')).toEqual({ part: 'after', index: 2 })
  })
})

describe('the lines, like a sheet', () => {
  it('a column comes at its usual place, one of one’s own beside what it is about; the widths stay the sheet’s', () => {
    const numbered = ok(addColumn(CLEAR, 'INVOICE', 'no'))
    const key = ownColumnKey(numbered, 'INVOICE')
    const named = ok(addColumn(numbered, 'INVOICE', key, { it: 'Pilota', en: 'Rider' }))
    expect(sheetOf(named, 'INVOICE').columns.map((column) => column.key)).toEqual(['no', 'description', 'size', key, 'quantity', 'unitPrice', 'vat', 'amount'])
    // Without a name the server does not take it: the page waits for one.
    expect(designProblems(addColumn(CLEAR, 'INVOICE', key, { it: '', en: '' })).map((problem) => problem.path.split('/').at(-1))).toEqual(['label'])
    // The other papers keep their own lines.
    expect(sheetOf(named, 'QUOTE')).toEqual(sheetOf(CLEAR, 'QUOTE'))
  })
  it('pulled to another place, its edge pulled, its width set', () => {
    expect(sheetOf(ok(moveColumn(CLEAR, 'INVOICE', 'amount', 0)), 'INVOICE').columns[0]!.key).toBe('amount')
    const wider = sheetOf(ok(pullEdge(CLEAR, 'INVOICE', 'description', 60)), 'INVOICE').columns
    expect(wider.slice(0, 2).map((column) => column.width)).toEqual([450, 30])
    expect(sheetOf(ok(widthColumn(CLEAR, 'INVOICE', 'vat', 120)), 'INVOICE').columns.find((column) => column.key === 'description')!.width).toBe(360)
    expect([0, 1, 13].map(columnLetter)).toEqual(['A', 'B', 'N'])
  })
  it('stripes, all pieces, a sum for each order', () => {
    ok(changeSheet(CLEAR, 'INVOICE', { stripes: true, count: true, sums: ['ORDER', 'DDT'] }))
  })
})

describe('words with values', () => {
  const name = (value: string): string => ({ 'invoice.number': 'number of the invoice', 'shipping.courier': 'courier' })[value] ?? value
  it('a value is its name in brackets while it is written, and comes back as the value', () => {
    expect(shownWords('No. {{invoice.number}} with {{ shipping.courier }}', name)).toBe('No. [number of the invoice] with [courier]')
    expect(typedWords('No. [Number of the invoice], [not one] {{x}}', ['invoice.number'], name)).toBe('No. {{invoice.number}}, [not one] x')
    expect(putIn('They left with', '[courier]', { start: 14, end: 14 })).toEqual({ text: 'They left with [courier]', caret: 24 })
  })
  it('on every paper only the values every paper has', () => {
    expect(valuesFor({ only: ['INVOICE'] }, 'top', 'INVOICE')).toContain('shipping.courier')
    expect(valuesFor({}, 'top', 'INVOICE')).not.toContain('shipping.courier')
    expect(fitsEveryPaper({ it: '', en: 'Dear {{party.name}}' })).toBe(true)
    expect(fitsEveryPaper({ it: '{{invoice.number}}', en: '' })).toBe(false)
  })
})

describe('what the server refuses, in words', () => {
  it('by what it names', () => {
    // Words that speak of paying: a line says where the company's own account stands.
    const added = addThing(CLEAR, 'INVOICE', 'text', { part: 'top', index: 3 })!
    const withWords = (en: string) => changeThing<'text'>(added.design, 'INVOICE', added.id, { words: { en, it: '' } })
    expect(paysInWords(withWords('Please pay by PayPal'), 'INVOICE', 'en', {})).toBe(true)
    expect(paysInWords(withWords('Please pay by PayPal'), 'INVOICE', 'it', {})).toBe(false)
    expect(paysInWords(withWords('Thank you for riding with us'), 'INVOICE', 'en', {})).toBe(false)
    expect(paysInWords(withWords('Thank you for riding with us'), 'INVOICE', 'en', { 'own:c1': { a: 'Account 12 34' } })).toBe(true)
    expect(['body/design/foot', 'body/design/account', 'body/design/pictures', 'body/design/pictures/points', 'body/version'].map(refusedWords)).toEqual(['kept.foot', 'kept.account', 'kept.picture', 'kept.pictures', 'kept.refused'])
  })
})

describe('undo and do again', () => {
  it('goes back step by step; the run of one step (typing, pulling) is one', () => {
    const one = takeOff(CLEAR, 'INVOICE', 'logo')
    const two = changeSheet(one, 'INVOICE', { stripes: true })
    const three = changeSheet(two, 'INVOICE', { count: true })
    let history = stepped(historyOf(CLEAR), one)
    history = stepped(stepped(history, two, 'typing'), three, 'typing')
    expect(history.past).toHaveLength(2)
    history = undone(history)
    expect(history.now).toBe(one)
    expect(redone(history).now).toBe(three)
    expect(undone(undone(history)).now).toBe(CLEAR)
    // Something new after a step back: the way forward is gone.
    expect(redone(stepped(history, two)).now).toBe(two)
  })
  it('starts again from a ready look in the colour picked', () => {
    expect(startAgain({ ...CLEAR, colour: '#0b6e69' }, 'BAND')).toEqual({ ...readyDesign('BAND'), colour: '#0b6e69' })
    // The words a person wrote stay with them.
    const said = addThing(CLEAR, 'INVOICE', 'text', { part: 'top', index: 4 })!
    const again = startAgain(changeThing<'text'>(said.design, 'INVOICE', said.id, { words: { en: 'Hello', it: '' } }), 'BAND')
    expect(designProblems(again)).toEqual([])
    expect(saysOf(again, ['INVOICE'], 'it')).toEqual({ words: 'Hello', pictures: false })
    expect(saysOf(again, ['QUOTE'], 'en')).toEqual({ words: null, pictures: false })
  })
})

describe('words in one language only', () => {
  it('are found on the papers they are for, and only for a language those papers will be in', () => {
    expect(unsaidOn(CLEAR, PAPERS)).toBeNull()
    const added = addThing(CLEAR, 'INVOICE', 'text', { part: 'after', index: 0 })!
    const english = changeThing<'text'>(added.design, 'INVOICE', added.id, { words: { en: 'Hello', it: ' ' } })
    expect(unsaidOn(english, PAPERS)).toEqual({ id: added.id, paper: 'INVOICE', language: 'it' })
    // Under the lines of the invoice alone; one English invoice misses nothing.
    expect(unsaidOn(english, ['QUOTE', 'DDT'])).toBeNull()
    expect(unsaidOn(english, ['INVOICE'], ['en'])).toBeNull()
    expect(unsaidOn(english, ['INVOICE'], ['it'])).not.toBeNull()
    expect(unsaidOn(changeThing<'text'>(english, 'INVOICE', added.id, { words: { en: 'Hello', it: 'Ciao' } }), PAPERS)).toBeNull()
    // A place to sign has words too.
    const signed = addThing(CLEAR, 'INVOICE', 'signature', usualPlace(CLEAR, 'INVOICE', 'signature'))!
    const design = changeThing<'signature'>(signed.design, 'INVOICE', signed.id, { words: { en: '', it: 'Firma' } })
    expect(unsaidOn(design, ['INVOICE'])).toEqual({ id: signed.id, paper: 'INVOICE', language: 'en' })
  })
})

describe('where it lands', () => {
  const boxes: PaperBoxes = {
    parts: { top: { left: 0, top: 0, width: 120, height: 100 }, after: { left: 0, top: 200, width: 120, height: 100 }, foot: { left: 0, top: 320, width: 120, height: 20 } },
    rows: [
      { part: 'top', rowId: 'a', index: 0, box: { left: 0, top: 0, width: 120, height: 40 } },
      { part: 'top', rowId: 'b', index: 1, box: { left: 0, top: 50, width: 120, height: 40 } },
      { part: 'after', rowId: 'c', index: 0, box: { left: 0, top: 200, width: 120, height: 60 } },
    ],
    sheet: { left: 0, top: 110, width: 120, height: 80 },
  }
  const any = () => true
  it('near an edge between the rows, over the middle beside, over the lines before or after them', () => {
    expect(landingAt(boxes, { x: 60, y: 52 }, any)?.target).toEqual({ part: 'top', index: 1 })
    expect(landingAt(boxes, { x: 65, y: 70 }, any)?.target).toEqual({ part: 'top', rowId: 'b', at: 6 })
    expect(landingAt(boxes, { x: 60, y: 120 }, any)?.target).toEqual({ part: 'top', index: 2 })
    expect(landingAt(boxes, { x: 60, y: 180 }, any)?.target).toEqual({ part: 'after', index: 0 })
    expect(landingAt(boxes, { x: 60, y: 330 }, any)?.target).toEqual({ part: 'foot', index: 0 })
  })
  it('not where it may not: beside a full row it goes between, and nowhere when nothing is allowed', () => {
    expect(landingAt(boxes, { x: 65, y: 65 }, (target) => !('rowId' in target))?.target).toEqual({ part: 'top', index: 1 })
    expect(landingAt(boxes, { x: 65, y: 65 }, () => false)).toBeNull()
  })
  it('a column lands before the one whose middle is not passed', () => {
    const columns = [0, 40, 80].map((left) => ({ left, top: 0, width: 40, height: 10 }))
    expect([10, 30, 95, 130].map((x) => columnAt(columns, x))).toEqual([0, 1, 2, 3])
  })
})

describe('any run of acts', () => {
  it('gives a design the server takes', () => {
    let design = CLEAR
    for (const paper of PAPERS) for (const tool of ['text', 'line', 'picture'] as const) design = addThing(design, paper, tool, { part: 'after', index: 0 })?.design ?? design
    for (const paper of PAPERS) for (const row of shownRows(design, 'after', paper)) for (const cell of row.cells) design = changeThing(nudgeThing(design, paper, cell.thing.id, 'up').design, paper, cell.thing.id, {})
    ok(design)
  })
})
