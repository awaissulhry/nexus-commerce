import { NOT_READ, STAYS_OUT } from '@nexus/factory-domain/payables/from-file/rules'
import type { FileRow } from './api'

/** What stands in the window "From a file": pure. */

export const TAKES = '.xml,.p7m,.zip'
/** So much goes to the server at once: more is sent one part after the other. */
export const PART = Object.freeze({ bytes: 8 * 1_048_576, files: 40 })
/** The largest file that is read (a ZIP of a whole month). */
export const LARGEST = 25 * 1_048_576

/** The files in parts that travel together, in their order; a large one alone. */
export function partsOfFiles<T extends { readonly size: number }>(files: readonly T[]): T[][] {
  const parts: T[][] = []
  let size = 0
  for (const file of files) {
    const last = parts.at(-1)
    if (!last || last.length >= PART.files || size + file.size > PART.bytes) {
      parts.push([file])
      size = file.size
    } else {
      last.push(file)
      size += file.size
    }
  }
  return parts
}

/** What one press brings in. */
export const comesIn = (rows: readonly FileRow[]): FileRow[] => rows.filter((row) => row.state === 'READY' || row.state === 'NEW')
export const staysOut = (rows: readonly FileRow[]): FileRow[] => rows.filter((row) => row.state === 'NO')
export const isIn = (rows: readonly FileRow[]): FileRow[] => rows.filter((row) => row.state === 'IN')
/** Of the invoices, those that are not here yet: a file may hold one that is. */
export const openOf = (row: FileRow): FileRow['invoices'] => row.invoices.filter((invoice) => invoice.id === null)
export const hereAlready = (rows: readonly FileRow[]): number => rows.reduce((sum, row) => sum + (row.state === 'HERE' ? row.invoices.length : row.state === 'READY' ? row.invoices.length - openOf(row).length : 0), 0)
export const notices = (rows: readonly FileRow[]): number => rows.filter((row) => row.state === 'NOTICE').length
/** One sender, whatever file: their tax number, as the server tells them apart. */
export const senderOf = (row: Pick<FileRow, 'sender' | 'key'>): string => row.sender?.taxNumber ?? row.sender?.name ?? row.key
/** Why we ask, as a key of `finance-money` with its words. An order without the name says little: a carrier names it too, so both names stand there. */
export const oursWhy = (row: Pick<FileRow, 'sender'>, maybe: NonNullable<FileRow['maybe']>): { readonly key: string; readonly params: Record<string, string> } => ({ key: `ours.${maybe.by === 'ORDER' && !maybe.sure ? 'ORDER_ONLY' : maybe.by}`, params: { order: maybe.order ?? '', sender: row.sender?.name ?? '' } })
/** What was answered to "Is it ours?", by the sender. */
export type OursAnswers = Readonly<Record<string, 'YES' | 'NO'>>
/** "Is it ours?" stands once for a sender, on their first file. Yes stands there already only when the server is sure (the file names our order to them, and the name agrees); one of the two alone waits for a person. */
export const asksOurs = (rows: readonly FileRow[], row: FileRow): boolean => row.state === 'NEW' && !!row.maybe && rows.find((one) => one.state === 'NEW' && senderOf(one) === senderOf(row)) === row
export const oursOf = (row: FileRow, answers: OursAnswers): 'YES' | 'NO' | null => (row.state !== 'NEW' || !row.maybe ? null : (answers[senderOf(row)] ?? (row.maybe.sure && row.maybe.may ? 'YES' : null)))
/** The yes is somebody else's and nobody said no: the file stays out for them, and holds nobody. */
export const staysForOther = (row: FileRow, answers: OursAnswers): boolean => row.state === 'NEW' && row.maybe?.may === false && oursOf(row, answers) === null
export const oursWaits = (rows: readonly FileRow[], answers: OursAnswers): boolean => rows.some((row) => asksOurs(rows, row) && oursOf(row, answers) === null && !staysForOther(row, answers))
/** So many invoices the press brings in. */
export const countOf = (rows: readonly FileRow[], answers: OursAnswers = {}): number => comesIn(rows).reduce((sum, row) => sum + (staysForOther(row, answers) ? 0 : openOf(row).length), 0)
export const oursSaid = (rows: readonly FileRow[], answers: OursAnswers): { key: string; partyId: string | null }[] => rows.filter((row) => asksOurs(rows, row) && oursOf(row, answers) !== null).map((row) => ({ key: row.key, partyId: oursOf(row, answers) === 'YES' ? row.maybe!.id : null }))
/** Their names, each once: they become suppliers with the same press. Who is ours already, or may be, is none of them. */
export function newOnes(rows: readonly FileRow[], answers: OursAnswers = {}): string[] {
  const names = new Map<string, string>()
  for (const row of rows) if (row.state === 'NEW' && (!row.maybe || oursOf(row, answers) === 'NO')) names.set(senderOf(row), row.sender?.name ?? '')
  return [...names.values()]
}

/** The window's rows after another part was read: the same file twice stands there once. */
export function joined(rows: readonly FileRow[], more: readonly FileRow[]): FileRow[] {
  const known = new Set(rows.map((row) => row.key))
  return [...rows, ...more.filter((row) => !known.has(row.key) && known.add(row.key))]
}

/** After the press: what the server said of the files it was asked for; the others stand as they stood. One that came in just now came in, also when it was sent twice. */
export const answered = (rows: readonly FileRow[], said: readonly FileRow[]): FileRow[] => {
  const by = new Map(said.map((row) => [row.key, row] as const))
  return rows.map((row) => (row.state === 'IN' ? row : (by.get(row.key) ?? row)))
}
/** The invoices this press brought in: `before` is what stood there when it was pressed. */
export const cameNow = (before: readonly FileRow[], after: readonly FileRow[]): string[] => {
  const known = new Set(isIn(before).map((row) => row.key))
  return isIn(after).flatMap((row) => (known.has(row.key) ? [] : row.invoices.flatMap((invoice) => (invoice.id ? [invoice.id] : []))))
}

/** The files whose invoices lie in the books after the press, by their names: brought in now, or there before. */
export const inBooks = (rows: readonly FileRow[]): string[] => rows.flatMap((row) => (row.state === 'IN' || row.state === 'HERE' ? [row.name] : []))
/** The files of this press whose invoices all left the books again: none that lay there before, none of which an invoice stays (`stay`, by their numbers). */
export const wentBack = (rows: readonly FileRow[], before: ReadonlySet<string>, stay: readonly string[]): string[] =>
  rows.flatMap((row) => (row.state === 'IN' && !before.has(row.name) && !row.invoices.some((invoice) => stay.includes(invoice.number)) ? [row.name] : []))

/** The reasons that have their own words. */
export const WHY_STAYS: readonly string[] = [...NOT_READ.filter((why) => why !== 'NOTICE'), ...STAYS_OUT]
/** Why a file stays out, as a key of `finance-money` with its words. `may`: who may add a new supplier. */
export function whyWords(row: Pick<FileRow, 'why' | 'who' | 'sender'>, may: readonly string[]): { readonly key: string; readonly params: Record<string, string> } {
  const code = WHY_STAYS.includes(row.why ?? '') ? row.why! : 'OTHER'
  if (code === 'NEW_NOT_YOU') return { key: may.length > 0 ? 'file.why.NEW_NOT_YOU' : 'file.why.NEW_NOBODY', params: { name: row.sender?.name ?? '', names: may.join(', ') } }
  if ((code === 'OTHER_ADDRESSEE' || code === 'OURS') && !row.who) return { key: `file.why.${code}_NAMELESS`, params: {} }
  return { key: `file.why.${code}`, params: { who: row.who ?? row.sender?.name ?? '' } }
}
