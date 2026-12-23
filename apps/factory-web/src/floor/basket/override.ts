import type { FloorSyncKind } from '@nexus/factory-domain/floor-sync/kinds'
import type { ApiClient } from '../../lib/api/client'
import type { SentNote } from '../me/sent-log'
import { overrideReport, overrideStart, type OverrideSign } from '../tasks/scans/api'
import { overridableCodes, type OverrideAct } from '../tasks/scans/override'
import type { TaskOutcome, TaskProblem } from '../tasks/shared/task-api'

/**
 * owr-s5-ov-c2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C35, a BUG; C18, C29) — the phone's basket page and the team leader's
 * override. Before, a Done held by a check before it counts (the step before not reported …) or a Start held by a skill (NOT_QUALIFIED)
 * said only "Ask your team leader", with no way on: the override (PIN and a reason) was the tablet's Operation screen's alone. Now the
 * refusal a team leader may override — the tablet's rule, ../tasks/scans/override.ts overridableCodes — keeps the act as it was sent (its
 * body and its client id), the dock offers "Override (team leader)", and the tablet's own pop-up sends that act again with the team
 * leader's badge (or name), PIN and reason: the same body, the same client id, the tablet's endpoints. A hard stop (an authorisation, a
 * wall, another team's restricted basket, four eyes) keeps no act and offers nothing.
 */

/** A refused act a team leader may override, as it was sent. */
export interface HeldAct {
  readonly target: OverrideAct
  /** The try's client id: the override sends the act again under it (the office keeps one act). */
  readonly clientScanId: string
  /** The body as it was sent (its client id apart). */
  readonly body: Readonly<Record<string, unknown>>
  /** What the team leader overrides (the refusal's codes). */
  readonly codes: readonly string[]
  /** What My record keeps on this device of the act once the office took it (as the act's own note: never sent). */
  readonly note?: SentNote
}

/** The kind My record names the act by (the same as when it goes through at once). */
export const HELD_KINDS = { report: 'production.scan.report', start: 'production.scan.start' } as const satisfies Record<OverrideAct, FloorSyncKind>

/** The act kept for the override when a team leader may override its refusal; null: a hard stop (nothing kept, nothing offered). */
export function heldActOf(target: OverrideAct, sent: { readonly clientScanId: string; readonly body: Readonly<Record<string, unknown>>; readonly note?: SentNote | undefined }, problem: TaskProblem): HeldAct | null {
  const codes = overridableCodes(target, problem)
  return codes ? { target, clientScanId: sent.clientScanId, body: sent.body, codes, ...(sent.note ? { note: sent.note } : {}) } : null
}

/**
 * The held act sent again with the team leader's sign (online only: the office checks the PIN): a Done to `/production/guards/override`,
 * a Start to `/production/terminal/start/override` — the tablet's calls. The answer names what it wrote (a Done: its report,
 * or the move of a basket that came back), for the Undo bar.
 */
export async function sendHeldAct(api: ApiClient, held: HeldAct, sign: OverrideSign): Promise<TaskOutcome<{ readonly scanId: string | null; readonly groupId: string | null; readonly countAsked: boolean }>> {
  if (held.target === 'start') {
    const answer = await overrideStart(api, held.clientScanId, held.body, sign)
    return answer.ok ? { ok: true, value: { scanId: null, groupId: null, countAsked: false } } : answer
  }
  const answer = await overrideReport(api, held.clientScanId, held.body, sign)
  return answer.ok ? { ok: true, value: { scanId: answer.value.scan?.id ?? null, groupId: answer.value.movedGroupId ?? null, countAsked: answer.value.countAsked === true } } : answer
}
