import type { OrderFile } from '../../../../lib/record-thread/files-view/model'
import { recordHref as profileHref } from '../../mtm/model'

/**
 * owr-s4-f9 (OFFICE-ORDERS row 55; prototype dl.js:20, :80 "Open the measurements…"; the lead's pick A 2026-12-05) — the file viewer's
 * act on a rider's measurement file of a line: the order page has no measurement window, so it opens the rider's measurement profile
 * page (a new tab). Body measures are personal data: ONLY a reader who may read measures (sales.measurements.view) gets a link; anyone
 * else gets null, and so no act. A file that is not body data, not on a line, or on a line with no rider: null.
 */
export function measurementsHrefOf(
  file: Pick<OrderFile, 'bodyData' | 'line'>,
  ctx: { readonly mayReadMeasures: boolean; readonly prefix: string; readonly lines: readonly { readonly id: string; readonly rider?: { readonly profileId: string } | null }[] | null },
): string | null {
  if (!ctx.mayReadMeasures || !file.bodyData || !file.line || !ctx.lines) return null
  const lineId = file.line.id
  const rider = ctx.lines.find((line) => line.id === lineId)?.rider ?? null
  return rider ? profileHref(ctx.prefix, rider.profileId) : null
}
