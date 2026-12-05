import type { OverrideWarning } from '../../../lib/window-shell/override'
import { anywayWarningsOf } from '../shared/anyway'
import type { TaskProblem } from '../shared/task-api'

/**
 * owr-s5-ov-c3b-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C63; build/notes/owr-s5-ov-c3b-web-design.md, main's yes of
 * 2026-12-04) — "Receive here": a team leader (floor.lead) at another line's tablet receives a trolley there with a reason, and the office
 * re-routes it to this line (owr-s5-ov-c3b's API: 409 `override/OTHER_LINE`, then the receipt again with `override`). BASE's floor
 * "Do it anyway…" opens only when EVERY warning is a code this screen says in its own words (S5's anywayWarningsOf); a worker's
 * `refusal/OTHER_LINE` stays today's refusal. The receipt goes again ONLINE ONLY, with the SAME body and the SAME key. Pure.
 */

/** The codes the receipt knows words for (floor-fabriccut `anyway.<CODE>`): any other stays the refusal as today. */
export const RECEIVE_ANYWAY_CODES: readonly string[] = ['OTHER_LINE']

/** The receipt's warnings (codes the screen says itself; the view puts its words); null: no window, the refusal as today. */
export const receiveAnywayOf = (problem: TaskProblem): OverrideWarning[] | null =>
  anywayWarningsOf(problem, (code) => (RECEIVE_ANYWAY_CODES.includes(code) ? code : null))

/** The window's lines in the screen's words, the trolley's own line named (never the office's English). */
export const receiveAnywayWords = (warnings: readonly OverrideWarning[], line: string, say: (key: string, values?: Record<string, string>) => string): OverrideWarning[] =>
  warnings.map((warning) => ({ code: warning.code, words: say(`anyway.${warning.code}`, { line }) }))
