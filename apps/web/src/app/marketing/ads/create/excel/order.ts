/** The order a person picks for the lines of a file and for the files of before. Pure (`order.vitest.test.ts`). */
import type { TagTone } from '@/design-system/primitives'
import { resultOf, type FileJob } from './look'

const words = new Intl.Collator('en', { sensitivity: 'base', numeric: true }).compare
/** What is wrong stands first, what is good last. */
const TONES: readonly TagTone[] = ['danger', 'warning', 'neutral', 'info', 'positive']
const tone = (t: TagTone) => { const at = TONES.indexOf(t); return at < 0 ? 2 : at }
type By<T> = (a: T, b: T) => number
const both = <T>(by: By<T>, back: boolean): By<T> => (back ? (a, b) => by(b, a) : by)
/** The same value: they stay as they stood. */
const put = <T>(list: readonly T[], by: By<T>): T[] => list.map((x, i) => ({ x, i })).sort((a, b) => by(a.x, b.x) || a.i - b.i).map((s) => s.x)

export interface Sortable { row: number; name: string; tone: TagTone; words: string; /** Campaign, keyword… */ kind?: string; changes: ReadonlyArray<{ words: string }> }
const kindOf = (l: Sortable) => l.kind ?? l.changes[0]?.words ?? ''
const LINE: Readonly<Record<'row' | 'kind' | 'name' | 'goes', By<Sortable>>> = { row: (a, b) => a.row - b.row, kind: (a, b) => words(kindOf(a), kindOf(b)), name: (a, b) => words(a.name, b.name), goes: (a, b) => tone(a.tone) - tone(b.tone) || words(a.words, b.words) }
export const LINE_ORDERS = [
  { value: 'row', label: 'As in the file' }, { value: 'row-', label: 'Last line first' }, { value: 'name', label: 'Name, A to Z' }, { value: 'name-', label: 'Name, Z to A' },
  { value: 'kind', label: 'Kind, A to Z' }, { value: 'kind-', label: 'Kind, Z to A' }, { value: 'goes', label: 'What is wrong first' }, { value: 'goes-', label: 'What is good first' },
] as const
export type LineOrder = (typeof LINE_ORDERS)[number]['value']
export const inLineOrder = <T extends Sortable>(lines: readonly T[], o: LineOrder): T[] => put(lines, both(LINE[o.replace('-', '') as keyof typeof LINE] as By<T>, o.endsWith('-')))

const FILE: Readonly<Record<'when' | 'name' | 'lines' | 'done' | 'wrong' | 'result', By<FileJob>>> = {
  when: (a, b) => a.createdAt.localeCompare(b.createdAt), name: (a, b) => words(a.filename ?? '', b.filename ?? ''), lines: (a, b) => a.totalRows - b.totalRows, done: (a, b) => a.successRows - b.successRows, wrong: (a, b) => a.failedRows - b.failedRows,
  result: (a, b) => { const x = resultOf(a), y = resultOf(b); return tone(x.tone) - tone(y.tone) || words(x.words, y.words) },
}
export const FILE_ORDERS = [
  { value: 'when-', label: 'Newest first' }, { value: 'when', label: 'Oldest first' }, { value: 'name', label: 'Name, A to Z' }, { value: 'name-', label: 'Name, Z to A' }, { value: 'lines-', label: 'Most lines first' }, { value: 'lines', label: 'Fewest lines first' },
  { value: 'done-', label: 'Most changes sent first' }, { value: 'done', label: 'Fewest changes sent first' }, { value: 'wrong-', label: 'Most mistakes first' }, { value: 'wrong', label: 'Fewest mistakes first' }, { value: 'result', label: 'Result, worst first' }, { value: 'result-', label: 'Result, best first' },
] as const
export type FileOrder = (typeof FILE_ORDERS)[number]['value']
export const inFileOrder = (files: readonly FileJob[], o: FileOrder): FileJob[] => put(files, both(FILE[o.replace('-', '') as keyof typeof FILE], o.endsWith('-')))
