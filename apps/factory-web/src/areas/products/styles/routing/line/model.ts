import { unknownDepartment, type Department } from '../../../../../lib/department/model'
import { stepDepartment, type DeptLook, type Words } from '../route/model'
import type { LineRoute, LineRoutes } from './api'

/**
 * owb-pd6 step 6.4 (S4; design plan § 5v, § 5z; prototype prod.js lineRoutesSec, lineRouteV, lineRouteBack) — the order's "Route of
 * each line", its pure side: where each line's route comes from in words (From the product · Model · For this customer · Its order
 * structure · By a rule · Only this order), what each person may do on a line (sales picks a model; the production manager makes or takes back
 * an exception; once the basket cards are printed every route is read only), and each line's steps as departments. No React, no API.
 */

/** owr-s4-28 RL-5: the design's flag tones (prototype css/v2.css:6-26 `.t-<tone>`; line.css draws them from the DS grid's tones). */
export type SourceTone = 'slate' | 'blue' | 'violet' | 'orange'

/**
 * The source words and the flag's tone (never colour alone: the words say it). owr-s4-28 RL-5 (look S3.md "S2 round 7" RL-5; prototype
 * js/prod.js:279 FROM = { product slate "From the product", brand violet "For this customer", model blue "Model", order orange "Only this
 * order", rule violet "By a rule", struct orange "Its order structure" }): STRUCTURE (an order structure by hand, design `struct`) and
 * RULE (one a structure rule gives, design `rule`) each say their own words.
 */
export const SOURCE_WORDS: Readonly<Record<string, { readonly key: string; readonly tone: SourceTone }>> = Object.freeze({
  REVISION: { key: 'line.source.REVISION', tone: 'slate' },
  MODEL: { key: 'line.source.MODEL', tone: 'blue' },
  CUSTOMER: { key: 'line.source.CUSTOMER', tone: 'violet' },
  STRUCTURE: { key: 'line.source.STRUCTURE', tone: 'orange' },
  RULE: { key: 'line.source.RULE', tone: 'violet' },
  EXCEPTION: { key: 'line.source.EXCEPTION', tone: 'orange' },
})

/** Where a line's route comes from, in words; a source this web does not know yet says "Its route". */
export const sourceOf = (source: string): { readonly key: string; readonly tone: SourceTone } => (Object.hasOwn(SOURCE_WORDS, source) ? SOURCE_WORDS[source]! : { key: 'line.source.other', tone: 'slate' })

/** The route's own name is shown beside the source for a model, a customer's route and an order structure (not for the product's). */
export const showsRouteName = (line: Pick<LineRoute, 'source' | 'routeName'>): boolean => !!line.routeName && ['MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE'].includes(line.source)

export interface LineMay {
  /** Sales: a select of the model routes (orders.manage, before the print, no exception on the line). */
  readonly pick: boolean
  /** The production manager: "Another route for this order…" (the builder in line mode). */
  readonly exception: boolean
  /** The production manager: "Back to the normal route" (an exception is on the line). */
  readonly back: boolean
}

/**
 * What the person may do on a line; nothing on a line with no product, nor once the basket cards are printed (`frozen`) — unless
 * owr-s4-ec (BLOCKS E23) the person prints and starts the work (`may.anyway`): then a change asks "Do it anyway…" with a reason.
 */
export function lineMayOf(answer: Pick<LineRoutes, 'frozen' | 'may'>, line: Pick<LineRoute, 'source' | 'choices' | 'product'>): LineMay {
  const open = (!answer.frozen || answer.may.anyway === true) && line.product !== null
  const excepted = line.source === 'EXCEPTION'
  return {
    pick: open && answer.may.pick && !excepted && line.choices.length > 0,
    exception: open && answer.may.exception && !excepted,
    back: open && answer.may.exception && excepted,
  }
}

/** The section's answer line: before the print (who picks, who makes an exception) or after it ("Fixed at the print of the basket cards"). */
export const answerOfLines = (answer: Pick<LineRoutes, 'frozen'> & { readonly may?: Pick<LineRoutes['may'], 'anyway'> }): Words => ({
  key: !answer.frozen ? 'line.answer.open' : answer.may?.anyway === true ? 'line.answer.frozenAnyway' : 'line.answer.frozen',
})

/** A line's steps as departments, in its route's order; a department no list names is "Department n". */
export function lineDepartments(line: Pick<LineRoute, 'steps'>, looks: readonly DeptLook[], fixed: readonly Department[], unknownWords: (no: number) => string): Department[] {
  return line.steps.map((step) => stepDepartment(looks, step.departmentId, step.number, fixed) ?? unknownDepartment(step.number, unknownWords(step.number)))
}

/**
 * "1 · DEMO-JKT-01 Demo jacket", or the line's number and "No product yet". owr-a-f15b (F15 W10; P prod.js:284 `lineLabel(it, i)`): the
 * order page gives each line's name ("Race suit 1", lib/order-lines/line-label) — given for this line, the title says it.
 */
export function lineTitleOf(line: Pick<LineRoute, 'seq' | 'product'> & { readonly lineId?: string }, lineLabels?: ReadonlyMap<string, string>): Words {
  const label = line.lineId ? lineLabels?.get(line.lineId) : undefined
  if (label) return { key: 'line.label', params: { label } }
  return line.product ? { key: 'line.title', params: { seq: line.seq, product: `${line.product.code} ${line.product.name}` } } : { key: 'line.titleNoProduct', params: { seq: line.seq } }
}

/** The steps a line's exception starts from: the route it has now (its departments and minutes). */
export const exceptionStartOf = (line: Pick<LineRoute, 'steps'>): { departmentId: string; minutes: string | null | undefined }[] => line.steps.map((step) => ({ departmentId: step.departmentId, minutes: step.minutes }))

/** The value of the pick's select: the picked model route, or '' for the normal route. */
export const pickValueOf = (line: Pick<LineRoute, 'pickedRouteId' | 'choices'>): string => (line.pickedRouteId && line.choices.some((choice) => choice.routeId === line.pickedRouteId) ? line.pickedRouteId : '')

/** One line of the section, as the view draws it. */
export interface LineRow {
  readonly lineId: string
  readonly title: Words
  readonly source: { readonly key: string; readonly tone: SourceTone }
  /** The model's, the customer's route's or the order structure's name; null: none to show. */
  readonly routeName: string | null
  readonly route: readonly Department[]
  readonly exception: { readonly reason: string; readonly by: string | null; readonly at: string } | null
  readonly may: LineMay
  readonly choices: readonly { readonly routeId: string; readonly name: string }[]
  /** The pick's value: the picked model route, '' for the normal route. */
  readonly pickValue: string
  /** owb-pd-lm12: the line's small picture (a presigned address); null: the quiet placeholder. */
  readonly picture: string | null
  /** owb-pd-lm12: the floor changed the route of one of this line's baskets ("Changed on the floor"). */
  readonly floorChanged: boolean
  /**
   * owr-s5-f2 (FLOOR finish audit row 6; P fsteps.js:197): "Changed on the floor: B-0405 ‹steps› · why: ‹why› · ‹who›" — each changed
   * basket with its route now, the reason, and the team leader's name when the site's gate lets the office read it; null: none.
   */
  readonly floorChange: { readonly baskets: readonly { readonly name: string; readonly steps: string }[]; readonly why: 'NOT_NEEDED' | 'REDO' | 'CUSTOMER' | 'OTHER'; readonly by: string | null } | null
}

/** Every line of the answer as a row: its title, where its route comes from, its departments, its exception, what the person may do. */
export function lineRowsOf(answer: LineRoutes, looks: readonly DeptLook[], fixed: readonly Department[], unknownWords: (no: number) => string, lineLabels?: ReadonlyMap<string, string>): LineRow[] {
  return answer.lines.map((line) => ({
    lineId: line.lineId,
    title: lineTitleOf(line, lineLabels), // owr-a-f15b (W10): the order page's line name, when it gives one
    source: sourceOf(line.source),
    routeName: showsRouteName(line) ? (line.routeName ?? null) : null,
    route: lineDepartments(line, looks, fixed, unknownWords),
    exception: line.exception ? { reason: line.exception.reason, by: line.exception.by ?? null, at: line.exception.at } : null,
    may: lineMayOf(answer, line),
    choices: line.choices,
    pickValue: pickValueOf(line),
    picture: line.picture?.url ?? null,
    floorChanged: line.floorChanged === true,
    floorChange: line.floorChange ? { baskets: line.floorChange.baskets.map((basket) => ({ name: basket.name, steps: basket.steps.join(' → ') })), why: line.floorChange.why, by: line.floorChange.by } : null,
  }))
}

/** A failed read in the section kit's words (`orders` problem.read.*: the kit's PartFailed says them). */
export function readProblemKeyOf(error: unknown): string {
  const kind = (error as { kind?: string } | null)?.kind
  switch (kind) {
    case 'signed_out':
    case 'forbidden':
    case 'not_found':
    case 'unavailable':
    case 'rate_limited':
      return `problem.read.${kind}`
    case 'step_up':
      return 'problem.read.forbidden'
    default:
      return 'problem.read.internal'
  }
}
