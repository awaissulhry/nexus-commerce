import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { HOLD_CAP_MS, HOLD_MS, holdWaitMs } from '@nexus/factory-domain/approvals-out/hold'
import { can } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { priceText } from '@nexus/factory-domain/pricing/agreed'
import { agreedPriceYesHeld } from '@nexus/factory-domain/pricing/events'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import { COMMAND_SETTINGS, runCommand } from '../../core/command'
import { serverClock, type Clock } from '../../core/time'
import { untilDue, type GiveCallers } from '../../platform/approvals-out/hold-give'
import { defineHandler, type EventHandler } from '../../platform/outbox/dispatch'
import { partyReaders } from '../../platform/portal/tasks/people'

/**
 * The end of a customer's yes to our new prices that waited its seconds (./portal-agreed.ts sayYes): the worker's handler on
 * `agreed_price.yes_held`, and the sweep for one the worker missed. Each price is AGREED as the person who pressed, in the partner's own
 * scope, with the time of the press, only while it is still the offer they read (a new price of ours, an Undo or a colleague's yes ends the
 * wait). The person is asked again: still active, still with the right and the prices. A yes that could not be given is told to the person.
 */

export const HELD_YES_HANDLER = 'pricing.heldYes'

export interface HeldYes {
  readonly partyId: string
  readonly companyId: string
  readonly year: number
  readonly heldById: string
  readonly rowIds: readonly string[]
}

/** How many prices were agreed. */
export async function giveYes(callers: GiveCallers, yes: HeldYes, clock: Clock = serverClock): Promise<number> {
  const { system } = callers
  const now = clock.now()
  const waiting = await system.withClient((client) =>
    client.agreedPrice.findMany({ where: { id: { in: [...yes.rowIds] }, partyId: yes.partyId, yesHeldById: yes.heldById, yesHeldUntil: { lte: now } }, select: { id: true, companyId: true, styleId: true, materialValueId: true, stepId: true, unitPrice: true, version: true, yesHeldUntil: true } }),
  )
  const place = { companyId: yes.companyId, partyId: yes.partyId }
  const person = waiting.length === 0 ? null : ((await system.withClient((client) => partyReaders(client, system.factoryContext!.audience === 'system' ? system.factoryContext!.tenantId : '', yes.partyId, yes.companyId, now))).find((reader) => reader.personId === yes.heldById) ?? null)
  const may = person !== null && can(person.actor, PORTAL_SALES_ORDERS_ASK, place) && heldGrains(person.actor).has('price')
  let agreed = 0
  if (may) {
    await runCommand(callers.asPartner({ actorId: yes.heldById, partyId: yes.partyId }), { name: 'portalPricing.yes', input: yes }, async (tools) => {
      for (const price of waiting) {
        const agreedAt = new Date(price.yesHeldUntil!.getTime() - HOLD_MS)
        const { count } = await tools.tx.agreedPrice.updateMany({
          where: { id: price.id, version: price.version, state: 'OFFER', yesHeldById: yes.heldById },
          data: { state: 'AGREED', agreedAt, agreedById: yes.heldById, yesHeldUntil: null, yesHeldById: null, standingPrice: null, standingAgreedAt: null, standingAgreedById: null, version: { increment: 1 } },
        })
        if (count !== 1) continue
        const unitPrice = markMoney('price', priceText(price.unitPrice.toString()))
        tools.audit({ action: 'portalPricing.yes', recordType: 'AgreedPrice', recordId: price.id, companyId: price.companyId, before: { state: 'OFFER', unitPrice }, after: { state: 'AGREED', unitPrice, styleId: price.styleId, materialValueId: price.materialValueId, stepId: price.stepId, year: yes.year, agreedAt: agreedAt.toISOString() } })
        agreed++
      }
      if (agreed === 0) tools.audit({ action: 'portalPricing.yesNotTaken', recordType: 'Party', recordId: yes.partyId, companyId: yes.companyId, after: { year: yes.year } })
      else tools.emit({ type: 'agreed_price.changed', subject: yes.partyId, companyId: yes.companyId, payload: { partyId: yes.partyId, year: yes.year } })
      return { agreed }
    }, { ...COMMAND_SETTINGS, clock })
  }
  if (!may && waiting.length > 0) {
    await runCommand(system, { name: 'pricing.heldYesEnd', input: yes }, async (tools) => {
      await tools.tx.agreedPrice.updateMany({ where: { id: { in: waiting.map((price) => price.id) }, yesHeldById: yes.heldById, state: 'OFFER' }, data: { yesHeldUntil: null, yesHeldById: null, version: { increment: 1 } } })
      tools.audit({ action: 'pricing.heldYesEnd', recordType: 'Party', recordId: yes.partyId, companyId: yes.companyId, after: { year: yes.year, count: waiting.length } })
      tools.emit({ type: 'agreed_price.yes_not_taken', subject: yes.partyId, companyId: yes.companyId, payload: { partyId: yes.partyId, year: yes.year, heldById: yes.heldById, count: waiting.length, rowId: waiting[0]!.id } })
      return null
    }, { ...COMMAND_SETTINGS, clock })
  }
  return agreed
}

export function heldYesHandler(options: { readonly clock?: Clock } = {}): EventHandler {
  const clock = options.clock ?? serverClock
  const finalAtOf = (payload: unknown): unknown => (payload as { readonly finalAt?: unknown } | null)?.finalAt
  return defineHandler({
    name: HELD_YES_HANDLER,
    events: ['agreed_price.yes_held'],
    delayMs: (event, now) => holdWaitMs(finalAtOf(event.payload), now),
    async handle(event, tools) {
      if (!tools.asPartner || !event.companyId) return
      const { finalAt, partyId, ...yes } = agreedPriceYesHeld.payload.parse(event.payload)
      if (!partyId) return
      await untilDue(finalAt, clock)
      await giveYes({ system: tools.caller, asPartner: tools.asPartner }, { ...yes, partyId, companyId: event.companyId }, clock)
    },
  })
}

/** The sweep's part: every yes whose seconds are long over and that no job gave, person by person. */
export async function giveLateYeses(callers: GiveCallers, clock: Clock, onError: (error: unknown, partyId: string) => void): Promise<void> {
  const late = await callers.system.withClient((client) => client.agreedPrice.findMany({ where: { yesHeldUntil: { lt: new Date(clock.now().getTime() - HOLD_CAP_MS) } }, orderBy: [{ yesHeldUntil: 'asc' }, { id: 'asc' }], take: 500, select: { id: true, partyId: true, companyId: true, year: true, yesHeldById: true } }))
  const groups = new Map<string, HeldYes & { rowIds: string[] }>()
  for (const row of late) {
    const key = `${row.partyId}|${row.companyId}|${row.year}|${row.yesHeldById}`
    const group = groups.get(key) ?? { partyId: row.partyId, companyId: row.companyId, year: row.year, heldById: row.yesHeldById!, rowIds: [] }
    group.rowIds.push(row.id)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    try {
      await giveYes(callers, group, clock)
    } catch (error) {
      onError(error, group.partyId)
    }
  }
}

