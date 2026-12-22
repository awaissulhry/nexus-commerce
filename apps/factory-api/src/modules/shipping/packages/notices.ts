import type { Prisma } from '@nexus/factory-db'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { unbilledOf } from '@nexus/factory-domain/shipping-packages/transport'
import { SHIPPING_MANAGE, SHIPPING_PLAN } from '@nexus/factory-domain/shipping/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { boxesOfPackages, lineFacts, readPackage } from './store'

/**
 * Who in the office hears of a package: everybody who may answer it (shipping.plan or shipping.manage over its company and customer) and still
 * reaches Home. The customer asked for one, changed it, said yes to a change (pack it), took it back, or asks to stop it while it is
 * packed; the packing bench proposes something else; a shipment was cancelled and the price of the transport is on none now. The notice waits as long as the button Undo stands (fan-out.ts) and reads the package
 * again: an act that something came after is not told.
 */

interface Moved {
  readonly packageId: string
  readonly stepId: string
  readonly kind: string
  readonly side: string
  readonly from: string | null
  readonly to: string
}

type Told = { readonly key: MessageKey; readonly category: Draft['category'] } | null

/** What an act means for the office, by what it did. */
export function officeNoticeOf(event: Pick<Moved, 'kind' | 'side' | 'from' | 'to'>, toldBefore: boolean): Told {
  // Told only when money is on no shipment then (below), to who may read prices.
  if (event.kind === 'LEFT_WITHOUT' && event.side === 'OFFICE') return { key: 'notifications.packages.unbilled', category: 'ALERT' }
  if (event.kind === 'PROPOSED') return { key: 'notifications.packages.proposed', category: 'ASSIGNMENT' }
  if (event.side !== 'CUSTOMER') return null
  switch (event.kind) {
    case 'ASKED':
      return { key: event.from === null ? 'notifications.packages.asked' : 'notifications.packages.changed', category: 'ASSIGNMENT' }
    case 'YES':
      return { key: 'notifications.packages.agreed', category: 'ASSIGNMENT' }
    case 'TAKEN_BACK':
      return toldBefore ? { key: 'notifications.packages.takenBack', category: 'FOLLOWING' } : null
    case 'STOP_ASKED':
      return { key: 'notifications.packages.stop', category: 'ALERT' }
    case 'UNDONE':
      // Taken back within the Undo's seconds: the office never heard of it.
      return !toldBefore ? null : event.to === 'TAKEN_BACK' ? { key: 'notifications.packages.takenBack', category: 'FOLLOWING' } : { key: 'notifications.packages.changed', category: 'ASSIGNMENT' }
    default:
      return null
  }
}

/** Steps that are no news of their own: something the app or the bench did beside the act that is told. */
const BESIDE = ['JOINED', 'LABEL'] as const

export const PACKAGE_NOTICE_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'shipping.packageMoved',
    events: ['package.moved'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = raw as Moved
      const cancelled = event.kind === 'LEFT_WITHOUT' && event.side === 'OFFICE'
      if (event.side !== 'CUSTOMER' && event.kind !== 'PROPOSED' && !cancelled) return []
      const pack = await readPackage(context.tx, event.packageId)
      if (!pack) return []
      const last = await context.tx.packageStep.findFirst({ where: { packageId: pack.id, kind: { notIn: [...BESIDE] } }, orderBy: { seq: 'desc' }, select: { id: true } })
      if (last?.id !== event.stepId) return []
      const lost = cancelled ? unbilledOf(pack, (await boxesOfPackages(context.tx, [pack])).get(pack.id) ?? [], pack.lines.map(lineFacts)) : 0
      if (cancelled && lost === 0) return []
      const toldBefore = (await context.tx.notification.count({ where: { recordType: 'Package', recordId: pack.id, partyId: null } })) > 0
      const told = officeNoticeOf(event, toldBefore)
      if (!told) return []
      const place = { companyId: pack.companyId, siteId: null, partyId: pack.partyId }
      const party = await context.tx.party.findUnique({ where: { id: pack.partyId }, select: { tradeName: true, legalName: true } })
      const drafts: Draft[] = []
      for (const userId of await context.people()) {
        const reader = await context.reader(userId)
        if (cancelled && !(reader && seesPrices(reader.actor))) continue
        if (!reader || !holds(reader.actor, HOME_VIEW) || !(can(reader.actor, SHIPPING_PLAN, place) || can(reader.actor, SHIPPING_MANAGE, place))) continue
        drafts.push({
          userId,
          category: told.category,
          // Its number alone: the sentence says "package 7" in the reader's language.
          record: { type: 'Package', id: pack.id, label: pack.customerSeq === null ? '—' : String(pack.customerSeq) },
          companyId: pack.companyId,
          anchor: null,
          messageKey: told.key,
          params: { customer: party?.tradeName?.trim() || party?.legalName || '', ...(lost > 0 ? { netAmount: markMoney('price', { minor: lost, currency: pack.transportCurrency ?? 'EUR' }) as unknown as Prisma.InputJsonValue } : {}) },
          actorId: null,
        })
      }
      return drafts
    },
  },
])
