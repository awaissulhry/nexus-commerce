/**
 * ONE RULE for what prints of a design, line by line: the print is silent about a line only when the page or the design it prints was chosen by a person, or
 * approved by the customer, AFTER the last thing that could change it. That is: a new picture of the order, a new question or answer about a drawing, a drawing
 * that was taken away, another product on the line. Everything else is asked by name. A line that prints nothing is asked about from the first drawing the
 * customer said yes to, until the whole drawing went to the printer. A design of several pages prints one of them: a person says which.
 *
 * What a line can GET is decided here too, one word per product: a yes to a drawing that came for one product says nothing about the drawing of another one. Pure: times are milliseconds, `keys` say what is in a file.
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
  /** "Keep this page"; else it was chosen or put there. */
  readonly kept: boolean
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
  /** The designs that lie on it now, by what is in them, and since when: a page of one of them is a page of its own design, whichever copy it was taken out of. */
  readonly designs: readonly { readonly keys: Keys; readonly since: number }[]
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
  /** Its page is of the newest drawing that the customer said yes to for this line. */
  readonly newest: boolean
}

const belongsTo = (line: PrintingLine, from: Keys): boolean => isSame(line.own, from)
const isOfALine = (facts: DesignFacts, file: AskedFile): boolean => facts.lines.some((line) => belongsTo(line, file.from))
/** It came for this line, or is its design. */
const isFor = (line: PrintingLine, from: Keys): boolean => belongsTo(line, from) || isSame(line.cameFor, from)
/** For this line it is a drawing of its own, or one of the order that came for no line. The drawing of another line is none. */
const canBeFor = (facts: DesignFacts, line: PrintingLine, from: Keys): boolean => isFor(line, from) || isForNoLine(facts, from)
const isForNoLine = (facts: DesignFacts, from: Keys): boolean => !facts.lines.some((line) => isFor(line, from))
/** Asked about this very line: about it alone, or with a drawing that is for it or for no line. */
export const isAboutIt = (facts: DesignFacts, question: Question, line: PrintingLine): boolean =>
  question.files.length > 0 && (question.line !== null ? question.line === line.id : question.files.some((file) => canBeFor(facts, line, file.from)))
/** What the question showed of the whole order: not only the design of one line, or the design of one line that is the order's picture. */
const wholeOf = (facts: DesignFacts, question: Question): readonly AskedFile[] => question.files.filter((file) => file.picture || !isOfALine(facts, file))
/** A design that a person of the office put on the line itself: the picture of the order, when it is another line's design, says nothing about it. */
const hasOwnDesign = (line: PrintingLine): boolean => line.shows !== null && line.shows.at !== null && (line.shows.page === null || isPageOfOwn(line))
/** The design on the line itself that its page was taken out of; null: a page of the order's drawing, or no page. */
export const ownDesignOf = (line: PrintingLine): PrintingLine['designs'][number] | null => (line.shows?.page ? designWith(line, line.shows.page.of) : null)
/** The same design can have been put there twice: the last time counts. */
const designWith = ({ designs }: PrintingLine, content: Keys): PrintingLine['designs'][number] | null => designs.filter((design) => isSame(design.keys, content)).sort((a, b) => b.since - a.since)[0] ?? null
const isPageOfOwn = (line: PrintingLine): boolean => ownDesignOf(line) !== null
/** Whether the question says anything about this line. One that showed only the designs of other lines does not; one that showed nothing neither. */
export const speaksOf = (facts: DesignFacts, question: Question, line: PrintingLine): boolean =>
  question.files.length > 0 && (question.line !== null ? question.line === line.id : question.files.some((file) => canBeFor(facts, line, file.from) || file.picture || !isOfALine(facts, file)))

/** The order's picture, where it is news after this question: not what was asked, and not the design of another line. `own`: for a line that has a design of its own. */
function newsOf(facts: DesignFacts, question: Question | null, line: PrintingLine | null, own = false): DesignFacts['picture'] {
  const { picture } = facts
  // What the order began with is no news for what it began with: it is, once somebody was asked.
  if (!picture || (line && !question && picture.at <= line.addedAt)) return null
  if (!(line && belongsTo(line, picture.from)) && facts.lines.some((other) => belongsTo(other, picture.from))) return null
  // Nor is a drawing that came for another line, for one that has a design of its own.
  if (line && own && !canBeFor(facts, line, picture.from)) return null
  if (question && (picture.at <= question.askedAt || question.files.some((file) => isSame(file.keys, picture.keys)))) return null
  return picture
}

/** The place of the newest question whose yes stands for this line: about the line itself; only where there was none, the picture of the order that is another line's. -1: none. */
function yesFor(facts: DesignFacts, line: PrintingLine): number {
  const own = facts.questions.findIndex((question) => question.answer === 'YES' && isAboutIt(facts, question, line))
  return own >= 0 ? own : facts.questions.findIndex((question) => question.answer === 'YES' && question.line === null && wholeOf(facts, question).length > 0)
}
/** The place of the newest question that showed this content; -1: none that stands. */
const newestWith = (facts: DesignFacts, ...contents: readonly Keys[]): number => facts.questions.findIndex((question) => question.files.some((file) => contents.some((keys) => isSame(file.keys, keys))))

/** Whether the page of this line is of the newest drawing with their yes for it, or of something newer; null: no page, or no yes to hold it against. */
function isOfNewest(facts: DesignFacts, line: PrintingLine): boolean | null {
  const page = line.shows?.page
  if (!page) return null
  const own = ownDesignOf(line)
  // The design on the line itself: only what they said about this very line counts, and it can have come after that.
  const yes = facts.questions[own ? facts.questions.findIndex((question) => question.answer === 'YES' && isAboutIt(facts, question, line)) : yesFor(facts, line)]
  if (!yes) return null
  // They saw the drawing, or this very page of it.
  const contents = [page.of, line.shows!.keys]
  if (yes.files.some((file) => contents.some((keys) => isSame(file.keys, keys)))) return true
  if (own) return own.since >= yes.at
  const asked = newestWith(facts, ...contents)
  return asked >= 0 && asked < facts.questions.indexOf(yes) && facts.questions[asked]!.answer === 'YES'
}

/** Whether the newest yes for this line is to another drawing than what it prints, and came after a person put or kept that. */
function isOvertaken(facts: DesignFacts, line: PrintingLine): boolean {
  const { shows } = line
  if (!shows) return false
  const yes = facts.questions[hasOwnDesign(line) ? facts.questions.findIndex((question) => question.answer === 'YES' && isAboutIt(facts, question, line)) : yesFor(facts, line)]
  const contents = [shows.keys, ...(shows.page ? [shows.page.of] : [])]
  if (!yes || isOfNewest(facts, line) === true || yes.files.some((file) => contents.some((keys) => isSame(file.keys, keys)))) return false
  const put = shows.page ? 0 : Math.max(shows.at ?? 0, designWith(line, shows.keys)?.since ?? 0)
  return yes.at > Math.max(put, ...shows.seen.flatMap((said) => (said.kept ? [said.at] : [])))
}

/** A token in its parts (LineStands.token). One of before has one picture for both. */
function partsOf(token: string): { readonly word: string; readonly forAll: string; readonly forOwn: string } {
  const end = token.lastIndexOf('#') + 1
  const [forAll = '', forOwn = forAll] = token.slice(end).split('^')
  return { word: token.slice(0, end), forAll, forOwn }
}

function standOf(facts: DesignFacts, line: PrintingLine): LineStands {
  const stand = standsAsItIs(facts, line)
  if (line.shows === null || line.shows.page !== null || !line.shows.several) return stand
  return stand.state === 'FRESH' ? { ...stand, state: 'OLD', than: 'WHICH', which: true } : { ...stand, which: true }
}
/** The same, as if each design had one page. */
function standsAsItIs(facts: DesignFacts, line: PrintingLine): LineStands {
  const all = facts.questions.filter((question) => speaksOf(facts, question, line))
  // The picture of the order that is another line's drawing says nothing about a design that a person put on this one.
  const isOwn = hasOwnDesign(line)
  const words = isOwn ? all.filter((question) => isAboutIt(facts, question, line)) : all
  const last = words[0] ?? null
  const { shows } = line
  // The token knows nothing of what the line prints: it stays the same when a person chooses.
  const wordOf = (question: Question) => [question.id, question.answer, question.files.flatMap((file) => (file.goneAt === null ? [file.id] : []))]
  // The last word about this very line is in it too, where the last one of all was about the drawing of another line.
  const own = facts.questions.find((question) => isAboutIt(facts, question, line))
  const [ofAll, aboutLine] = [all[0], own].map((question) => JSON.stringify(question ? wordOf(question) : null))
  const word = `${ofAll}~${aboutLine}@${line.product}#`
  // So is the picture: held against the last word of all, and against the last one about this very line. Which of the two counts, what it prints says later.
  const [forAll, forOwn] = [newsOf(facts, all[0] ?? null, line), newsOf(facts, own ?? null, line, true)]
  const token = `${word}${forAll?.id ?? ''}^${forOwn?.id ?? ''}`
  const news = isOwn ? forOwn : forAll
  // The order's picture is this very design: no news for it.
  const picture = shows && news && isSame(shows.keys, news.keys) ? null : news
  const isNewest = isOfNewest(facts, line)
  const newest = isNewest === true && !isPageOfOwn(line)
  const answered = (state: LineStands['state'], than: OlderThan | null = null, said: Question['answer'] | null = last?.answer ?? null): LineStands => ({ state, than, last: said, token, question: all[0]?.id ?? null, which: false, newest })
  if (!shows) {
    // From the first yes to a drawing on: then a product that starts without a page of it is no small thing.
    if (!words.some((question) => question.answer === 'YES' && question.files.some((file) => file.prints))) return answered('QUIET')
    const drawing = last!.files.filter((file) => file.prints && file.goneAt === null)
    const onPaper = last!.answer !== 'NO' && drawing.length > 0 && facts.printed.some((print) => print.at >= Math.max(line.addedAt, line.productAt ?? 0, picture?.at ?? 0) && drawing.every((file) => print.files.some((keys) => isSame(keys, file.keys))))
    return onPaper ? answered('FRESH') : answered('NONE', last!.answer === 'NO' ? 'NO' : null)
  }
  const { page } = shows
  // Their last answer to the very drawing that prints is no yes, since a person chose it: whatever was asked since, also when they were asked about it again and have not said yes.
  const contents = [shows.keys, ...(page ? [page.of] : [])]
  const about = facts.questions.find((question) => question.answer !== 'WAITS' && question.files.some((file) => contents.some((keys) => isSame(file.keys, keys))))
  if (about?.answer === 'NO' && about.at > Math.max(shows.at ?? 0, ...shows.seen.map((said) => said.at))) return answered('OLD', 'NO', 'NO')
  // Chosen of a drawing that is older than the newest yes for this line: a person may, and the print says it. That it stays is another word than that it was chosen.
  if (isNewest === false && shows.seen.every((said) => !said.kept)) return answered('OLD', 'YES')
  const seen = shows.seen.map(({ at, token }) => { const { word, forAll, forOwn } = partsOf(token); return { at, word, picture: isOwn ? forOwn : forAll } })
  // Of a design of its own, or a page of it, only the word about this very line counts. Without another picture now, it does not matter which one the order had when a person said it.
  const counts = (said: string): string => (isOwn ? said.slice(said.indexOf('~')) : said)
  if (seen.some((said) => counts(said.word) === counts(word) && (!picture || said.picture === picture.id || (isOwn && said.at > picture.at)))) return answered('FRESH')
  const chosenAt = shows.at ?? 0
  // The customer was asked about this very page or design; or about the drawing that the page is of, and the page was chosen for this very product.
  const there = last && last.answer !== 'NO' ? last.files.filter((file) => file.goneAt === null) : []
  const itself = (page === null || !isSame(shows.keys, page.of)) && there.some((file) => isSame(file.keys, shows.keys))
  const ofIt = page !== null && page.product === line.product && there.some((file) => isSame(file.keys, page.of))
  // A newer drawing had their yes since a person chose this one: that they are asked about it again is no yes to it.
  const overtaken = isOvertaken(facts, line)
  // A question that shows this very design changes nothing about it: what was said before it, with this picture and this product, still holds.
  if (!overtaken && (itself || ofIt) && seen.some((said) => said.word.endsWith(`@${line.product}#`) && said.picture === (news?.id ?? ''))) return answered('FRESH')
  if (!overtaken && !picture && (ofIt || (itself && (line.productAt ?? 0) <= Math.max(last!.at, chosenAt)))) return answered('FRESH')
  // A design that was put on the line by hand was chosen at that moment. A question that shows this very design changes nothing about it.
  const changedAt = Math.max(itself && !overtaken ? 0 : (last?.at ?? 0), ...(last?.files ?? []).map((file) => file.goneAt ?? 0), picture?.at ?? 0, line.productAt ?? 0, shows.at === null ? (line.chosenAt ?? 0) : 0)
  if (page === null && chosenAt >= changedAt) return answered('FRESH')
  // Said while a question stood that was withdrawn since: then the time tells.
  if (shows.seen.some((said) => said.question !== null && said.at >= changedAt && !facts.questions.some((question) => question.id === said.question))) return answered('FRESH')
  const otherProduct = page ? page.product !== line.product : (line.productAt ?? 0) > chosenAt
  const than = otherProduct ? 'PRODUCT' : picture ? 'PICTURE' : page === null && shows.at === null && last?.answer !== 'NO' && last?.answer !== 'WAITS' ? 'NOBODY' : !last || (last.answer !== 'NO' && last.files.every((file) => file.goneAt !== null)) ? 'GONE' : last.answer
  return answered('OLD', than)
}

/** An approved drawing whose pages a line can get. */
export interface Offer {
  readonly fileId: string
  /** When they said yes to it. */
  readonly yesAt: number
  /** A newer drawing has their yes for this line: only by a person's own word. */
  readonly older: boolean
  /** Nothing came after the yes that can be for this line, and it is for this line alone: its one page is filled in. */
  readonly fill: boolean
}
export interface DesignStands {
  readonly lines: ReadonlyMap<string, LineStands>
  /** What each line can get, the newest first. */
  readonly offers: ReadonlyMap<string, readonly Offer[]>
  /** The approved drawing of the whole order, by its files, while the order has no newer picture: this drawing must be on paper. Empty: none, or the customer's last word about it is no plain yes. */
  readonly approved: readonly string[]
}

/**
 * The drawing with the last word about this line, when that is a yes. What came for the line itself, and the order's own drawing, while the yes to it stands, also
 * when something else was asked since. And the picture of the order that is another line's drawing, when its yes is the newest of all: it can show this one too. A person chooses.
 */
function offersOf(facts: DesignFacts, line: PrintingLine): Offer[] {
  const { questions, picture } = facts
  const yes = yesFor(facts, line)
  const out: Offer[] = []
  const offer = (at: number, mine: (file: AskedFile) => boolean, fill = false): void => {
    const question = questions[at]
    if (question?.answer !== 'YES') return
    for (const file of question.files) if (mine(file) && file.prints && file.goneAt === null && !out.some((one) => one.fileId === file.id)) out.push({ fileId: file.id, yesAt: question.at, older: at > yes, fill })
  }
  const last = questions.findIndex((question) => isAboutIt(facts, question, line))
  const top = questions[last]
  const mine = (file: AskedFile): boolean => top?.line === line.id || canBeFor(facts, line, file.from)
  const newPicture = picture !== null && top !== undefined && picture.at > top.askedAt && canBeFor(facts, line, picture.from) && !top.files.some((file) => isSame(file.keys, picture.keys))
  offer(last, mine, !newPicture && (facts.lines.length === 1 || top?.files.filter(mine).every((file) => isFor(line, file.from)) === true))
  offer(questions.findIndex((question) => question.files.some((file) => isFor(line, file.from))), (file) => isFor(line, file.from))
  // The order's own drawing, where they were asked about one page or design of this line since.
  offer(questions.findIndex((question) => question.line === null && question.files.some((file) => isForNoLine(facts, file.from))), (file) => isForNoLine(facts, file.from))
  const others = questions.findIndex((question) => question.line === null && !isAboutIt(facts, question, line) && wholeOf(facts, question).length > 0)
  if (last < 0 || others < last) offer(others, (file) => file.picture || !isOfALine(facts, file))
  return out
}

/** Where every line stands (the head of this file has the rule). */
export function designStands(facts: DesignFacts): DesignStands {
  const whole = facts.questions.find((question) => question.line === null && wholeOf(facts, question).length > 0) ?? null
  const offered = whole?.answer === 'YES' ? wholeOf(facts, whole).flatMap((file) => (file.prints && file.goneAt === null ? [file.id] : [])) : []
  return {
    lines: new Map(facts.lines.map((line) => [line.id, standOf(facts, line)])),
    offers: new Map(facts.lines.map((line) => [line.id, offersOf(facts, line)])),
    approved: newsOf(facts, whole, null) ? [] : offered,
  }
}
