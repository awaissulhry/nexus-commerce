import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { OVERRIDE_REASONS, overrideReasonLabel, overrideReasonText } from '@nexus/factory-domain/production/guards/rules'
import type { ApiClient } from '../../lib/api/client'
import type { Translate } from '../../lib/i18n/messages'
import type { OverrideWarning } from '../../lib/window-shell/override'
import type { SentNote } from '../me/sent-log'
import { timingAnyway } from '../tasks/scans/api'
import { anywayWarningsOf, knownWords } from '../tasks/shared/anyway'
import type { TaskProblem } from '../tasks/shared/task-api'
import { passBasket } from './api'
import type { BasketView } from './model'

/**
 * owr-s5-pr2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19, C20, C22; build/notes/owr-s5-pr2a-design.md, main's yes
 * of 2026-12-04) — the basket page's "Do it anyway" (BASE's FloorDoItAnyway over the page). Pure, so the tests hold every rule:
 *   C12 C13 C19   a held basket: the read's `passes.may` (what THIS reader may pass: a team leader, a floor inspector) draws ONE button in
 *                 the dock — "Work on this basket anyway…" (a quality or production hold), "Run on, first piece pending…" (a first piece
 *                 only) → the window → the pass (basket/api passBasket) → the basket read again. The pass only: the worker then starts it
 *                 on their own name (main Q1). A customer's pause is never in `may`; a reader without the right gets nothing new
 *   C20           Start on another worker's open work (the read's can.takeOver): the START's TAKE_OVER_OTHER_TEAM / TAKE_OVER_RUNNING →
 *                 the window ("Take over" / "Pause for them and take over") → the START again with the reason
 *   C22           Start / Resume while the worker runs another basket: OTHER_RUNNING → the window ("Start") → the act again (the API
 *                 pauses the other one first)
 * The window's lines are the floor's own words (`anyway.<CODE>`), never the server's English (no card code, Op number or office reason).
 */

/** The codes the basket page says in its own words (any other override code stays today's refusal). */
export const BASKET_ANYWAY_CODES = ['QUALITY_HOLD', 'WORK_ORDER_ON_HOLD', 'FIRST_PIECE_PENDING', 'TAKE_OVER_OTHER_TEAM', 'TAKE_OVER_RUNNING', 'OTHER_RUNNING'] as const

/** What the window's own button says (and does): Start again, a Done again (E32), a take over, a pass, a run on. */
export type AnywayAct = 'start' | 'done' | 'takeOver' | 'takeOverRunning' | 'pass' | 'runOn'

/** The act the window holds: a timing act as it was sent (C20, C22), or the pass of what holds the basket (C12, C13, C19). */
export type BasketAnyway =
  | {
      readonly kind: 'timing'
      readonly route: 'start' | 'resume'
      readonly body: Readonly<Record<string, unknown>>
      readonly clientScanId: string
      readonly note?: SentNote | undefined
      readonly warnings: readonly OverrideWarning[]
      readonly act: AnywayAct
    }
  | { readonly kind: 'pass'; readonly bundleId: string; readonly clientEventId: string; readonly warnings: readonly OverrideWarning[]; readonly act: AnywayAct }

/**
 * owr-a-gh-walk2-floor (glitch hunt 2026-12-07, S5's walk 2 row E32; the Owner's rule: a business stop is a warning passed with a reason) —
 * a Start or a Done of a step that is other work than the station's (a sewing step on a cutting station's tablet): the API's OTHER_KIND,
 * whose own way on is "give the reason it is done here" (`kindReason`: kept on the scan row and on its audit row). Before, the page said
 * only "This cannot be done now. Ask your team leader."; now the floor's window opens in the floor's words, and its reason sends the act
 * again with `kindReason` (a NEW act: the refused one wrote nothing). The page keeps that reason for the step, so the Done of the same
 * step carries it too (no second window). Only OTHER_KIND alone: with another rule it stays the refusal.
 */
export interface OtherKindAnyway {
  readonly kind: 'otherKind'
  readonly act: 'start' | 'done'
  readonly warnings: readonly OverrideWarning[]
}

/** What the page's window holds: an act the kit's warnings stopped, a pass, or a step of another kind of work (the page sends it). */
export type PageAnyway = BasketAnyway | OtherKindAnyway

export const OTHER_KIND = 'OTHER_KIND'

/** The window for a Start or Done refused OTHER_KIND alone, in the floor's words; null: no window (today's refusal). */
export function otherKindAnywayOf(problem: TaskProblem, act: 'start' | 'done', tb: Translate): OtherKindAnyway | null {
  if (problem.kind !== 'refused' || problem.code !== OTHER_KIND || (problem.others?.length ?? 0) > 0) return null
  return { kind: 'otherKind', act, warnings: [{ code: OTHER_KIND, words: tb(`anyway.${OTHER_KIND}`) }] }
}

/** The API's kindReason holds 3 to 200 characters (production/terminal and scans contracts). */
export const KIND_REASON_MAX = 200

/** The window's reason as the API's kindReason: as it is when it fits, else cut to 200 characters with "…" (a tile's words always fit). */
export function kindReasonOf(reason: string): string {
  const text = reason.trim()
  return text.length <= KIND_REASON_MAX ? text : `${text.slice(0, KIND_REASON_MAX - 1)}…`
}

/** A refused Start or Resume's warnings in the floor's words; null: no window (today's refusal). */
export const basketWarningsOf = (problem: TaskProblem, tb: Translate): OverrideWarning[] | null => anywayWarningsOf(problem, knownWords(BASKET_ANYWAY_CODES, tb))

/** The window's button for a refused timing act: a take over says so (running work: "Pause for them and take over"); else Start. */
export function timingActOf(warnings: readonly OverrideWarning[]): AnywayAct {
  if (warnings.some((warning) => warning.code === 'TAKE_OVER_RUNNING')) return 'takeOverRunning'
  if (warnings.some((warning) => warning.code === 'TAKE_OVER_OTHER_TEAM')) return 'takeOver'
  return 'start'
}

/** The held timing act, kept for the window (the same body and client id), or null: no window. */
export function timingAnywayOf(problem: TaskProblem, sent: { readonly route: 'start' | 'resume' | 'pause'; readonly body: Readonly<Record<string, unknown>>; readonly clientScanId: string; readonly note?: SentNote | undefined }, tb: Translate): BasketAnyway | null {
  if (sent.route === 'pause') return null
  const warnings = basketWarningsOf(problem, tb)
  return warnings ? { kind: 'timing', route: sent.route, body: sent.body, clientScanId: sent.clientScanId, ...(sent.note ? { note: sent.note } : {}), warnings, act: timingActOf(warnings) } : null
}

/** The codes this reader may pass now that the page has words for (a customer's pause never comes: the API leaves it out). */
const passableOf = (view: Pick<BasketView, 'passes'>): string[] => (view.passes?.may ?? []).filter((code) => code === 'QUALITY_HOLD' || code === 'WORK_ORDER_ON_HOLD' || code === 'FIRST_PIECE_PENDING')

/** The dock's pass button: "Run on, first piece pending…" for a first piece alone, "Work on this basket anyway…" else; null: none. */
export function passOpenerOf(view: Pick<BasketView, 'passes' | 'restricted'>, online: boolean): 'pass' | 'runOn' | null {
  if (!online || view.restricted !== null) return null
  const codes = passableOf(view)
  if (codes.length === 0) return null
  return codes.every((code) => code === 'FIRST_PIECE_PENDING') ? 'runOn' : 'pass'
}

/** The pass the window holds: the read's `may` in the floor's words; ONE client id for the act and its try again. */
export function passAnywayOf(view: Pick<BasketView, 'passes' | 'restricted' | 'basket'>, clientEventId: string, tb: Translate): BasketAnyway | null {
  const opener = passOpenerOf(view, true)
  if (!opener) return null
  return { kind: 'pass', bundleId: view.basket.id, clientEventId, warnings: passableOf(view).map((code) => ({ code, words: tb(`anyway.${code}`) })), act: opener }
}

/**
 * What the window's button sends (online only): the pass of the hold (its ONE client id), or the timing act as it was sent — the same
 * body, the same clientScanId — with the override. The page calls this and nothing else.
 */
export function sendBasketAnyway(api: ApiClient, held: BasketAnyway, override: OverrideInput) {
  return held.kind === 'pass' ? passBasket(api, held.bundleId, { clientEventId: held.clientEventId, override }) : timingAnyway(api, held.route, held.clientScanId, held.body, override)
}

/** The page's words for the window's own button. */
export const anywayActWords = (act: AnywayAct, tb: Translate): string => (act === 'start' ? tb('dock.start') : act === 'done' ? tb('dock.done') : tb(`anyway.act.${act}`))

/** The hold card's title a pass stands in (the hold's kind in the floor's words: needs.hold.*). */
export const PASSED_KIND: Readonly<Record<string, 'QUALITY_HOLD' | 'HOLD' | 'FIRST_PIECE'>> = Object.freeze({ QUALITY_HOLD: 'QUALITY_HOLD', WORK_ORDER_ON_HOLD: 'HOLD', FIRST_PIECE_PENDING: 'FIRST_PIECE' })

/**
 * A pass's reason in the reader's language: the record keeps a floor tile's English words (overrideReasonText) — a tile alone reads in
 * the reader's language; "Other (say why): ‹words›" reads as the words typed; anything else (the office's own words) as written.
 */
export function passReasonWords(reason: string, locale: string): string {
  const text = reason.trim()
  for (const tile of OVERRIDE_REASONS) {
    const alone = overrideReasonText(tile.code, null)
    if (text === alone) return overrideReasonLabel(tile, locale)
    if (text.startsWith(`${alone}: `)) {
      const words = text.slice(alone.length + 2).trim()
      return tile.needsNote ? words : `${overrideReasonLabel(tile, locale)}: ${words}`
    }
  }
  return text
}

/** The page's "Passed: ‹reason›" cards (one per pass given here), in the reader's language. */
export function passedOf(view: Pick<BasketView, 'passes'>, locale: string): { readonly key: string; readonly kind: 'QUALITY_HOLD' | 'HOLD' | 'FIRST_PIECE'; readonly reason: string }[] {
  return (view.passes?.given ?? []).map((pass) => ({ key: `${pass.code}:${pass.at}`, kind: PASSED_KIND[pass.code] ?? 'HOLD', reason: passReasonWords(pass.reason, locale) }))
}
