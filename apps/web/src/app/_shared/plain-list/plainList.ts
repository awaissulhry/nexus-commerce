/** The pure part of `PlainList.tsx`: which rows a page shows, and "3 of 40 words". */
export function pageOf<T>(rows: readonly T[], at: number, size: number): { shown: readonly T[]; offset: number } {
  // A search that leaves fewer rows never leaves the person on a page that is empty.
  const last = Math.max(0, Math.ceil(rows.length / size) - 1) * size, offset = Math.min(Math.floor(at / size) * size, last)
  return { shown: rows.slice(offset, offset + size), offset }
}
const n = (value: number) => value.toLocaleString('en-GB')
export function countWords(shown: number, of: number | undefined, [one, many]: readonly [string, string]): string {
  return of !== undefined && of !== shown ? `${n(shown)} of ${n(of)} ${of === 1 ? one : many}` : `${n(shown)} ${shown === 1 ? one : many}`
}
/** Every word of the search is somewhere in the texts of a row; accents and capitals do not matter. */
export function finds(search: string, ...texts: Array<string | null | undefined>): boolean {
  const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const all = plain(texts.filter(Boolean).join(' '))
  return plain(search).split(/\s+/).filter(Boolean).every((word) => all.includes(word))
}
