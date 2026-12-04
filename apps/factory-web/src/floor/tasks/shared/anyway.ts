import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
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
 *   online only        the override is never queued: a queued act that meets the 409 stays as today (CONFLICT, sent again)
 */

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

/** The act's body as it was sent, with the override (the client id stays the caller's: the same one). */
export const withOverride = <Body extends Readonly<Record<string, unknown>>>(body: Body, override: OverrideInput): Body & { readonly override: OverrideInput } => ({ ...body, override })
