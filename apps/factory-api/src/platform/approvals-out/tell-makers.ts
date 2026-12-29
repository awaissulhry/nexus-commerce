import { madeWithTakenBackWords } from '@nexus/factory-domain/approvals-out/rules'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import type { CommandTools } from '../../core/command'
import { ruleContext } from '../notifications/fan-out'
import { toldInstead, toldPeople } from '../notifications/never-nobody'
import { wallScopeOf } from '../threads/records'
import { ensureThread, writeMessage } from '../threads/threads'
import { madeOf, orderOfDesign } from './design-back'
import { localeOf, type PartnerRow } from './store'

/**
 * The yes to a design was taken back, and goods were printed or cut with it: whoever makes them hears it, before the next cut. A note for the office on the
 * order, in the company's language: what was printed and what was cut. The bell tells who is on the order; when nobody is, who may print and start its work,
 * else the Owners: it is never told to nobody. Who took it back knows. When it counts again, the same people hear that too.
 */
export interface MakersTold {
  /** Everybody the note tells: the message to the customer tells none of them a second time. */
  readonly people: readonly string[]
  readonly write: () => Promise<{ readonly messageId: string }>
}

const NOTHING = { printedAt: null, papers: [], cut: [] } as const

/** Null: nothing was made with it, so there is nobody to stop. */
export async function makersOf(tools: CommandTools, row: Pick<PartnerRow, 'id' | 'recordType' | 'recordId'>, act: { readonly kind: 'TAKEN_BACK' | 'COUNTS_AGAIN'; readonly byId: string | null }): Promise<MakersTold | null> {
  const { tx, now } = tools
  const { orderId } = await orderOfDesign(tx, row)
  if (orderId === null) return null
  // Who was told to stop hears that it goes on, also when the print was taken back since.
  const made = act.kind === 'COUNTS_AGAIN' ? NOTHING : ((await madeOf(tx, row)) ?? NOTHING)
  if (act.kind === 'TAKEN_BACK' && made.printedAt === null && made.cut.length === 0) return null
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { companyId: true, partyId: true, tenantId: true, company: { select: { locale: true } } } })
  const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: orderId }, null)
  const context = ruleContext(tx, order.tenantId, now)
  const place = { companyId: order.companyId, siteId: null, partyId: order.partyId }
  const people = await toldPeople(context, [{ type: 'SalesOrder', id: orderId, thread }], act.byId)
  const instead = people.length > 0 ? [] : (await toldInstead(context, { type: 'SalesOrder', id: orderId, place, wall: await wallScopeOf(tx, thread) }, PRODUCTION_PRINT_START)).filter((userId) => userId !== act.byId)
  const text = madeWithTakenBackWords(act.kind, made, localeOf(order.company.locale)).join('\n')
  return {
    people: [...people, ...instead],
    write: async () => {
      const message = await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: cleanBody(text), change: { causedById: act.byId, orderId, alsoTell: instead } })
      return { messageId: message.id }
    },
  }
}
