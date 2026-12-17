import { SIZE_ON_LINE_ONLY } from '@nexus/factory-domain/sales/other-products/custom-size'
import { MTM_AS_ORDER } from '@nexus/factory-domain/sales/portal-ordering/office'
import type { Translate } from '../../../../lib/i18n/messages'
import type { OverrideWarning } from '../../../../lib/window-shell/override'

const REASON: Readonly<Record<string, string>> = { [MTM_AS_ORDER]: 'cf.mtmReason', [SIZE_ON_LINE_ONLY]: 'cf.sizeReason' }

/**
 * Session 2 PR 4 (the plan's N13) — a warning whose reason the Confirm windows know already (a made-to-measure row made an order; a size the
 * product does not have, kept on its line): it stands in the "Do it anyway…" window, to send with one press or to change. Only when that is
 * all the window asks: the history keeps the ONE reason for every warning passed, so for several the person writes their own.
 */
export function anywayReasonOf(warnings: readonly Pick<OverrideWarning, 'code'>[], f: Translate): string {
  const code = warnings[0]?.code
  const key = code !== undefined && warnings.every((warning) => warning.code === code) ? REASON[code] : undefined
  return key ? f(key) : ''
}
