/**
 * ONE RULE for what prints of a design, line by line: the print is silent about a line only when the page or the design it prints was chosen by a person, or
 * approved by the customer, AFTER the last thing that could change it. That is: a new picture of the order, a new question or answer about a drawing, a drawing
 * that was taken away, another product on the line. Everything else is asked by name. A line that prints nothing is asked about from the first drawing the
 * customer said yes to, until the whole drawing went to the printer. Pure: times are milliseconds, `keys` say what is in a file.
 */

/** Its content, and the files it is a copy of: two files with one key in common are the same drawing. */
export type Keys = readonly string[]
export const isSame = (a: Keys, b: Keys): boolean => a.some((key) => b.includes(key))

export interface AskedFile {
  readonly id: string
  readonly keys: Keys
  /** When it was taken away; null: it is there. */
  readonly goneAt: number | null
  /** A PDF or a picture: a printer can show it. */
  readonly prints: boolean
}
/** A question to the customer about a design that stands (a withdrawn one never was), with what it showed. */
export interface Question {
  readonly id: string
  /** The line it is about; null: the whole order. */
  readonly line: string | null
  /** `YES`: a plain yes that stands. `WAITS`: not answered. `NO`: a no, a yes with a change, or an answer that was taken back. */
  readonly answer: 'YES' | 'WAITS' | 'NO'
  readonly askedAt: number
  /** When its answer came, or was taken back; not answered: when it was asked. */
  readonly at: number
  readonly files: readonly AskedFile[]
}
/** What a line prints. */
export interface ShownDesign {
  readonly fileId: string
  readonly keys: Keys
  /** Since when it is on the line. */
  readonly at: number
  /** A page that was taken out of an approved drawing: of which one, and for which product it was chosen; null: a design that was put on the line by hand. */
  readonly page: { readonly of: Keys; readonly product: string | null } | null
  /** The states (LineStands.token) in which a person chose it, or said that it stays. */
  readonly seen: ReadonlySet<string>
}
export interface PrintingLine {
  readonly id: string
  /** Which product, in which colour. */
  readonly product: string
  readonly addedAt: number
  /** When its product was changed the last time; null: never. */
  readonly productAt: number | null
  readonly shows: ShownDesign | null
  /** Every design it ever had, also the ones that do not print any more and its own pages (but a page that is a whole drawing): a question about one of them is about this line. */
  readonly own: readonly Keys[]
}
export interface DesignFacts {
  /** The newest first. */
  readonly questions: readonly Question[]
  /** The picture of the order that a person chose; null: none. */
  readonly picture: { readonly id: string; readonly keys: Keys; readonly at: number } | null
  /** The whole drawings that went to the printer. */
  readonly printed: readonly { readonly at: number; readonly files: readonly Keys[] }[]
  readonly lines: readonly PrintingLine[]
}

/** What the page of a line is older than. */
export type OlderThan = 'YES' | 'WAITS' | 'NO' | 'PICTURE' | 'PRODUCT' | 'GONE'
export interface LineStands {
  /** `FRESH`: nothing to ask. `OLD`: it prints something from before. `NONE`: it prints nothing, and there is an approved drawing. `QUIET`: it prints nothing, and there is none. */
  readonly state: 'FRESH' | 'OLD' | 'NONE' | 'QUIET'
  readonly than: OlderThan | null
  /** Everything that could change this line, as it is now: what is chosen with it is fresh until one of them changes. */
  readonly token: string
}

const belongsTo = (line: PrintingLine, keys: Keys): boolean => line.own.some((own) => isSame(own, keys))
/** What the question showed of the whole order: not only the design of one line. */
const wholeOf = (facts: DesignFacts, question: Question): readonly AskedFile[] => question.files.filter((file) => !facts.lines.some((line) => belongsTo(line, file.keys)))
/** Whether the question says anything about this line. One that showed only the designs of other lines does not; one that showed nothing neither. */
const speaksOf = (facts: DesignFacts, question: Question, line: PrintingLine): boolean =>
  question.files.length > 0 && (question.line !== null ? question.line === line.id : wholeOf(facts, question).length > 0 || question.files.some((file) => belongsTo(line, file.keys)))

/** The order's picture, where it is news after this question: not what was asked, and not the design of one line. */
function newsOf(facts: DesignFacts, question: Question | null): DesignFacts['picture'] {
  const { picture } = facts
  if (!picture || facts.lines.some((line) => belongsTo(line, picture.keys))) return null
  if (question && (picture.at <= question.askedAt || question.files.some((file) => isSame(file.keys, picture.keys)))) return null
  return picture
}

function standOf(facts: DesignFacts, line: PrintingLine): LineStands {
  const words = facts.questions.filter((question) => speaksOf(facts, question, line))
  const last = words[0] ?? null
  const picture = newsOf(facts, last)
  const token = JSON.stringify([last ? [last.id, last.answer, last.files.flatMap((file) => (file.goneAt === null ? [file.id] : []))] : null, picture?.id ?? null, line.product])
  const { shows } = line
  const answered = (state: LineStands['state'], than: OlderThan | null = null): LineStands => ({ state, than, token })
  if (!shows) {
    // From the first yes to a drawing on: then a product that starts without a page of it is no small thing.
    if (!words.some((question) => question.answer === 'YES' && question.files.some((file) => file.prints))) return answered('QUIET')
    const drawing = last!.files.filter((file) => file.prints && file.goneAt === null)
    const onPaper = last!.answer !== 'NO' && !picture && drawing.length > 0 && facts.printed.some((print) => print.at >= Math.max(line.addedAt, line.productAt ?? 0) && drawing.every((file) => print.files.some((keys) => isSame(keys, file.keys))))
    return onPaper ? answered('FRESH') : answered('NONE', last!.answer === 'NO' ? 'NO' : null)
  }
  if (shows.seen.has(token)) return answered('FRESH')
  const { page } = shows
  // The customer was asked about this very page or design; or about the drawing that the page is of, and the page was chosen for this very product.
  const there = last && !picture && last.answer !== 'NO' ? last.files.filter((file) => file.goneAt === null) : []
  const itself = (page === null || !isSame(shows.keys, page.of)) && there.some((file) => isSame(file.keys, shows.keys)) && (line.productAt ?? 0) <= Math.max(last!.at, shows.at)
  if (itself || (page !== null && page.product === line.product && there.some((file) => isSame(file.keys, page.of)))) return answered('FRESH')
  // A design that was put on the line by hand was chosen at that moment.
  const changedAt = Math.max(last?.at ?? 0, ...(last?.files ?? []).map((file) => file.goneAt ?? 0), picture?.at ?? 0, line.productAt ?? 0)
  if (page === null && shows.at >= changedAt) return answered('FRESH')
  const otherProduct = page ? page.product !== line.product : (line.productAt ?? 0) > shows.at
  const than = otherProduct ? 'PRODUCT' : picture ? 'PICTURE' : !last || (last.answer !== 'NO' && last.files.every((file) => file.goneAt !== null)) ? 'GONE' : last.answer
  return answered('OLD', than)
}

export interface DesignStands {
  readonly lines: ReadonlyMap<string, LineStands>
  /** The approved drawing whose pages can be given to the products, by its files; empty: none, or the customer's last word about it is no plain yes. */
  readonly offered: readonly string[]
  /** The same, and the order got no other picture since: this drawing must be on paper. */
  readonly approved: readonly string[]
}

/** Where every line stands (the head of this file has the rule). */
export function designStands(facts: DesignFacts): DesignStands {
  const whole = facts.questions.find((question) => question.line === null && wholeOf(facts, question).length > 0) ?? null
  const offered = whole?.answer === 'YES' ? wholeOf(facts, whole).flatMap((file) => (file.prints && file.goneAt === null ? [file.id] : [])) : []
  return { lines: new Map(facts.lines.map((line) => [line.id, standOf(facts, line)])), offered, approved: newsOf(facts, whole) ? [] : offered }
}
