import type { CellInput, GridListEdit, GridListOption, RowCells } from './model'

/**
 * Session 2 PR 2 — how a word meets the choices of a list cell, pure: typed, filled down with the handle, pasted from Excel or searched
 * for, it is read the same way. A choice's `searchText` holds its other words (a code, "su misura"), parted by "·".
 */

/** Every choice of a list cell for this row: its list, and the ones of their own under the chips ("Made to measure"). */
export const choicesOf = <R>(edit: GridListEdit<R>, line: R | null, cells?: RowCells): GridListOption[] => [...edit.options(line, cells), ...(edit.chips?.more(line) ?? [])]

/** Lower case, no accents, single spaces: how a pasted name meets a column name or a choice. */
export const plainWords = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** The choices a word names: the ones of that name, else the ones of that code (or other word of theirs). */
function choicesNamed(word: string, options: readonly GridListOption[]): readonly GridListOption[] {
  const plain = plainWords(word)
  if (plain === '') return []
  const named = options.filter((option) => plainWords(option.label) === plain)
  return named.length > 0 ? named : options.filter((option) => (option.searchText ?? '').split('·').some((part) => plainWords(part) === plain))
}

/** A typed word against a list: the choice of the same name (or code); else null. */
export const matchChoice = (word: string, options: readonly GridListOption[]): GridListOption | null => choicesNamed(word, options)[0] ?? null

/**
 * A plain word for a list cell (typed, filled down or pasted): the choice it names is picked; two choices of that name are not guessed
 * (refused in the cell: pick one); null: no choice has it (the column says Other, or that it takes none).
 */
export function choiceInput(word: string, options: readonly GridListOption[]): CellInput | null {
  const named = choicesNamed(word, options)
  if (named.length > 1) return { kind: 'unclear', text: word.trim(), say: { key: 'unclear.choice', params: { count: named.length, name: word.trim() } } }
  return named[0] ? { kind: 'pick', value: named[0].value, label: named[0].label } : null
}

/** The choices a typed search finds (every word of it in the choice's name, kind or other words), in their own order and groups. */
export function filterChoices(query: string, options: readonly GridListOption[]): GridListOption[] {
  const words = plainWords(query).split(' ').filter((word) => word !== '')
  if (words.length === 0) return [...options]
  return options.filter((option) => {
    const hay = plainWords(`${option.label} ${option.sub ?? ''} ${option.searchText ?? ''}`)
    return words.every((word) => hay.includes(word))
  })
}

/** The cell's own value among the choices (the grid gives its words, a card its key). */
export const isCurrent = (option: Pick<GridListOption, 'value' | 'label'>, current: string): boolean => current !== '' && (option.value === current || option.label === current)

/**
 * Whether a key takes the marked row of an open list. Tab only when the person typed or moved in it (`meant`): who passes by with the keyboard
 * takes nothing. Enter takes it, but not the value the cell has already (`own`) when the list was only opened and closed.
 */
export const takesRow = (key: 'Enter' | 'Tab', { meant, own }: { readonly meant: boolean; readonly own: boolean }): boolean => meant || (key === 'Enter' && !own)
