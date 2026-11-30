import type { SectionTone } from '../../../../lib/record-sections/Kit'
import type { OrderFilesRead } from '../../../../lib/record-thread/files-view/model'

/**
 * owr-s2-27 (look round 3 M-59; prototype files.js `filesTab` answerLine) — the Files tab's ONE answer line on the real page, as the design
 * says it: "<b>1 file to check · 1 late · 7 files.</b> 2 files still wait." (or "No file is missing."), and "No files yet, and nothing is
 * asked." when there is neither. Its tone: red when an ask is late, blue when a file arrived to check, yellow while one waits, else
 * emerald. Counted from the SAME walled read as the sections (the reader's own asks: one whose words are withheld is not counted).
 */
export interface FilesAnswer {
  readonly tone: Extract<SectionTone, 'red' | 'blue' | 'yellow' | 'emerald'>
  /** The bold part, joined with " · " and ended with ".". */
  readonly bold: readonly { readonly key: string; readonly params?: Readonly<Record<string, number>> }[]
  /** The plain sentence after it; null: none. */
  readonly tail: { readonly key: string; readonly params?: Readonly<Record<string, number>> } | null
}

export function filesAnswerOfDesign(read: Pick<OrderFilesRead, 'total' | 'asks'>): FilesAnswer {
  const open = (read.asks ?? []).filter((ask) => (ask.status === 'OPEN' || ask.status === 'ARRIVED') && ask.words !== null)
  const check = open.filter((ask) => ask.status === 'ARRIVED').length
  const late = open.filter((ask) => ask.status === 'OPEN' && ask.lateDays > 0).length
  const total = read.total
  if (total === 0 && open.length === 0) return { tone: 'emerald', bold: [{ key: 'owr.files.none' }], tail: null }
  const bold = [check > 0 ? { key: 'owr.files.check', params: { count: check } } : null, late > 0 ? { key: 'owr.files.late', params: { count: late } } : null, { key: 'owr.files.count', params: { count: total } }].filter((part) => part !== null)
  const tail = open.length > 0 ? { key: 'owr.files.waits', params: { count: open.length } } : { key: 'owr.files.complete' }
  return { tone: late > 0 ? 'red' : check > 0 ? 'blue' : open.length > 0 ? 'yellow' : 'emerald', bold, tail }
}
