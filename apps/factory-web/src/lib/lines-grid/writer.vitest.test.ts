import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../i18n/messages'
import { gridRowsOf, notSavedRowsOf, notSavedWords, type CellInput, type GridRow, type RowResult, type RowWrite, type Unsaved } from './model'
import { numberInput, plainNumber, readNumber } from './numbers'
import { createGridWriter, type GridWriter } from './writer'

describe('ONE reading of a typed or pasted number (the lead’s point 4)', () => {
  const value = (text: string) => {
    const read = readNumber(text)
    return read.kind === 'number' ? read.value : read.kind
  }
  it('both signs: the last one is the decimal; € and spaces go away', () => {
    expect(value('1.234,50')).toBe(1234.5)
    expect(value('1,234.50')).toBe(1234.5)
    expect(value('€ 545,00')).toBe(545)
    expect(value('1 200,50 €')).toBe(1200.5)
    expect(value('1.234.567,89')).toBe(1234567.89)
  })
  it('one sign: the decimal; the same sign again and again parts thousands', () => {
    expect(value('9,50')).toBe(9.5)
    expect(value('545.00')).toBe(545)
    expect(value('12')).toBe(12)
    expect(value('-3,5')).toBe(-3.5)
    expect(value('1.234.567')).toBe(1234567)
  })
  it('one sign with exactly 3 digits after it is not clear: both readings are given, none is chosen', () => {
    expect(readNumber('1.200')).toEqual({ kind: 'unclear', whole: '1200', decimal: '1.200' })
    expect(readNumber('12,500')).toEqual({ kind: 'unclear', whole: '12500', decimal: '12.500' })
    // These can only be a decimal.
    expect(value('0.125')).toBe(0.125)
    expect(value('1234.567')).toBe(1234.567)
  })
  it('no number, nothing', () => {
    for (const text of ['two', '1.2.3', '12,', '1.23,4.5', '5 × 9 cm']) expect(value(text), text).toBe('none')
    expect(value('')).toBe('empty')
    expect(value(' € ')).toBe('empty')
  })
  it('each reading is also plain text, every digit typed: a money cell keeps it as a Decimal (session 4)', () => {
    expect(readNumber('-1.234,50')).toEqual({ kind: 'number', value: -1234.5, text: '-1234.50' })
    expect(readNumber('€ 545,00')).toEqual({ kind: 'number', value: 545, text: '545.00' })
    expect(readNumber('-1.200')).toEqual({ kind: 'unclear', whole: '-1200', decimal: '-1.200' })
  })
  it('a price, pieces and an own number: the refusal says what to write', () => {
    const t = createTranslator('en', catalogueFor('en', 'lines-grid', 'outside'))
    const said = (input: CellInput) => (input.kind === 'unclear' ? t(input.say.key, input.say.params) : null)
    expect(said(numberInput('1.200'))).toBe('Not clear. Write 1200 or 1.20.')
    expect(said(numberInput('1.200', true))).toBe('Not clear. Write 1200.') // pieces are whole
    expect(said(numberInput('12,125'))).toBe('Not clear. Write 12125 or 12.1250.')
    expect(numberInput('1.234,50')).toEqual({ kind: 'number', value: 1234.5 })
  })
  it('a stored number goes out as text that reads back as the same number (the editor, the fill handle, ⌘C)', () => {
    expect(plainNumber('545', 2)).toBe('545.00')
    expect(plainNumber('545.5', 2)).toBe('545.50')
    expect(plainNumber('', 2)).toBe('')
    expect(plainNumber(12)).toBe('12')
    for (const stored of ['1.125', '1200', '12.5', '0.125', '1234.567', '-3.005']) expect(value(plainNumber(stored, 2)), stored).toBe(Number(stored))
  })
})

// ---- the writer -------------------------------------------------------------------------------------------------------------------

interface Desk {
  readonly writer: GridWriter
  readonly calls: RowWrite[][]
  readonly answers: RowResult[][]
  /** Lets the oldest call go with its answer. */
  readonly answer: (results?: RowResult[]) => Promise<void>
  readonly fail: () => Promise<void>
}
const words = (text: string): CellInput => ({ kind: 'words', text })
const number = (value: number | null): CellInput => ({ kind: 'number', value })
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const desk = (lines: readonly string[] = ['L1', 'L2', 'L3']): Desk => {
  const calls: RowWrite[][] = []
  const answers: RowResult[][] = []
  const waiting: { go: (results: RowResult[]) => void; stop: () => void; rows: RowWrite[] }[] = []
  const writer = createGridWriter({
    write: () => (rows) => {
      calls.push([...rows])
      return new Promise((go, stop) => waiting.push({ go: go as (results: RowResult[]) => void, stop: () => stop(new Error('offline')), rows: [...rows] }))
    },
    isLine: (key) => lines.includes(key),
    words: (key) => key,
    onUnsaved: () => undefined,
    onSaving: () => undefined,
    onAnswers: (results) => answers.push([...results]),
  })
  const next = async () => {
    while (waiting.length === 0) await tick()
    return waiting.shift()!
  }
  return {
    writer,
    calls,
    answers,
    answer: async (results) => {
      const call = await next()
      call.go(results ?? call.rows.map((row) => ({ key: row.key, ok: true })))
      await tick()
    },
    fail: async () => {
      ;(await next()).stop()
      await tick()
    },
  }
}

describe('settle (the lead’s point 1): Send waits until every typed cell has its answer', () => {
  it('the cell typed just before the press, still in this tick, and a cell typed while a write is out: both go first', async () => {
    const { writer, calls, answer } = desk()
    writer.queue('L1', 'pieces', number(2))
    await tick() // its write is out
    writer.queue('L2', 'pieces', number(3)) // typed, and Send pressed in the same moment
    let done: Unsaved | null = null
    const settled = writer.settle().then((left) => (done = left))
    expect(writer.busy()).toBe(true)
    await answer()
    expect(done).toBeNull() // the second write is still out
    await answer()
    await settled
    expect(done!.size).toBe(0)
    expect(writer.busy()).toBe(false)
    expect(calls.map((rows) => rows.map((row) => row.key))).toEqual([['L1'], ['L2']])
  })
  it('a paste that still reads a product’s colours is waited for too', async () => {
    const { writer, calls, answer } = desk()
    let read = () => undefined as void
    writer.after(() => new Promise<void>((resolve) => (read = resolve)).then(() => writer.send([{ key: 'L1', cells: { colour: words('Black') } }])))
    let done = false
    const settled = writer.settle().then(() => (done = true))
    await tick()
    expect(done).toBe(false)
    read()
    await answer()
    await settled
    expect(calls).toHaveLength(1)
  })
  it('nothing typed: it ends at once, nothing is sent', async () => {
    const { writer, calls } = desk()
    expect((await writer.settle()).size).toBe(0)
    expect(calls).toEqual([])
  })
})

describe('the cells that are not saved are said (the lead’s point 2)', () => {
  const rows: GridRow<{ id: string }>[] = gridRowsOf([{ id: 'L1' }, { id: 'L2' }, { id: 'L3' }], (line) => line.id, ['r-1', 'r-2'])
  const label = (id: string) => ({ size: 'Size', pieces: 'Pieces', note: 'Note' })[id] ?? id
  it('a refused size: settle gives it, with its row and its cell', async () => {
    const { writer, answer } = desk()
    writer.queue('L3', 'size', words('54'))
    const settled = writer.settle()
    await answer([{ key: 'L3', ok: false, cell: 'pieces', words: 'How many pieces?' }])
    const left = notSavedRowsOf(await settled, rows)
    expect(left).toEqual([{ key: 'L3', n: 3, cells: ['size'], at: 'pieces' }]) // Go back goes to the cell the refusal is about
  })
  it('in words, in both languages: the rows of the grid by their number, 4 named and the rest counted', () => {
    const unsaved: Unsaved = new Map([
      ['L3', { cells: { size: words('54') }, refusal: { cell: 'pieces', words: 'x' } }],
      ['r-2', { cells: { pieces: number(2), note: words('Logo') }, refusal: { cell: null, words: 'x' } }],
    ]) as unknown as Unsaved
    const left = notSavedRowsOf(unsaved, rows)
    const en = createTranslator('en', catalogueFor('en', 'lines-grid', 'office'))
    const it_ = createTranslator('it', catalogueFor('it', 'lines-grid', 'outside'))
    expect(notSavedWords(left, label, en)).toBe('3 cells are not saved: line 3 Size · line 5 Pieces, Note')
    expect(notSavedWords(left.slice(0, 1), label, en)).toBe('1 cell is not saved: line 3 Size')
    expect(notSavedWords(left.slice(0, 1), label, it_)).toBe('1 cella non è salvata: riga 3 Size')
    const many = Array.from({ length: 6 }, (_, index) => ({ key: `r-${index}`, n: index + 1, cells: ['size'], at: 'size' }))
    expect(notSavedWords(many, label, en)).toBe('6 cells are not saved: line 1 Size · line 2 Size · line 3 Size · line 4 Size · 2 more lines')
  })
  it('a number that is not clear is refused in its cell; its row waits, the others go', async () => {
    const { writer, calls, answers, answer } = desk()
    writer.send([
      { key: 'L1', cells: { 'price:brand': numberInput('1.200'), note: words('x') } },
      { key: 'L2', cells: { pieces: number(2) } },
    ])
    await answer()
    expect(calls).toEqual([[{ key: 'L2', cells: { pieces: number(2) } }]])
    expect(answers[0]).toEqual([{ key: 'L1', ok: false, cell: 'price:brand', words: 'unclear.number' }, { key: 'L2', ok: true }])
    expect([...(await writer.settle()).keys()]).toEqual(['L1'])
  })
  it('a new row whose refused cell is emptied again waits for nothing: no line, no red words', async () => {
    const { writer, calls, answer } = desk([])
    writer.queue('r-1', 'size', words('54'))
    const settled = writer.settle()
    await answer([{ key: 'r-1', ok: false, cell: 'pieces', words: 'How many pieces?' }])
    expect((await settled).size).toBe(1)
    writer.queue('r-1', 'size', { kind: 'clear' })
    expect((await writer.settle()).size).toBe(0)
    expect(calls).toHaveLength(1)
  })
})

describe('the connection failed (the lead’s a) and the grid leaves the page (c)', () => {
  it('every cell stays; Try again sends all rows not saved, in one write', async () => {
    const { writer, calls, answers, fail, answer } = desk()
    writer.send([{ key: 'L1', cells: { pieces: number(2) } }, { key: 'L2', cells: { note: words('Logo') } }])
    await fail()
    expect(answers[0]).toEqual([{ key: 'L1', ok: false, cell: null, words: 'save.failed' }, { key: 'L2', ok: false, cell: null, words: 'save.failed' }])
    expect(writer.unsaved().size).toBe(2)
    writer.retry()
    await answer()
    expect(calls[1]).toEqual(calls[0])
    expect((await writer.settle()).size).toBe(0)
  })
  it('a cell typed just before the grid goes is sent (flush), not dropped with its timer', async () => {
    const { writer, calls, answer } = desk()
    writer.queue('L1', 'note', words('Logo back'))
    writer.flush()
    await answer()
    expect(calls).toEqual([[{ key: 'L1', cells: { note: words('Logo back') } }]])
    await tick()
    expect(calls).toHaveLength(1) // once
  })
})
