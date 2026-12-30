import { z } from 'zod'
import { leavingStands, undoNoticeWaitMs } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { events as shippingEvents } from '@nexus/factory-domain/shipping/events'
import { serverClock, type Clock } from '../../../core/time'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { processEmail, type EmailRuntime } from '../../../platform/email-out/service'
import { processFiles, type FilesRuntime } from '../../../platform/files/service'
import { readShipment } from '../store'
import { mailParcelLeft } from '../tracking-link/handler'
import { attachDocuments, attachStateProblem } from './attach'
import { byHandWhy, tellByHand } from './by-hand'
import { NoRecipientsError, papersReached, sendDocumentLinks } from './link'
import { readDocuments } from './read'
import { putRightPaperOn } from './right-paper'

/**
 * The worker's handler of the goods leaving (B-W1-49; PLAN §4.7 14-ship "DoC by link"; Reg. (EU) 2016/425 art. 8(8)):
 *
 *   shipment.status_changed → SHIPPED   attach the documents (attach.ts); the ORDERS contacts are told that the goods left, with the parcel's page and
 *                                       their link to the papers in ONE mail (../tracking-link/handler); then whoever of the ORDERS and QUALITY
 *                                       contacts has no link to them yet gets it in a mail of its own (link.ts, once per address: a repeated event
 *                                       sends nothing): a quality contact, or everybody when no page can go (a TEST label); when no mail can carry
 *                                       it, a task for who marked them handed over (by-hand.ts)
 *   ddt.issued, a replacement           attach again: the new DDT's copy joins the link the party already has
 *   shipment.forwarded, .part_sent      goods leave OUR warehouse, whole or some pieces: attach again, without a mail. A wrong paper that was
 *                                       taken back while they lay there went off them; the right one is put on now, on the link they have
 *   style.compliance_document_*         the right paper of a product is filed: onto every shipment that left with the wrong one (right-paper.ts)
 *
 * The DDT's PDF is stored right after its issuing command commits, so the job may find it missing: it throws and the
 * queue tries again, and on its last try it attaches what is there (the DoC never waits for the DDT). A party with no
 * contact to mail is not an error: the office sees "no link sent" on the Documents tab. The leaving waits the Undo's seconds
 * (undoNoticeWaitMs; a replaced DDT does not): taken back by then, nothing is attached or mailed (the next leaving does it).
 * Both commands take keys made from the event, so a repeated job answers from their receipts.
 */

export const SHIP_DOCUMENTS_HANDLER = 'shipping.shipDocuments'
const ATTEMPTS = 8

const statusChanged = shippingEvents.find((event) => event.type === 'shipment.status_changed')!.payload
const ddtIssued = shippingEvents.find((event) => event.type === 'ddt.issued')!.payload

const PAPER_FILED = ['style.compliance_document_issued', 'style.compliance_document_replaced', 'style.compliance_document_taken_back'] as const
/** Which paper it is; `inForceFileId` null: a wrong one was taken back and there is no right one yet. */
const paperFiled = z.object({ styleId: z.uuid(), kind: z.enum(['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION']), language: z.string(), revision: z.number().int(), inForceFileId: z.uuid().nullable().optional() })

/** Goods that leave our own warehouse: only which shipment it is. */
const leftOurs = z.object({ shipmentId: z.uuid() })

/** The DDT's PDF is not stored yet: the job tries again. */
export class DdtPdfPending extends Error {
  override name = 'DdtPdfPending'
}

export function shipDocumentsHandler(runtime: { readonly files?: () => FilesRuntime; readonly email?: () => EmailRuntime; readonly clock?: Clock } = {}): EventHandler {
  const files = runtime.files ?? processFiles
  const email = runtime.email ?? processEmail
  const clock = runtime.clock ?? serverClock
  return defineHandler({
    name: SHIP_DOCUMENTS_HANDLER,
    queue: 'mail-sends', // it visits the mail service itself
    events: ['shipment.status_changed', 'ddt.issued', 'shipment.forwarded', 'shipment.part_sent', ...PAPER_FILED],
    attempts: ATTEMPTS,
    delayMs: undoNoticeWaitMs,
    async handle(event, tools) {
      if ((PAPER_FILED as readonly string[]).includes(event.type)) {
        const paper = paperFiled.parse(event.payload)
        if (paper.inForceFileId !== null) await putRightPaperOn(files(), tools.caller, paper, event.eventId)
        return
      }
      let shipmentId: string
      let send: boolean
      if (event.type === 'shipment.status_changed') {
        const payload = statusChanged.parse(event.payload)
        if (payload.to !== 'SHIPPED') return
        // owr-ov-dundo (BLOCKS D47): a delivery or a return undone is no leaving (its documents went when the goods left).
        if (payload.from === 'DELIVERED' || payload.from === 'RETURNED') return
        shipmentId = payload.shipmentId
        send = true
      } else if (event.type !== 'ddt.issued') {
        shipmentId = leftOurs.parse(event.payload).shipmentId
        send = false
      } else {
        const payload = ddtIssued.parse(event.payload)
        if (!payload.replacement) return
        shipmentId = payload.shipmentId
        send = false
      }
      const shipment = await tools.caller.withClient((client) => readShipment(client, shipmentId))
      if (!shipment || attachStateProblem(shipment.status) !== null || (send && !leavingStands(shipment, event))) return
      const { documents } = await tools.caller.withClient((client) => readDocuments(client, shipment))
      const ddt = documents.documents.find((document) => document.kind === 'DDT')
      if (ddt && ddt.state === 'MISSING' && ddt.documentId !== null && tools.attempt < ATTEMPTS) {
        throw new DdtPdfPending(`DDT ${ddt.number} of shipment ${shipment.number} has no stored PDF yet; the documents are attached on the next try.`)
      }
      const attach = () => attachDocuments(files(), tools.caller, shipment, { idempotencyKey: `ship-docs:attach:${event.eventId}`, causationId: event.eventId })
      if (!send) return void (await attach())
      const tell = () => mailParcelLeft({ caller: tools.caller, email, clock }, event, shipment)
      try {
        await attach()
      } catch (error) {
        // No paper could be put on it, not even at the last try: the customer hears all the same that the goods left (their link shows the papers once they are there).
        if (tools.attempt >= ATTEMPTS) await tell()
        throw error
      }
      await tell()
      if (await papersReached(tools.caller, shipment)) return
      // No mail can carry the link: who marked the goods handed over is told to give it themselves. Nothing to try again.
      const byHand = await byHandWhy(tools.caller, shipment)
      if (byHand) return void (await tellByHand(tools.caller, event.tenantId, shipment, byHand, event.eventId))
      try {
        await sendDocumentLinks({
          email: email(),
          caller: tools.caller,
          delivery: tools.caller,
          shipment,
          reason: 'SHIPPED',
          to: { kind: 'default' },
          sender: null,
          idempotencyKey: `ship-docs:link:${event.eventId}`,
          causationId: event.eventId,
        })
      } catch (error) {
        if (error instanceof NoRecipientsError) return
        throw error
      }
    },
  })
}
