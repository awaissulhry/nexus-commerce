import { OVERRIDE_REASON, tickPasses } from '@nexus/factory-domain/core/overrides'
import type { MaterialsRead, PrintPreview, PrintProblem, StartBody } from './api'
import { problemGroupsOf, startStateOf, type Said, sameThingOnce } from './model'

/**
 * What "Print and start the work" asks before the press, pure. Everything open stands in the window at once, each thing once:
 *
 *   it stops        the law, money, a hold, the structure: nothing starts until who can solves it
 *   it does not     the pieces of the order this press leaves out (their size is not known yet): said in red, before the press
 *   a tick          the material, the sizes and measures, the product that is not finished, the floor: one tick for each, no words
 *   the design      the customer said no to it, or yes with a change, and nobody asked again: a tick
 *   the drawing     the customer said yes to one drawing of the whole order, and no page of it prints: one press prints it, or a tick starts without
 *   the page        a product has no page of the approved drawing, or one of a drawing before: named, with the door to choose, or a tick
 *   words           what somebody kept back on purpose, or a protective product lacks: the person who goes on says why
 *   the customer    what they asked and nobody answered yet: first of all, with the way to the answer; going on all the same needs the words too
 *   good to know    a warning that asks nothing
 */
export const ASK_KEYS = ['CUSTOMER', 'DESIGN', 'DRAWING', 'PAGE', 'MATERIAL', 'SIZES', 'PRODUCT', 'FLOOR', 'WORDS'] as const
export type AskKey = (typeof ASK_KEYS)[number]

export interface StartAsk {
  readonly key: AskKey
  /** The codes its yes passes. */
  readonly codes: readonly string[]
  readonly problems: readonly PrintProblem[]
}
export interface StartAnswers {
  readonly ticks: Readonly<Partial<Record<AskKey, boolean>>>
  readonly words: string
}
export const NO_ANSWERS: StartAnswers = Object.freeze({ ticks: Object.freeze({}), words: '' })

/** The questions that name products: when they name others after the window read again, the tick from before is not an answer to them. */
const ABOUT_THE_DRAWING: readonly AskKey[] = ['DESIGN', 'DRAWING', 'PAGE']
export const answersAfter = (answers: StartAnswers, before: Pick<PrintPreview, 'drawingSeen'> | null, now: Pick<PrintPreview, 'drawingSeen'>): StartAnswers =>
  before === null || before.drawingSeen === now.drawingSeen ? answers : { ...answers, ticks: Object.fromEntries(Object.entries(answers.ticks).filter(([key]) => !ABOUT_THE_DRAWING.includes(key as AskKey))) }

/** The sizes and the measures of a person. */
const SIZE_CODES: ReadonlySet<string> = new Set(['SIZE_RANGE', 'MEASUREMENTS', 'NO_START_SIZE', 'MEASURES_NOT_COMPARED'])
const askOf = (code: string): AskKey =>
  code === 'CUSTOMER_ASKS' ? 'CUSTOMER' : code === 'DESIGN_NO' ? 'DESIGN' : code === 'DRAWING_NOT_PRINTED' ? 'DRAWING' : code === 'PAGE_BEFORE' || code === 'NO_PAGE' ? 'PAGE' : !tickPasses(code) ? 'WORDS' : code === 'MATERIAL' ? 'MATERIAL' : SIZE_CODES.has(code) ? 'SIZES' : code === 'NO_WORK_CENTRE' ? 'FLOOR' : 'PRODUCT'

type Asked = Pick<PrintPreview, 'state' | 'refused' | 'problems' | 'needsMaterialReason'> & { readonly overrideCodes?: readonly string[] }

/** What asks a yes of this print, in one fixed order; a print that is refused or made asks nothing. */
export function startAsksOf(preview: Asked): StartAsk[] {
  if (preview.state !== 'READY' || preview.refused) return []
  const codes = [...(preview.needsMaterialReason ? ['MATERIAL'] : []), ...(preview.overrideCodes ?? [])]
  const { warnings } = problemGroupsOf(preview.problems)
  // A product without steps passes with the code of a missing work place, and no place is missing: it is the product that is not finished.
  const noSteps = !warnings.some((problem) => problem.code === 'NO_WORK_CENTRE' && !problem.params?.noSteps)
  const keyOf = (code: string): AskKey => (code === 'NO_WORK_CENTRE' && noSteps ? 'PRODUCT' : askOf(code))
  return ASK_KEYS.flatMap((key) => {
    const mine = codes.filter((code) => keyOf(code) === key)
    return mine.length > 0 ? [{ key, codes: mine, problems: warnings.filter((problem) => mine.includes(problem.code)) }] : []
  })
}

/** Answered with the words, not with a tick. */
export const asksWords = (key: AskKey): boolean => key === 'WORDS' || key === 'CUSTOMER'

export const wordsReady = (words: string): boolean => words.trim().length >= OVERRIDE_REASON.min && words.trim().length <= OVERRIDE_REASON.max
export const askAnswered = (ask: Pick<StartAsk, 'key'>, answers: StartAnswers): boolean => (asksWords(ask.key) ? wordsReady(answers.words) : answers.ticks[ask.key] === true)
export const openAsks = (asks: readonly StartAsk[], answers: StartAnswers): number => asks.filter((ask) => !askAnswered(ask, answers)).length

/** Why "Print and start the work" waits (null: it may go): the right, the order's state, what stops it, a point without its yes, a run. */
export function startHeldOf(input: { readonly may: boolean; readonly preview: PrintPreview | null; readonly answers: StartAnswers; readonly busy: boolean }): Said | null {
  if (!input.may) return { key: 'held.noRight' }
  const preview = input.preview
  if (!preview) return { key: 'held.reading' }
  const state = startStateOf(preview)
  if (state === 'printed') return { key: 'held.printed' }
  if (state === 'notConfirmed') return { key: 'held.notConfirmed' }
  if (state === 'refused') return { key: 'held.refused', params: { count: sameThingOnce(problemGroupsOf(preview.problems).mustFix).length } }
  const open = startAsksOf(preview).filter((ask) => !askAnswered(ask, input.answers))
  if (open.some((ask) => !asksWords(ask.key))) return { key: 'held.tick', params: { count: open.length } }
  if (open.length > 0) return { key: 'held.reason', params: { min: OVERRIDE_REASON.min } }
  if (input.busy) return { key: 'held.busy' }
  return null
}

/** The start's body: the version read, every code with its tick or the words; `leaveNoTeam`: the person said no to the one team the window names. */
export function startBodyOf(preview: Asked & Pick<PrintPreview, 'version' | 'onlyTeam' | 'drawingSeen'>, answers: StartAnswers, leaveNoTeam = false): StartBody {
  const codes = startAsksOf(preview).flatMap((ask) => ask.codes)
  const team = leaveNoTeam && preview.onlyTeam ? { noTeam: true as const } : {}
  const seen = preview.drawingSeen === undefined ? {} : { drawingSeen: preview.drawingSeen }
  if (codes.length === 0) return { version: preview.version, ...seen, ...team }
  const ticked = codes.filter((code) => tickPasses(code))
  return { version: preview.version, ...seen, ...team, override: { reason: ticked.length === codes.length ? '' : answers.words.trim(), codes, ...(ticked.length > 0 ? { ticked } : {}) } }
}

/** A line this press leaves out, or a part of it. */
export interface NotStarting {
  readonly line: number | null
  readonly label: string
  /** How many of its pieces; null: all of it. */
  readonly count: number | null
  /** SIZE: no size yet. YES: it waits for the customer's yes to its own first piece. NOTHING: no basket is made of it. */
  readonly why: 'SIZE' | 'YES' | 'NOTHING'
}

/** The checks that say of a line that pieces of it do not start now. */
const LEFT_OUT: Readonly<Record<string, NotStarting['why']>> = { SIZES_TO_FOLLOW: 'SIZE', FIRST_YES_WAITS: 'YES' }

/** The lines whose pieces do not start with this press: a size that is not known yet, or a line that would get no basket. */
export function notStartingOf(preview: Pick<PrintPreview, 'state' | 'problems' | 'pages' | 'baskets' | 'basketsAtPrint'>): NotStarting[] {
  if (preview.state !== 'READY') return []
  const labelOf = (seq: number) => preview.pages.find((page) => page.seq === seq)?.label ?? ''
  const later = preview.problems.filter((problem) => LEFT_OUT[problem.code] !== undefined && typeof problem.params?.line === 'number')
  const out: NotStarting[] = later.map((problem) => ({ line: problem.params!.line as number, label: labelOf(problem.params!.line as number), count: typeof problem.params!.count === 'number' ? problem.params!.count : null, why: LEFT_OUT[problem.code]! }))
  if (!preview.basketsAtPrint || preview.baskets.count === 0) return out
  const makes = new Set(preview.baskets.lines.map((line) => line.salesOrderLineId))
  // A line whose work was released before has its baskets already.
  const nothing = preview.pages.filter((page) => !makes.has(page.salesOrderLineId) && !page.workOrderNumber && !out.some((entry) => entry.line !== null && entry.line === page.seq))
  return [...out, ...nothing.map((page): NotStarting => ({ line: page.seq ?? null, label: page.label, count: null, why: 'NOTHING' }))]
}

/** The warnings that ask nothing: a look at the credit, the way of a line the floor cannot go. A piece that does not start is said in red. */
export function goodToKnowOf(preview: Asked): PrintProblem[] {
  const asked = new Set(startAsksOf(preview).flatMap((ask) => ask.codes))
  return problemGroupsOf(preview.problems).warnings.filter((problem) => !asked.has(problem.code) && LEFT_OUT[problem.code] === undefined)
}

/** The materials that are short, for the names in the window: null while they are read (or could not be): the ask then says it without names. */
export type MaterialRow = MaterialsRead['missing'][number]
