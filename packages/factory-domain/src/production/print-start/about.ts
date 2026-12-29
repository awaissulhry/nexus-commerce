import { isAboutIt, isSame, speaksOf, type DesignFacts, type Keys, type PrintingLine, type Question } from './fresh'

/**
 * What one question to the customer about a design is about, for whoever takes its answer back: which products of the order it speaks of, for which of them it is
 * the last word, and what was made with its drawing already. Pure; the same facts and the same words as the rule of the print (./fresh.ts).
 */

const questionOf = (facts: DesignFacts, id: string): Question | null => facts.questions.find((question) => question.id === id) ?? null
/** Asked about this very product (the rule by which each gets its own drawing); one that showed no file, or only drawings of products that are gone, is about all it was asked on. */
const reaches = (facts: DesignFacts, question: Question, line: PrintingLine): boolean =>
  facts.lines.some((one) => isAboutIt(facts, question, one)) ? isAboutIt(facts, question, line) : question.line === null || question.line === line.id

/** The products for which nothing newer was asked about a design; none: a newer question took its place for all of them. */
export function lastWordFor(facts: DesignFacts, id: string): readonly string[] {
  return facts.lines.filter((line) => facts.questions.find((question) => reaches(facts, question, line))?.id === id).map((line) => line.id)
}

/** Whether one of these questions speaks of a product that this one speaks of too. A question that nobody knows any more says yes: better asked once too often. */
export function isAboutTheSame(facts: DesignFacts, id: string, others: readonly string[]): boolean {
  const question = questionOf(facts, id)
  return others.some((other) => {
    const newer = questionOf(facts, other)
    return !question || !newer || facts.lines.length === 0 || facts.lines.some((line) => reaches(facts, question, line) && reaches(facts, newer, line))
  })
}

const drawingOf = ({ page, keys }: NonNullable<PrintingLine['shows']>): Keys => page?.of ?? keys
/** Whether what the line prints is this drawing, or a page of it. */
const showsIt = ({ shows }: PrintingLine, question: Question): boolean => shows !== null && question.files.some((file) => isSame(drawingOf(shows), file.keys) || isSame(drawingOf(shows), file.from))
/** Since when the line prints what it prints. */
const putAt = ({ shows, addedAt }: PrintingLine): number => shows?.at ?? addedAt
/** It prints another one, and did so before that moment already. What was put on it later says nothing about what was made before. */
const hadAnother = (line: PrintingLine, question: Question, at: number): boolean => line.shows !== null && putAt(line) <= at && !showsIt(line, question)
/** When the customer was asked about the same drawing the first time: it is asked again after a change of mind, and what was made in between was made with it. */
const firstAsked = (facts: DesignFacts, question: Question): number =>
  Math.min(question.askedAt, ...facts.questions.filter((other) => other.files.some((file) => question.files.some((own) => isSame(file.keys, own.keys)))).map((other) => other.askedAt))

export interface DoneWith {
  /** The prints of pages that stand: when, and of which lines. */
  readonly prints: readonly { readonly at: number; readonly lines: readonly string[] }[]
  /** Every cut of a line. */
  readonly cuts: readonly { readonly line: string; readonly at: number }[]
}
export interface MadeWith {
  /** The last print of it; null: it was never printed. `lines`: of which products; none: the whole drawing. */
  readonly print: { readonly at: number; readonly lines: readonly string[] } | null
  /** The products that were cut with it, each since when. */
  readonly cut: readonly { readonly line: string; readonly since: number }[]
}

/**
 * What was printed and cut with the drawing of this question, whichever question it was asked with first: of a product that shows it, since it was put there; of
 * every other product it may have been for, since the customer was first asked about it, unless that product had another drawing by then; the whole drawing, by
 * what is in it. What was made before, or with the drawing of another product, was not made with this one. Where nobody can know, it is said.
 */
export function madeWith(facts: DesignFacts, id: string, done: DoneWith): MadeWith {
  const question = questionOf(facts, id)
  if (!question) return { print: null, cut: [] }
  const asked = firstAsked(facts, question)
  const isIt = (lineId: string, at: number): boolean => {
    const line = facts.lines.find((one) => one.id === lineId)
    if (!line) return false
    if (showsIt(line, question) && at >= putAt(line)) return true
    return at >= asked && (reaches(facts, question, line) || speaksOf(facts, question, line)) && !hadAnother(line, question, at)
  }
  const pages = done.prints.map(({ at, lines }) => ({ at, lines: lines.filter((line) => isIt(line, at)) })).filter(({ lines }) => lines.length > 0)
  const whole = facts.printed.filter(({ files }) => files.some((keys) => question.files.some((file) => isSame(keys, file.keys)))).map(({ at }) => ({ at, lines: [] as string[] }))
  const since = new Map<string, number>()
  for (const { line, at } of done.cuts) if (isIt(line, at)) since.set(line, Math.min(at, since.get(line) ?? at))
  return {
    print: [...pages, ...whole].sort((a, b) => b.at - a.at)[0] ?? null,
    cut: facts.lines.flatMap(({ id: line }) => (since.has(line) ? [{ line, since: since.get(line)! }] : [])),
  }
}
