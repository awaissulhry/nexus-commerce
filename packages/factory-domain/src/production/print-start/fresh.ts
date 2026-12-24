/**
 * ONE RULE for what prints of a design, line by line: the print is silent about a line only when the page or the design it prints was chosen by a person, or
 * approved by the customer, AFTER the last thing that could change it. That is: a new picture of the order, a new question or answer about a drawing, a drawing
 * that was taken away, another product on the line. Everything else is asked by name. A line that prints nothing is asked about from the first drawing the
 * customer said yes to, until the whole drawing went to the printer. A design of several pages prints one of them: a person says which. Pure: times are milliseconds, `keys` say what is in a file.
 */

/** Its content, and the files it is a copy of: two files with one key in common are the same drawing. */
export type Keys = readonly string[]
export const isSame = (a: Keys, b: Keys): boolean => a.some((key) => b.includes(key))

export interface AskedFile {
  readonly id: string
  readonly keys: Keys
  /** Itself and the file it is a copy of. A copy of a line's design is about that line; the same drawing that came another way is about the order. */
  readonly from: Keys
  /** When it was taken away; null: it is there. */
  readonly goneAt: number | null
  /** A PDF or a picture: a printer can show it. */
  readonly prints: boolean
  /** When they were asked it was the picture that a person chose for the order. Then it stands for the whole order, also when it is the design of one line; a page that was taken out of a drawing never does. */
  readonly picture: boolean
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
/** That a person chose it, or said that it stays: in which state (LineStands.token), after which question, and when. */
export interface SaidOnIt {
  readonly token: string
  readonly question: string | null
  readonly at: number
}
/** What a line prints. */
export interface ShownDesign {
  readonly fileId: string
  readonly keys: Keys
  /** When a person of the office put it on the line; null: nobody did. The customer sent it, or the app copied what they sent: it prints until somebody says something else, and any word about the order is newer. */
  readonly at: number | null
  /** A page that was taken out of an approved drawing: of which one, and for which product it was chosen; null: a design that was put on the line by hand. */
  readonly page: { readonly of: Keys; readonly product: string | null } | null
  /** The file has more than one page, and one of them prints. */
  readonly several: boolean
  readonly seen: readonly SaidOnIt[]
}
export interface PrintingLine {
  readonly id: string
  /** Which product, in which colour. */
  readonly product: string
  readonly addedAt: number
  /** When its product was changed the last time; null: never. */
  readonly productAt: number | null
  readonly shows: ShownDesign | null
  /** When a person of the office last put a design on this line, or said that one stays, whichever it was; null: never. A file of the customer that came after it took its place. */
  readonly chosenAt: number | null
  /** Every design file it ever had, also the ones that do not print any more, each with the file of a line that it was copied from. What was copied FROM one of them is about this line; a drawing of the order that was put on this line is still the order's. */
  readonly own: Keys
  /** Every file that came for this line, also one that nobody made its design. */
  readonly cameFor: Keys
}
export interface DesignFacts {
  /** The newest first. */
  readonly questions: readonly Question[]
  /** The picture of the order that a person chose; null: none. */
  readonly picture: { readonly id: string; readonly keys: Keys; readonly from: Keys; readonly at: number } | null
  /** The whole drawings that went to the printer. */
  readonly printed: readonly { readonly at: number; readonly files: readonly Keys[] }[]
  readonly lines: readonly PrintingLine[]
}

/** What the page of a line is older than. `WHICH`: than nothing, but its design has several pages and nobody said which one prints. */
export type OlderThan = 'YES' | 'WAITS' | 'NO' | 'PICTURE' | 'PRODUCT' | 'GONE' | 'NOBODY' | 'WHICH'
export interface LineStands {
  /** `FRESH`: nothing to ask. `OLD`: it prints something from before. `NONE`: it prints nothing, and there is an approved drawing. `QUIET`: it prints nothing, and there is none. */
  readonly state: 'FRESH' | 'OLD' | 'NONE' | 'QUIET'
  readonly than: OlderThan | null
  /** What the customer said last about this line; null: nobody asked. */
  readonly last: Question['answer'] | null
  /** Everything that could change this line, as it is now: what is chosen with it is fresh until one of them changes. */
  readonly token: string
  /** The question it stands on; null: none. */
  readonly question: string | null
  /** It prints a design of its own that has several pages: a person says which one; that it stays as it is says nothing. */
  readonly which: boolean
}

const belongsTo = (line: PrintingLine, from: Keys): boolean => isSame(line.own, from)
const isOfALine = (facts: DesignFacts, file: AskedFile): boolean => facts.lines.some((line) => belongsTo(line, file.from))
/** What the question showed of the whole order: not only the design of one line, or the design of one line that is the order's picture. */
const wholeOf = (facts: DesignFacts, question: Question): readonly AskedFile[] => question.files.filter((file) => file.picture || !isOfALine(facts, file))
/** A design that a person of the office put on the line itself: the picture of the order, when it is another line's design, says nothing about it. */
const hasOwnDesign = (line: PrintingLine): boolean => line.shows !== null && line.shows.at !== null && (line.shows.page === null || isPageOfOwn(line))
/** It prints a page of the design that lies on the line itself. */
const isPageOfOwn = ({ shows, own }: PrintingLine): boolean => shows !== null && shows.page !== null && isSame(own, shows.page.of)
/** Whether the question says anything about this line. One that showed only the designs of other lines does not; one that showed nothing neither. */
const speaksOf = (facts: DesignFacts, question: Question, line: PrintingLine): boolean =>
  question.files.length > 0 && (question.line !== null ? question.line === line.id : question.files.some((file) => !isOfALine(facts, file) || belongsTo(line, file.from) || (file.picture && !hasOwnDesign(line))))

/** The order's picture, where it is news after this question: not what was asked, and not the design of another line. */
function newsOf(facts: DesignFacts, question: Question | null, line: PrintingLine | null): DesignFacts['picture'] {
  const { picture } = facts
  // What the order began with is no news for what it began with: it is, once somebody was asked.
  if (!picture || (line && !question && picture.at <= line.addedAt)) return null
  if (!(line && belongsTo(line, picture.from)) && facts.lines.some((other) => belongsTo(other, picture.from))) return null
  if (question && (picture.at <= question.askedAt || question.files.some((file) => isSame(file.keys, picture.keys)))) return null
  return picture
}

function standOf(facts: DesignFacts, line: PrintingLine): LineStands {
  const stand = standsAsItIs(facts, line)
  if (line.shows === null || line.shows.page !== null || !line.shows.several) return stand
  return stand.state === 'FRESH' ? { ...stand, state: 'OLD', than: 'WHICH', which: true } : { ...stand, which: true }
}
/** The same, as if each design had one page. */
function standsAsItIs(facts: DesignFacts, line: PrintingLine): LineStands {
  const words = facts.questions.filter((question) => speaksOf(facts, question, line))
  const last = words[0] ?? null
  const { shows } = line
  const news = newsOf(facts, last, line)
  // The token knows nothing of what the line prints: it stays the same when a person chooses.
  const word = `${JSON.stringify([last ? [last.id, last.answer, last.files.flatMap((file) => (file.goneAt === null ? [file.id] : []))] : null])}@${line.product}#`
  const token = word + (news?.id ?? '')
  // The order's picture is this very design: no news for it.
  const picture = shows && news && isSame(shows.keys, news.keys) ? null : news
  const answered = (state: LineStands['state'], than: OlderThan | null = null): LineStands => ({ state, than, last: last?.answer ?? null, token, question: last?.id ?? null, which: false })
  if (!shows) {
    // From the first yes to a drawing on: then a product that starts without a page of it is no small thing.
    if (!words.some((question) => question.answer === 'YES' && question.files.some((file) => file.prints))) return answered('QUIET')
    const drawing = last!.files.filter((file) => file.prints && file.goneAt === null)
    const onPaper = last!.answer !== 'NO' && drawing.length > 0 && facts.printed.some((print) => print.at >= Math.max(line.addedAt, line.productAt ?? 0, picture?.at ?? 0) && drawing.every((file) => print.files.some((keys) => isSame(keys, file.keys))))
    return onPaper ? answered('FRESH') : answered('NONE', last!.answer === 'NO' ? 'NO' : null)
  }
  // Without another picture now, it does not matter which one the order had when a person said it.
  if (shows.seen.some((said) => (picture ? said.token === token : said.token.startsWith(word)))) return answered('FRESH')
  const { page } = shows
  const chosenAt = shows.at ?? 0
  // The customer was asked about this very page or design; or about the drawing that the page is of, and the page was chosen for this very product.
  const there = last && last.answer !== 'NO' ? last.files.filter((file) => file.goneAt === null) : []
  const itself = (page === null || !isSame(shows.keys, page.of)) && there.some((file) => isSame(file.keys, shows.keys))
  const ofIt = page !== null && page.product === line.product && there.some((file) => isSame(file.keys, page.of))
  // A question that shows this very design changes nothing about it: what was said before it, with this picture and this product, still holds.
  if ((itself || ofIt) && shows.seen.some((said) => said.token.endsWith(`@${line.product}#${news?.id ?? ''}`))) return answered('FRESH')
  if (!picture && (ofIt || (itself && (line.productAt ?? 0) <= Math.max(last!.at, chosenAt)))) return answered('FRESH')
  // A design that was put on the line by hand was chosen at that moment. A question that shows this very design changes nothing about it.
  const changedAt = Math.max(itself ? 0 : (last?.at ?? 0), ...(last?.files ?? []).map((file) => file.goneAt ?? 0), picture?.at ?? 0, line.productAt ?? 0, shows.at === null ? (line.chosenAt ?? 0) : 0)
  if (page === null && chosenAt >= changedAt) return answered('FRESH')
  // So was a page of the line's own design. The person saw the picture of the order too, for nobody had chosen anything here yet: from that press on it says nothing about this line.
  const nth = (id: string | null): number => facts.questions.findIndex((question) => question.id === id)
  if (isPageOfOwn(line) && chosenAt >= changedAt && (last === null || shows.seen.some((said) => said.question !== null && nth(said.question) >= 0 && nth(said.question) < nth(last.id)))) return answered('FRESH')
  // Said while a question stood that was withdrawn since: then the time tells.
  if (shows.seen.some((said) => said.question !== null && said.at >= changedAt && !facts.questions.some((question) => question.id === said.question))) return answered('FRESH')
  const otherProduct = page ? page.product !== line.product : (line.productAt ?? 0) > chosenAt
  const than = otherProduct ? 'PRODUCT' : picture ? 'PICTURE' : page === null && shows.at === null && last?.answer !== 'NO' && last?.answer !== 'WAITS' ? 'NOBODY' : !last || (last.answer !== 'NO' && last.files.every((file) => file.goneAt !== null)) ? 'GONE' : last.answer
  return answered('OLD', than)
}

export interface DesignStands {
  readonly lines: ReadonlyMap<string, LineStands>
  /** The approved drawing whose pages can be given to the products, by its files; empty: none, or the customer's last word about it is no plain yes. */
  readonly offered: readonly string[]
  /** The same, and the order got no other picture since: this drawing must be on paper. */
  readonly approved: readonly string[]
  /** By line: the approved drawings that came for this very line. They stay its own to choose from while their yes stands, also when another drawing was approved since. */
  readonly ofLine: ReadonlyMap<string, readonly string[]>
}

/** Where every line stands (the head of this file has the rule). */
export function designStands(facts: DesignFacts): DesignStands {
  const whole = facts.questions.find((question) => question.line === null && wholeOf(facts, question).length > 0) ?? null
  const offered = whole?.answer === 'YES' ? wholeOf(facts, whole).flatMap((file) => (file.prints && file.goneAt === null ? [file.id] : [])) : []
  const ofLine = facts.lines.map((line) => {
    const cameFor = (file: AskedFile): boolean => isSame(line.cameFor, file.from)
    const last = facts.questions.find((question) => question.files.some(cameFor))
    return [line.id, last?.answer === 'YES' ? last.files.flatMap((file) => (cameFor(file) && file.prints && file.goneAt === null ? [file.id] : [])) : []] as const
  })
  return { ofLine: new Map(ofLine), lines: new Map(facts.lines.map((line) => [line.id, standOf(facts, line)])), offered, approved: newsOf(facts, whole, null) ? [] : offered }
}
