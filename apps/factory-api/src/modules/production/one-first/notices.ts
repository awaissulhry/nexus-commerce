import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { events as productionEvents } from '@nexus/factory-domain/production/events'
import type { FirstAnswer } from '@nexus/factory-domain/production/one-first/rules'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'

/**
 * Who hears what the customer says to the piece that was made first (production.first_piece_answered; ./answer.ts): who may print and start the
 * rest over the order's company and customer (the brand wall), who made the piece among them. Never the person who wrote the answer. It opens
 * Production › Now at the order. An answer that was taken back, or another one, takes the notice before it away.
 */
const answered = productionEvents.find((event) => event.type === 'production.first_piece_answered')!.payload
const KEYS = { SAID_YES: 'notifications.production.firstYes', CHANGE: 'notifications.production.firstChange' } as const
const read = (raw: unknown) => answered.parse(raw) as { firstPieceId: string; salesOrderId: string; partyId: string; answer: FirstAnswer }
const pieceOf = (context: RuleContext, id: string) =>
  context.tx.firstPiece.findUnique({ where: { id }, select: { state: true, version: true, companyId: true, partyId: true, salesOrderId: true, answeredById: true, salesOrder: { select: { number: true } } } })

export const FIRST_PIECE_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'production.firstPieceAnswered',
    events: ['production.first_piece_answered'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = read(raw)
      const piece = await pieceOf(context, event.firstPieceId)
      // Still answered so: a later answer has its own notice.
      if (event.answer === 'MAKING' || !piece || piece.partyId !== event.partyId || piece.state !== event.answer) return []
      const drafts: Draft[] = []
      for (const userId of await context.people()) {
        if (userId === piece.answeredById) continue
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PRODUCTION_PRINT_START, { companyId: piece.companyId, partyId: piece.partyId })) continue
        drafts.push({
          userId,
          category: 'ASSIGNMENT',
          record: { type: 'SalesOrder', id: piece.salesOrderId, label: piece.salesOrder.number },
          companyId: piece.companyId,
          anchor: `first:${event.firstPieceId}`,
          messageKey: KEYS[event.answer],
          params: { firstPieceId: event.firstPieceId, version: piece.version },
          actorId: piece.answeredById,
        })
      }
      return drafts
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const event = read(raw)
      // Every notice of this piece but the one about its answer now (it was made a moment ago, by the same event).
      const version = (await pieceOf(context, event.firstPieceId))?.version
      const open = await openNoticesOn(context.tx, { eventTypes: ['production.first_piece_answered'], messageKeys: Object.values(KEYS), recordType: 'SalesOrder', recordIds: [event.salesOrderId] })
      return open.flatMap((row) => {
        const about = row.params as { readonly firstPieceId?: unknown; readonly version?: unknown } | null
        return about?.firstPieceId === event.firstPieceId && about.version !== version ? [row.id] : []
      })
    },
  },
])
