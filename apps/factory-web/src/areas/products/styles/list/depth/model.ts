import type { StyleRow } from '../../api'
import type { GateSummaryRow } from '../../record/overview/api'

/**
 * The Styles list in depth (B-W2b-237; SCR-343), pure: the completeness column (B-W2b-231's gate summed up per row).
 * owr-s4-11 (look SP-2): Set season left the list's bar (the design's bar = Export the list + Archive).
 */

/** The list's release column: hidden (no right), read for the rows on screen, or why not. */
export type ListGate = { state: 'loading'; byStyle: Record<string, GateSummaryRow> } | { state: 'ready'; byStyle: Record<string, GateSummaryRow> } | { state: 'error'; problem: string; byStyle: Record<string, GateSummaryRow> }

export const NO_GATE: ListGate = { state: 'loading', byStyle: {} }

/** The ids the summary still has to read (rows not yet summed up). */
export const unreadIds = (rows: readonly Pick<StyleRow, 'id'>[], gate: ListGate): string[] => rows.map((row) => row.id).filter((id) => !(id in gate.byStyle))
