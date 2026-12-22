import { can, holds, type Permission } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { INVENTORY_COUNTS_APPROVE, INVENTORY_COUNTS_VIEW } from '@nexus/factory-domain/inventory/counts/permissions'
import { INVENTORY_ADJUST } from '@nexus/factory-domain/inventory/permissions'
import type { Draft, FanOutRule, Reader, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'
import { ownVarianceRefusals, varianceRequestOf } from '../counts-depth/reads'
import { reachesWholeWarehouse } from '../ledger/access'
import { readCount, readLines, type CountRow } from './store'

/**
 * Who is told that a count waits for them (inventory.count_changed, submitted): the people who may say the second yes at its site, never who
 * counted what differs; and, when the person who counted may not correct the stock, those who may. Not when an approval rule asked somebody: the
 * request in Approvals tells them already. The notice stays until the difference is in the stock (a yes alone moves nothing), or the count is sent
 * back or cancelled; then it is done for everybody. What the difference is worth is a cost: never in it.
 */

const EVENT = 'inventory.count_changed'
const APPLIED = 'inventory.count_applied'
/** What both events say; a count_applied says no `change`. */
const said = (raw: unknown) => raw as { readonly countId: string; readonly change?: string }
const SECOND = 'notifications.counts.second'
const APPLY = 'notifications.counts.apply'

/** What was counted, in a name every language reads: its place, its material, its lot, or the site. */
async function nameOf(context: RuleContext, count: CountRow): Promise<string> {
  const place = count.locationId ? await context.tx.location.findUnique({ where: { id: count.locationId }, select: { code: true } }) : null
  const item = count.itemId ? await context.tx.item.findUnique({ where: { id: count.itemId }, select: { name: true } }) : null
  if (place || item) return [item?.name, place?.code].filter(Boolean).join(', ').slice(0, 80)
  return (await context.tx.site.findUnique({ where: { id: count.siteId }, select: { code: true } }))?.code ?? ''
}

export const COUNT_NOTICE_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'inventory.countWaits',
    events: [EVENT, APPLIED],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = said(raw)
      if (payload.change !== 'SUBMITTED') return []
      const count = await readCount(context.tx, payload.countId)
      // Written in the same press, or answered meanwhile: nobody is waited for.
      if (!count || count.status !== 'SUBMITTED' || !count.submittedById) return []
      if ((await varianceRequestOf(context.tx, count.id))?.status === 'PENDING') return []
      const place = { companyId: count.companyId, siteId: count.siteId }
      const mayHere = (reader: Reader, permission: Permission): boolean => can(reader.actor, permission, place) && reachesWholeWarehouse(reader.actor, permission, place)
      const counter = await context.reader(count.submittedById)
      if (!count.approvalRequired && (!counter || mayHere(counter, INVENTORY_ADJUST))) return []
      const right = count.approvalRequired ? INVENTORY_COUNTS_APPROVE : INVENTORY_ADJUST
      const lines = await readLines(context.tx, count.id)
      const title = await nameOf(context, count)
      const drafts: Draft[] = []
      for (const userId of await context.people()) {
        if (userId === count.submittedById) continue
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !mayHere(reader, INVENTORY_COUNTS_VIEW) || !mayHere(reader, right)) continue
        if (count.approvalRequired && (await ownVarianceRefusals(context.tx, context.tenantId, count, lines, userId, true)).length > 0) continue
        drafts.push({
          userId,
          category: 'APPROVAL',
          record: { type: 'StockCount', id: count.id, label: count.number },
          companyId: count.companyId,
          anchor: null,
          messageKey: count.approvalRequired ? SECOND : APPLY,
          params: { title },
          actorId: count.submittedById,
        })
      }
      return drafts
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const payload = said(raw)
      if (payload.change !== undefined && !['SENT_BACK', 'CANCELLED'].includes(payload.change)) return []
      return (await openNoticesOn(context.tx, { eventTypes: [EVENT], messageKeys: [SECOND, APPLY], recordType: 'StockCount', recordIds: [payload.countId] })).map((row) => row.id)
    },
  },
])
