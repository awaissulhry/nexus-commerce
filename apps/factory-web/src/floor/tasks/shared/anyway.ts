import { PACK_POINTS_NOT_TICKED } from '@nexus/factory-domain/quality/final/rules'
import { CHECK_POINTS_NOT_TICKED } from '@nexus/factory-domain/quality/final/tiles'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import type { TaskProblem } from './task-api'

/**
 * owr-s5-pr2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19, C20, C22; build/notes/owr-s5-pr2a-design.md) — a floor
 * act the API stopped with the override kit's warnings (409, every issue `override/<CODE>`: task-api's `problem.warnings`) opens BASE's
 * floor window (view/FloorDoItAnyway) and is sent again with `override`. Pure, so the tests hold the rules:
 *   only known codes   the window opens only when EVERY warning's code is one the screen has its own words for — the lines are those
 *                      words (en / it / ur), never the server's English (the basket page's rule, owr-s5-24 step 9 (b), owr-s5-f4). Any
 *                      other code, or a hard stop among them (`check/`: no warnings at all), stays today's refusal
 *   the same act       sent again with the SAME body and the SAME client id (clientScanId / clientEventId: the office's receipt is written
 *                      only when an act goes through, so the id is free after the 409), plus `override: { reason, codes }`
 *   online only        the override is never queued: a queued act that meets the 409 stays as today (CONFLICT, sent again); the
 *                      sends again live beside the act's own call (tasks/scans/api timingAnyway, offStandardAnyway; basket/api passBasket)
 */

/** A Done for a person where nobody looked at the garment yet: at its Quality step, or at the tag, the paper and the bag of packing. */
export const LOOK_WARNINGS: readonly string[] = [CHECK_POINTS_NOT_TICKED, PACK_POINTS_NOT_TICKED]

/** The warnings of a refused act in the screen's own words; null: no window (no warnings, or a code the screen has no words for). */
export function anywayWarningsOf(problem: TaskProblem, wordsOf: (code: string) => string | null): OverrideWarning[] | null {
  const warnings = problem.kind === 'refused' || problem.kind === 'conflict' ? problem.warnings : undefined
  if (!warnings || warnings.length === 0) return null
  const said: OverrideWarning[] = []
  for (const warning of warnings) {
    const words = wordsOf(warning.code)
    if (words === null) return null
    said.push({ code: warning.code, words })
  }
  return said
}

/** The words of a code the screen knows (its catalogue's `anyway.<CODE>`), or null. */
export const knownWords =
  (known: readonly string[], say: (key: string) => string) =>
  (code: string): string | null =>
    known.includes(code) ? say(`anyway.${code}`) : null

// ---- a step of another kind of work than the station's: OTHER_KIND, passed with a reason (kindReason) ---------------------------

/**
 * owr-a-gh-walk2-floor (S5's walk 2 row E32: the basket page) and owr-a-gh-floor-data-4 (the Operation screen, the line view's scan on
 * behalf) — a Start, a Done or an entry of a step that is other work than the station's (a sewing step at a cutting station): the API's
 * OTHER_KIND, whose own way on is "give the reason it is done here" — `kindReason` on POST /production/terminal/start, /production/scans
 * and /production/scans/on-behalf, kept on the scan row and its audit row (the Owner's rule: a business stop is a warning passed with a
 * reason). The floor's window asks the reason; the act goes again with it (a NEW act: the refused one wrote nothing). Only OTHER_KIND
 * alone: with another rule it stays the refusal. No new right: who may do the act may say why.
 */
export const OTHER_KIND = 'OTHER_KIND'

/** The API refused OTHER_KIND, and nothing else. */
export const otherKindAlone = (problem: TaskProblem): boolean => problem.kind === 'refused' && problem.code === OTHER_KIND && (problem.others?.length ?? 0) === 0

/** The window's one line in a screen's own words (its catalogue's `anyway.OTHER_KIND`). */
export const otherKindWarnings = (say: (key: string) => string): OverrideWarning[] => [{ code: OTHER_KIND, words: say(`anyway.${OTHER_KIND}`) }]

/** The API's kindReason holds 3 to 200 characters (production/terminal and scans contracts). */
export const KIND_REASON_MAX = 200

/** The window's reason as the API's kindReason: as it is when it fits, else cut to 200 characters with "…" (a tile's words always fit). */
export function kindReasonOf(reason: string): string {
  const text = reason.trim()
  return text.length <= KIND_REASON_MAX ? text : `${text.slice(0, KIND_REASON_MAX - 1)}…`
}
