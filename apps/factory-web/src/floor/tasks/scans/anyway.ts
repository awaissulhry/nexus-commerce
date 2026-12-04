import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../lib/api/client'
import type { Translate } from '../../../lib/i18n/messages'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { anywayWarningsOf, knownWords, withOverride } from '../shared/anyway'
import type { TaskProblem } from '../shared/task-api'
import { postTiming, startOffStandard } from './api'
import type { OffStandardTile } from './indirect'
import type { CountsStep } from './view/OperationView'

/**
 * owr-s5-pr2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C22; P/core.js:573 start() never refuses) — SCR-090's "B-1 runs: pause
 * it and start this?": a Start or Resume (a tap, or the ticket scanned again) refused OTHER_RUNNING, and an off-standard tile refused
 * BUNDLE_RUNNING, open BASE's floor "Do it anyway" window over the screen; its reason sends the SAME act again (body, client id) with
 * `override` — the API pauses the running bundle first, then the act. The worker's own act: no team leader, no PIN. Online only; any
 * other warning, or a hard stop, stays today's refusal screen. Pure.
 */

/** The codes this screen says in its own words (floor-scans `anyway.<CODE>`). */
export const SCANS_ANYWAY_CODES = ['OTHER_RUNNING', 'BUNDLE_RUNNING'] as const

/** The act the window holds, as it was sent. */
export type OperationAnyway =
  | { readonly kind: 'timing'; readonly route: 'start' | 'resume'; readonly from: CountsStep; readonly body: Readonly<Record<string, unknown>>; readonly clientScanId: string; readonly warnings: readonly OverrideWarning[] }
  | { readonly kind: 'tile'; readonly tile: OffStandardTile; readonly clientEventId: string; readonly warnings: readonly OverrideWarning[] }

/** A refused act's warnings in the screen's words; null: today's refusal. */
export const scansWarningsOf = (problem: TaskProblem, t: Translate): OverrideWarning[] | null => anywayWarningsOf(problem, knownWords(SCANS_ANYWAY_CODES, t))

/** The timing act kept for the window (a Start or a Resume), or null: no window. */
export function timingAnywayOf(problem: TaskProblem, sent: { readonly route: string; readonly from: CountsStep; readonly body: Readonly<Record<string, unknown>>; readonly clientScanId: string }, t: Translate): OperationAnyway | null {
  if (sent.route !== 'start' && sent.route !== 'resume') return null
  const warnings = scansWarningsOf(problem, t)
  return warnings ? { kind: 'timing', route: sent.route, from: sent.from, body: sent.body, clientScanId: sent.clientScanId, warnings } : null
}

/** The tile kept for the window, or null: no window. */
export function tileAnywayOf(problem: TaskProblem, tile: OffStandardTile, clientEventId: string, t: Translate): OperationAnyway | null {
  const warnings = scansWarningsOf(problem, t)
  return warnings ? { kind: 'tile', tile, clientEventId, warnings } : null
}

/** What the window's button sends (online only): the timing act as it was sent (body, clientScanId), or the tile under its client id — each with the override. */
export const sendTimingAnyway = (api: ApiClient, held: Extract<OperationAnyway, { kind: 'timing' }>, override: OverrideInput) => postTiming(api, held.route, held.clientScanId, withOverride(held.body, override))
export const sendTileAnyway = (api: ApiClient, held: Extract<OperationAnyway, { kind: 'tile' }>, override: OverrideInput) => startOffStandard(api, held.clientEventId, held.tile.id, override)
