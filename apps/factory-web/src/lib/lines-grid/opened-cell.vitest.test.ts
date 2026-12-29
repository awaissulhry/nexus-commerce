import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { cellKey, heldBack, waitingCells, writtenMeanwhile } from './opened-cell'
import { createGridWriter, type GridWriterDoor } from './writer'
import type { CellInput, RowResult, RowWrite, Unsaved } from './model'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const number = (value: number): CellInput => ({ kind: 'number', value })
const typedOf = (input: CellInput): string => (input.kind === 'number' ? String(input.value) : input.kind === 'clear' ? '' : 'text' in input ? (input.text ?? '') : '')

describe('a cell somebody else writes while it is open here', () => {
  const cell = cellKey('l1', 'pieces')
  const opened = { cell, knows: ['5'], mine: false }

  it('is written over only by who saw it: their new value, not the one that was there, holds what is typed back', () => {
    expect(writtenMeanwhile(opened, cell, '7', '6')).toBe(true)
    expect(writtenMeanwhile(opened, cell, '', '6')).toBe(true)
    // Nothing came in, the same was written by both, another cell, no editor, one's own value on its way when the cell was opened.
    expect([writtenMeanwhile(opened, cell, '5', '6'), writtenMeanwhile(opened, cell, '6', ' 6 '), writtenMeanwhile(opened, cellKey('l2', 'pieces'), '7', '6'), writtenMeanwhile(null, cell, '7', '6'), writtenMeanwhile({ ...opened, mine: true }, cell, '7', '6')]).toEqual([false, false, false, false, false])
  })

  it('opened again while one\'s own value is on its way: that value is no surprise, the next one is', () => {
    const waiting = waitingCells()
    expect(waiting.opens(cell, '5', 'going')).toMatchObject({ mine: true })
    const home = waiting.opens(cell, '6', 'saved')
    expect([writtenMeanwhile(home, cell, '6', '8'), writtenMeanwhile(home, cell, '7', '8')]).toEqual([false, true])
  })

  it('a value that was refused still knows what the cell said when it was typed; a value held back knows what its person was told', () => {
    const waiting = waitingCells()
    waiting.goes(cell, ['5'])
    // Refused; the row is read anew and says 8, which the typed 6 covers on the screen.
    const again = waiting.opens(cell, '8', 'waits')
    expect(again.knows).toEqual(['5'])
    expect([writtenMeanwhile(again, cell, '8', '7'), waiting.again(cell, '8', '6'), waiting.again(cell, '5', '6'), waiting.again(cell, '6', '6')]).toEqual([true, true, false, false])
    waiting.holds(cell, number(6), '8')
    const told = waiting.opens(cell, '8', 'waits')
    expect(told).toEqual({ cell, knows: ['8'], mine: false, held: number(6) })
    // Told of the 8: Enter writes. A third value nobody was told of: asked again.
    expect([writtenMeanwhile(told, cell, '8', '6'), writtenMeanwhile(told, cell, '9', '6')]).toEqual([false, true])
    waiting.letGo(cell)
    expect(waiting.opens(cell, '8', 'saved')).toEqual({ cell, knows: ['8'], mine: false, held: undefined })
  })

  it('says what stands there now and how to keep one\'s own, in both languages', () => {
    expect(heldBack('6', ' 7 ', 'enter')).toEqual({ kind: 'unclear', text: '6', say: { key: 'save.meanwhile.written.enter', params: { now: '7' } } })
    expect(heldBack('6', ' ', 'again')).toMatchObject({ say: { key: 'save.meanwhile.emptied.again' } })
    for (const locale of ['en', 'it']) {
      const { meanwhile } = (JSON.parse(readFileSync(new URL(`../../../messages/${locale}/lines-grid.json`, import.meta.url), 'utf8')) as { save: { meanwhile: Record<string, Record<string, string>> } }).save
      for (const what of ['written', 'emptied']) for (const how of ['enter', 'again']) expect(meanwhile[what]![how], `${locale} ${what} ${how}`).toBeTruthy()
      for (const how of ['enter', 'again']) expect(meanwhile.written![how]).toContain('{now}')
    }
  })

  /** A writer whose row says `saved.pieces`; the host refuses while `refuse`. */
  const desk = () => {
    const saved: Record<string, string> = { pieces: '5' }
    const waiting = waitingCells()
    const sent: RowWrite[] = []
    const state = { unsaved: new Map() as Unsaved, refuse: false }
    const door: GridWriterDoor = {
      write: () => async (rows) => {
        sent.push(...rows)
        return rows.map((row): RowResult => (state.refuse ? { key: row.key, ok: false, cell: null, words: 'Made-up no.' } : { key: row.key, ok: true }))
      },
      isLine: () => true,
      words: (key) => key,
      onUnsaved: (next) => (state.unsaved = next),
      onSaving: vi.fn(),
      onAnswers: vi.fn(),
      again: (key, id, input) => {
        if (!waiting.again(cellKey(key, id), saved[id] ?? '', typedOf(input))) return null
        waiting.holds(cellKey(key, id), input, saved[id] ?? '')
        return heldBack(typedOf(input), saved[id] ?? '', 'enter')
      },
    }
    const writer = createGridWriter(door)
    const type = (id: string, input: CellInput) => {
      waiting.goes(cellKey('l1', id), [saved[id] ?? ''])
      writer.queue('l1', id, input)
    }
    return { saved, sent, state, writer, type }
  }

  it('what is held back is never sent; let go, the cell reads as saved again and what else is typed in the row goes', async () => {
    const { sent, state, writer } = desk()
    writer.queue('l1', 'pieces', heldBack('6', '7', 'enter'))
    await writer.settle()
    expect(sent).toEqual([])
    expect(state.unsaved.get('l1')).toMatchObject({ refusal: { cell: 'pieces', words: 'save.meanwhile.written.enter' } })
    writer.queue('l1', 'note', { kind: 'words', text: 'Made-up note' })
    await writer.settle()
    expect(sent).toEqual([])
    writer.drop('l1', 'pieces')
    await writer.settle()
    expect(sent).toEqual([{ key: 'l1', cells: { note: { kind: 'words', text: 'Made-up note' } } }])
    expect([state.unsaved.size, writer.busy(), writer.going('l1')]).toEqual([0, false, false])
  })

  it('a value the server refused does not go again with a note of the same row, nor with "Try again", over what somebody else wrote there since', async () => {
    for (const how of ['note', 'retry'] as const) {
      const { saved, sent, state, writer, type } = desk()
      state.refuse = true
      type('pieces', number(6))
      await writer.settle()
      expect(sent).toHaveLength(1)
      state.refuse = false
      saved.pieces = '8'
      if (how === 'note') type('note', { kind: 'words', text: 'Made-up note' })
      else writer.retry()
      await writer.settle()
      expect(sent, how).toHaveLength(1)
      expect(state.unsaved.get('l1')?.refusal, how).toMatchObject({ cell: 'pieces', words: 'save.meanwhile.written.enter' })
      // Seen and kept: it goes, with what else waits in the row.
      type('pieces', number(6))
      await writer.settle()
      expect(sent.at(-1)).toEqual({ key: 'l1', cells: { pieces: number(6), ...(how === 'note' ? { note: { kind: 'words', text: 'Made-up note' } } : {}) } })
      expect(state.unsaved.size).toBe(0)
    }
    // Nobody else wrote there: "Try again" sends it.
    const { sent, state, writer, type } = desk()
    state.refuse = true
    type('pieces', number(6))
    await writer.settle()
    state.refuse = false
    writer.retry()
    await writer.settle()
    expect([sent.length, state.unsaved.size]).toEqual([2, 0])
  })

  it('every typed value of the grid and of the phone\'s cards goes through the one door that asks', () => {
    const grid = read('./view/LinesGrid.tsx')
    expect(grid).toContain('onCellEditingStarted={onCellEditingStarted}')
    expect(grid).toContain('onCellEditingStopped={onCellEditingStopped}')
    expect(grid).toContain('putFromCard(row, columnId, input)')
    expect(grid).toContain('if (opened.current === start) opened.current = null')
    // A key of the cell before says nothing about this one: opened only to look, and left with a click, a cell writes nothing and lets nothing go.
    expect(grid).toMatch(/lastKey\.current = null[^\n]*\n\s*opened\.current = row && colId \? opens\(row, colId\) : null/)
    expect(grid).toMatch(/!start\?\.held[\s\S]*?if \(lastKey\.current === 'Enter'\) return put\([\s\S]*?if \(lastKey\.current !== 'Escape'\) return\n/)
    expect(read('./view/QuickCard.tsx')).toContain("if (over !== null) return onInput(column.colId, heldBack(text, over, 'again'))")
    // A field with the cursor in it and nothing typed saves nothing as it is left.
    const field = read('./view/QuickField.tsx')
    expect(field).toContain('if (!touched.current) return')
    // One's own value came home as it was typed: the next value is a colleague's, never taken for one's own.
    expect(field).toMatch(/if \(value === known\.current\) \{[^}]*if \(!waiting\) sent\.current = false\s*return\s*\}/)
    expect(field).toContain('}, [value, waiting])')
    expect(read('./view/QuickCard.tsx')).toContain('waiting={cells[column.colId] !== undefined}')
    // The field of a card names the row as it was opened, and writes only what was typed. A person's name says it too.
    expect(read('./view/LineCards.tsx')).toContain('onInput(editing.row, column.colId, input)')
    expect(read('./view/LineCards.tsx')).toContain("if (editing?.typed && (editing.text !== editing.start || typed?.kind === 'unclear'))")
    expect(read('./draft/DraftLinesGrid.tsx')).toContain('onSave={(name, over) => {')
  })
})
