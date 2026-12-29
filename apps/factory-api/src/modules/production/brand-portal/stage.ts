import type { FastifyRequest } from 'fastify'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { stageForCustomer, type BrandStage, type OrderStage } from '@nexus/factory-domain/production-brand/stages'
import type { Waiting } from '@nexus/factory-domain/production-brand/waiting'
import { STAGE_WORDS } from '@nexus/factory-domain/production-brand/words'
import type { Words } from '@nexus/factory-domain/portal/tasks/kinds'
import type { PortalReader } from '../../sales/portal-orders/access'
import { keeperPlanningContext, readOrderProductionFacts } from '../brand/facts'
import { readProductionRows, type PartnerProductionRow } from './access'
import { portalTimeZone } from '../../../platform/portal/clock'

/** THE stage of a customer's order, for every page that names it (the board, its order page, the orders' list and sheet, Home). */

/** What is read live for an order the keeper wrote no row for yet: how far it is and who acts next. */
export interface LiveStage {
  readonly stage: OrderStage | null
  readonly waiting: Waiting
}

/** The live facts of these orders of the session's own party (the keeper writes a row when the order is confirmed; read live meanwhile). */
export async function liveStagesOf(reader: PortalReader, request: FastifyRequest, orderIds: readonly string[], now: Date): Promise<Map<string, LiveStage>> {
  const facts = new Map<string, LiveStage>()
  if (orderIds.length === 0) return facts
  const context = keeperPlanningContext(reader.session.tenantId, String(request.id))
  await reader.inTenant(async (client) => {
    for (const orderId of orderIds) {
      const read = await readOrderProductionFacts(client, context, orderId, now, { health: false })
      if (read && read.order.partyId === reader.session.partyId) facts.set(orderId, { stage: read.farthest, waiting: read.waiting })
    }
  })
  return facts
}

/** The farthest its pieces reached: the picture never walks back. The kept row, else the live facts. */
export function customerStageOf(row: PartnerProductionRow | undefined, live: Pick<LiveStage, 'stage'> | undefined, zone: string): { readonly code: BrandStage; readonly since: BusinessDate | null } | null {
  if (row) {
    const kept = stageForCustomer(row)
    return { code: kept.stage, since: businessDate(kept.since, zone) }
  }
  return live?.stage ? { code: live.stage.stage, since: null } : null
}

/** The stage's words of these orders of the session's own party, as its board says them. */
export async function boardStagesOf(reader: PortalReader, request: FastifyRequest, orderIds: readonly string[], now: Date): Promise<Map<string, { readonly code: BrandStage; readonly words: Words }>> {
  const rows = await request.withClient((client) => readProductionRows(client, orderIds))
  const live = await liveStagesOf(reader, request, orderIds.filter((id) => !rows.has(id)), now)
  const zone = await portalTimeZone(request)
  return new Map(
    orderIds.flatMap((id) => {
      const stage = customerStageOf(rows.get(id), live.get(id), zone)
      return stage ? [[id, { code: stage.code, words: STAGE_WORDS[stage.code] }] as const] : []
    }),
  )
}
