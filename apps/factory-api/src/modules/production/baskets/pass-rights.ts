import { can } from '@nexus/factory-domain/core/permissions'
import type { HoldPassKind } from '@nexus/factory-domain/production/baskets/pass'
import { PRODUCTION_HOLDS_PASS, QUALITY_FIRSTPIECE_OVERRIDE, QUALITY_HOLDS_PASS } from '@nexus/factory-domain/production/baskets/pass-permissions'
import { WORKORDERS_HOLD } from '@nexus/factory-domain/production/work-orders/permissions'
import { QUALITY_HOLDS_RELEASE } from '@nexus/factory-domain/quality/holds/permissions'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'

/**
 * owr-s5-c15-fold (BLOCKS.md C12, C13, C19; the Owner's override rule of 12-03, not P): who passes which stop of a basket — the floor
 * by its narrow pass rights only (quality.holds.pass, production.holds.pass, quality.firstpiece.override; a floor role never holds
 * quality.holds.release or workorders.hold), the office also by the rights it holds today over the hold (quality.holds.release,
 * workorders.hold). Over the work order's company and site. Read by the pass act (./pass.ts) and the basket page (./read.ts).
 */
/** May this reader pass a stop of this kind on this work order? (The floor's pass rights; the office's release and hold rights.) */
export function mayPassKind(context: FloorContext | OfficeContext, kind: HoldPassKind, scope: { readonly companyId: string; readonly siteId: string }): boolean {
  const actor = actorOf(context)
  if (kind === 'QUALITY_HOLD') return can(actor, QUALITY_HOLDS_PASS, scope) || (context.audience === 'office' && can(actor, QUALITY_HOLDS_RELEASE, scope))
  if (kind === 'PRODUCTION_HOLD') return can(actor, PRODUCTION_HOLDS_PASS, scope) || (context.audience === 'office' && can(actor, WORKORDERS_HOLD, scope))
  return can(actor, QUALITY_FIRSTPIECE_OVERRIDE, scope)
}

