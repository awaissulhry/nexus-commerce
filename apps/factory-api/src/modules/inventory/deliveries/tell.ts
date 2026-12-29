import { DomainError, type BothWords } from '@nexus/factory-domain/core/errors'
import { DELIVERY_LIMITS } from '@nexus/factory-domain/inventory/deliveries/came'
import { orderWaitMs } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import { z } from 'zod'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { processFiles } from '../../../platform/files/service'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { sendClaim } from '../../purchasing/claims/send'
import { noteForPerson, wordsOf } from '../../purchasing/order-now/tell-person'
import { asPerson, codesOf } from '../../purchasing/po-approvals/approved-send'
import { settleDiscrepancy } from '../receipts/discrepancies'
import { sendReport } from '../receipts/report'
import { mayTellSupplier } from './came'

/**
 * The supplier hears what was wrong with a delivery when its Undo is over: the worker's handler of inventory.delivery_telling, as the person
 * who pressed, with the rights they have then, and with the very text they read in the window.
 *
 *   a bad delivery    its claim is sent (../../purchasing/claims/send): the mail with the claim letter and the photos the person added, or
 *                     noted as told another way. What is only missing is told in the same mail and marked reported
 *   only missing      the delivery's report (../receipts/report) with the same text
 *   photos            the page sends them up right after the press; the mail waits for them, at most a minute, then goes with what is there
 *
 * Taken back meanwhile, or told by hand: nothing happens. Refused in words (no address any more, no mailbox, the person closed or without the
 * right), nothing is lost: the bad delivery waits as "not told yet", and a note on the delivery's conversation says so to the person, or to
 * the colleagues who may tell the supplier.
 */

export const DELIVERY_TELLS_HANDLER = 'inventory.deliveryTells'

const payload = z.object({
  receiptId: z.uuid(),
  number: z.string(),
  supplierClaimId: z.uuid().nullable(),
  how: z.enum(['MAIL', 'OUTSIDE']),
  contactId: z.uuid().nullable(),
  askedById: z.uuid(),
  photos: z.number().int(),
  language: z.enum(['it', 'en']),
  message: z.string(),
  shortIds: z.array(z.uuid()),
})

const WORDS = {
  held: (number: string, reasons: BothWords): BothWords => ({
    en: `The supplier was not told about delivery ${number}: ${reasons.en} It waits under Buying › Bad deliveries.`,
    it: `Il fornitore non sa ancora della consegna ${number}: ${reasons.it} Aspetta in Acquisti › Consegne non buone.`,
  }),
  gone: (number: string, name: string | null): BothWords => ({
    en: `The supplier was not told about delivery ${number}: ${name ?? 'the person who pressed'} pressed "Put in stock" and may not write to the supplier any more. Read it and tell them.`,
    it: `Il fornitore non sa ancora della consegna ${number}: ${name ?? 'chi ha premuto'} l'ha messa in magazzino e non può più scrivere al fornitore. Leggila e avvisalo.`,
  }),
}

export type Told = 'TOLD' | 'HELD' | 'SETTLED'

async function photosThere(system: CommandCaller, claimId: string, wanted: number, until: number): Promise<void> {
  while (serverClock.now().getTime() < until) {
    const there = await system.withClient((client) => client.storedFile.count({ where: { recordType: 'SupplierClaim', recordId: claimId, kind: 'PHOTO', status: 'AVAILABLE' } }))
    if (there >= wanted) return
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
}

/** Tells the supplier now (the handler after its wait; tests call it with the system caller). */
export async function deliveryTells(system: CommandCaller, event: { readonly eventId: string; readonly occurredAt: string; readonly payload: unknown }): Promise<Told> {
  const told = payload.parse(event.payload)
  const read = () =>
    system.withClient(async (client) => {
      const receipt = await client.goodsReceipt.findUnique({ where: { id: told.receiptId }, select: { id: true, number: true, status: true, companyId: true, siteId: true, supplierId: true } })
      if (!receipt || receipt.status !== 'POSTED') return null
      const claim = told.supplierClaimId ? await client.supplierClaim.findUnique({ where: { id: told.supplierClaimId }, select: { id: true, number: true, status: true, version: true } }) : null
      if (told.supplierClaimId && claim?.status !== 'DRAFT') return null
      const short = await client.receiptDiscrepancy.findMany({ where: { id: { in: told.shortIds }, status: 'OPEN' }, select: { id: true, version: true } })
      if (!claim && short.length === 0) return null
      return { receipt, claim, short }
    })
  const found = await read()
  if (!found) return 'SETTLED'
  const { receipt, claim, short } = found
  const place = { companyId: receipt.companyId, siteId: receipt.siteId, partyId: receipt.supplierId }
  const hold = async (words: BothWords, codes: readonly string[]): Promise<Told> => {
    await command(system, { name: 'inventory.deliveryNotTold', idempotencyKey: `delivery-not-told-${event.eventId}`, input: { receiptId: receipt.id } }, async (tools) => {
      await noteForPerson(tools, { record: { type: 'GoodsReceipt', id: receipt.id }, place, permission: PURCHASING_CLAIMS_MANAGE, personId: told.askedById, words, says: 'notifications.purchasing.deliveryNotTold' })
      tools.audit({ action: 'inventory.deliveryNotTold', recordType: 'GoodsReceipt', recordId: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, after: { codes: [...codes], words: words.en } })
      tools.emit({ type: 'inventory.delivery_not_told', subject: receipt.id, companyId: receipt.companyId, siteId: receipt.siteId, payload: { receiptId: receipt.id, number: receipt.number, supplierClaimId: claim?.id ?? null, codes: [...codes] } })
      return { held: true }
    })
    return 'HELD'
  }
  const person = await asPerson(system, told.askedById, serverClock.now())
  if (!mayTellSupplier(actorOf(person.factoryContext!), place)) {
    const presser = await system.withClient((client) => client.user.findUnique({ where: { id: told.askedById }, select: { displayName: true } }))
    return hold(WORDS.gone(receipt.number, presser?.displayName ?? null), ['PERSON_MAY_NOT'])
  }
  if (claim && told.how === 'MAIL' && told.photos > 0) await photosThere(system, claim.id, told.photos, Date.parse(event.occurredAt) + DELIVERY_LIMITS.photoWaitMs)
  // The photos may have taken a minute: a delivery taken back since is not told.
  if (!(await read())) return 'SETTLED'
  const mail = told.how === 'MAIL' && told.contactId ? { contactIds: [told.contactId], language: told.language, message: told.message } : null
  const key = `delivery-tells-${event.eventId}`
  try {
    if (claim) {
      await sendClaim(processFiles(), person, claim.id, { version: claim.version, mail }, key, { withPhotos: true })
      for (const row of short) await settleDiscrepancy(person, receipt.id, row.id, { version: row.version, to: 'SENT', note: `Told with ${claim.number}` }, `${key}-${row.id}`)
    } else if (mail) await sendReport(person, receipt.id, { ...mail, discrepancyIds: short.map((row) => row.id) }, key)
    else for (const row of short) await settleDiscrepancy(person, receipt.id, row.id, { version: row.version, to: 'SENT', note: 'Told outside the app.' }, `${key}-${row.id}`)
    return 'TOLD'
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    // Taken back, or told by hand, in the same moment: that one won, and nothing is wrong.
    if (!(await read())) return 'SETTLED'
    return hold(WORDS.held(receipt.number, wordsOf(error)), codesOf(error))
  }
}

export function deliveryTellsHandler(): EventHandler {
  return defineHandler({
    name: DELIVERY_TELLS_HANDLER,
    events: ['inventory.delivery_telling'],
    delayMs: orderWaitMs,
    async handle(event, tools) {
      const wait = orderWaitMs(event, serverClock.now())
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      await deliveryTells(tools.caller, event)
    },
  })
}
