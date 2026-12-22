import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { quickChoicesOf, quickStepsOf } from './quick'
import type { CellInput, GridListOption, LinesGridColumn, Unsaved } from './model'
import { LineCards } from './view/LineCards'

/** A line typed the short way: which cell fills itself, which opens next. Made-up products only. */
interface Line {
  readonly product?: string
  readonly colour?: string
}
const list = (options: readonly string[]): readonly GridListOption[] => options.map((name) => ({ value: name, label: name }))
const ORDER = ['product', 'material', 'colour', 'size', 'pieces']
function columns(over: { materials?: readonly string[]; colours?: readonly string[]; sizes?: readonly string[] } = {}): ReadonlyMap<string, LinesGridColumn<Line>> {
  const chips = { title: () => '', more: () => list(['Made to measure']), ownWords: '', ownWordsHint: '', foot: '' }
  const all: LinesGridColumn<Line>[] = [
    { colId: 'product', band: 'what', label: 'Product', text: (line) => line?.product ?? '', edit: { kind: 'list', options: () => list(['Seed suit']) } },
    { colId: 'material', band: 'what', label: 'Material', text: () => '', edit: { kind: 'list', options: () => list(over.materials ?? []) } },
    { colId: 'colour', band: 'what', label: 'Colour', text: (line) => line?.colour ?? '', edit: { kind: 'list', options: () => list(over.colours ?? ['Black', 'Red']) } },
    { colId: 'size', band: 'howMany', label: 'Size', text: () => '', edit: { kind: 'list', options: () => list(over.sizes ?? ['50', '52']), chips } },
    { colId: 'pieces', band: 'howMany', label: 'Pieces', text: () => '', edit: { kind: 'number', whole: true } },
  ]
  return new Map(all.map((column) => [column.colId, column]))
}
const pick = (value: string): CellInput => ({ kind: 'pick', value, label: value })
const picked = { product: pick('Seed suit') }

describe('the short way of a line', () => {
  it('after a choice the next empty cell opens; one with nothing to choose is passed over', () => {
    expect(quickStepsOf(ORDER, columns(), null, picked, 'product')).toEqual({ fills: [], open: 'colour' })
    expect(quickStepsOf(ORDER, columns(), null, { ...picked, colour: pick('Red') }, 'colour')).toEqual({ fills: [], open: 'size' })
    expect(quickStepsOf(ORDER, columns(), null, { ...picked, colour: pick('Red'), size: pick('52') }, 'size')).toEqual({ fills: [], open: 'pieces' })
    expect(quickStepsOf(ORDER, columns({ materials: ['Cowhide', 'Kangaroo'] }), null, picked, 'product').open).toBe('material')
  })

  it('one leather, one colour: they fill themselves', () => {
    expect(quickStepsOf(ORDER, columns({ materials: ['Cowhide'], colours: ['Black'] }), null, picked, 'product')).toEqual({ fills: [{ colId: 'material', input: pick('Cowhide') }, { colId: 'colour', input: pick('Black') }], open: 'size' })
  })

  it('made to measure alone is never picked for the person: the sizes open', () => {
    expect(quickStepsOf(ORDER, columns({ sizes: [] }), null, { ...picked, colour: pick('Red') }, 'colour')).toEqual({ fills: [], open: 'size' })
  })

  it('what is there already stays; a cleared cell is empty; the end opens nothing', () => {
    expect(quickStepsOf(ORDER, columns(), { product: 'Seed suit', colour: 'Black' }, picked, 'product').open).toBe('size')
    expect(quickStepsOf(ORDER, columns(), { product: 'Seed suit', colour: 'Black' }, { colour: { kind: 'clear' } }, 'product').open).toBe('colour')
    expect(quickStepsOf(ORDER, columns(), null, picked, 'pieces')).toEqual({ fills: [], open: null })
  })

  it('a phone draws the choices as buttons while they are few', () => {
    const size = columns({ sizes: Array.from({ length: 20 }, (_, n) => String(40 + n)) }).get('size')
    expect(quickChoicesOf(size, null, {}, 18)).toEqual([])
    expect(quickChoicesOf(columns().get('size'), null, {}, 18).map((choice) => choice.label)).toEqual(['50', '52'])
    expect(quickChoicesOf(columns({ sizes: [] }).get('size'), null, {}, 18).map((choice) => choice.label)).toEqual(['Made to measure'])
  })
})

describe('a number that is meant when nobody typed one', () => {
  it('one suit for one person fills itself; a size asks for its pieces', () => {
    const made = (cells: Readonly<Record<string, CellInput>>) => (cells.size?.kind === 'pick' && cells.size.value === 'MTM' ? 1 : null)
    const all = new Map([...columns()].map(([id, column]) => [id, id === 'pieces' ? { ...column, edit: { kind: 'number' as const, whole: true, first: (_line: Line | null, cells: Readonly<Record<string, CellInput>>) => made(cells) } } : column]))
    const chosen = { ...picked, colour: pick('Red') }
    expect(quickStepsOf(ORDER, all, null, { ...chosen, size: pick('MTM') }, 'size')).toEqual({ fills: [{ colId: 'pieces', input: { kind: 'number', value: 1 } }], open: null })
    expect(quickStepsOf(ORDER, all, null, { ...chosen, size: pick('52') }, 'size')).toEqual({ fills: [], open: 'pieces' })
  })
})

describe("a phone's card", () => {
  const files: LinesGridColumn<Line> = { colId: 'files', band: 'filesDelivery', label: 'Files', text: () => 'none', quickWhen: (line) => line?.colour === 'Red' }
  const draw = (line: Line, unsaved: Unsaved = new Map()) =>
    renderToStaticMarkup(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['lines-grid', 'ds-words']) }, createElement(LineCards<Line>, {
        rows: [{ key: 'L1', line }], columns: [...columns().values(), files], labels: {}, writes: true, quick: [...ORDER, 'files'], quickAside: () => createElement('p', null, 'For whom?'), quickLike: { words: () => 'One more like it', run: () => undefined },
        context: { firstChoice: 'product', placeholder: '', notSaved: (said: string) => said, changed: { was: (before: string) => before, spoken: () => '' }, unsaved, shown: new Set([...ORDER, 'files']), writes: true }, onInput: () => undefined, onNew: () => undefined, wordsOfList: () => ({}) as never,
      } as never)),
    )
  it('asks for the files at once only where they matter, after the question of the host', () => {
    const red = draw({ product: 'Seed suit', colour: 'Red' })
    expect(red.indexOf('For whom?')).toBeGreaterThan(red.indexOf('Pieces'))
    expect(red.indexOf('Files')).toBeGreaterThan(red.indexOf('For whom?'))
    const black = draw({ product: 'Seed suit', colour: 'Black' })
    expect(black).toContain('For whom?')
    expect(black).not.toContain('Files')
    expect(black).toContain('One more like it')
  })
  it('a line that only waits for its pieces says it in no red words: nothing moves as the field is left', () => {
    const line = { product: 'Seed suit', colour: 'Black' }
    const refused = (waits: boolean): Unsaved => new Map([['L1', { cells: { size: pick('52') }, refusal: { cell: 'pieces', words: 'Type how many pieces.', ...(waits ? { waits: true } : {}) } }]])
    expect(draw(line, refused(true))).not.toContain('Type how many pieces.')
    expect(draw(line, refused(false))).toContain('Type how many pieces.')
  })
})
