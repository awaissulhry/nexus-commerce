import { DomainError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { fromLine, messageIdFor } from '@nexus/factory-domain/email/headers'
import { undoNoticeWaitMs } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { events as shippingEvents } from '@nexus/factory-domain/shipping/events'
import { NOTICE_TEMPLATE, noticeLocaleOf, takenBackMail, TAKEN_BACK_TEMPLATE, toldItLeft } from '@nexus/factory-domain/shipping/notices/rules'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { COMMAND_SETTINGS, runCommand, type CommandTx } from '../../../core/command'
import { serverClock, type Clock } from '../../../core/time'
import { sendingIdentity, suppressedAmong } from '../../../platform/email-out/outbound'
import { processEmail, type EmailRuntime } from '../../../platform/email-out/service'
import { deliverLinkMail } from '../../../platform/links/mail'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { orderRefsOfShipment, orderWordsOf } from '../shipments/orders-of'
import { readShipment } from '../store'
import { TRACKING_MAIL_TEMPLATE } from '../tracking-link/template'

/**
 * A shipment that was marked as left and is here still ("Take back…"): who was TOLD that it left hears the truth, once, in a short mail
 * to the same address (the notice, the link to follow it, or the link to its papers). It waits the Undo's seconds like every news of a leaving: an Undo right
 * after the press comes before the first mail, so nobody hears of either. Left again meanwhile: nothing to say. The next leaving is
 * news again (notices.ts, ../tracking-link/make.ts read `lastTakenBack`). The portal's own notices: platform/portal/notifications/rules.
 */

export const TAKEN_BACK_HANDLER = 'shipping.takenBackNotice'

const statusChanged = shippingEvents.find((event) => event.type === 'shipment.status_changed')!.payload

/** The last time a customer was told that this shipment did not leave after all; null: never. */
export async function lastTakenBack(db: CommandTx, shipmentId: string): Promise<Date | null> {
  const row = await db.emailOutbound.findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, templateKey: TAKEN_BACK_TEMPLATE }, select: { queuedAt: true }, orderBy: { queuedAt: 'desc' } })
  return row?.queuedAt ?? null
}

/** The mail that brings the link to a shipment's papers, sent by itself when the goods leave. */
const PAPERS_LINK = 'shipping.documents_link'

/** The addresses that believe it left. */
async function believersOf(db: CommandTx, shipmentId: string): Promise<{ readonly email: string; readonly locale: string | null }[]> {
  const mails = await db.emailOutbound.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, templateKey: { in: [NOTICE_TEMPLATE, TRACKING_MAIL_TEMPLATE, TAKEN_BACK_TEMPLATE] }, status: { notIn: ['FAILED', 'WITHDRAWN'] } }, select: { to: true, templateKey: true, queuedAt: true, locale: true }, orderBy: { queuedAt: 'desc' } })
  // The papers of a shipment go out by themselves once it leaves: whoever got their link (orders, quality) was told so too.
  const links = await db.oneOffLink.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, purpose: 'DOCUMENT_VIEW', email: { not: null }, createdById: SYSTEM_ACTOR_ID }, select: { email: true, createdAt: true } })
  const order = links.length === 0 ? null : await db.shipment.findUnique({ where: { id: shipmentId }, select: { salesOrder: { select: { language: true } } } })
  const papers = links.map((link) => ({ to: [link.email!], templateKey: PAPERS_LINK, queuedAt: link.createdAt, locale: order?.salesOrder.language ?? null }))
  const told = [...mails, ...papers]
  return toldItLeft(told).map((email) => ({ email, locale: told.find((mail) => mail.to.includes(email))?.locale ?? null }))
}

/** Whether the customer was told that this shipment left: by mail, or in its portal (of the shipment, or of its package). */
export async function wasToldItLeft(db: CommandTx, shipment: { readonly id: string }): Promise<boolean> {
  if ((await believersOf(db, shipment.id)).length > 0) return true
  const pack = (await db.shipment.findUnique({ where: { id: shipment.id }, select: { packageId: true } }))?.packageId ?? null
  const last = await db.notification.findFirst({
    where: { partyId: { not: null }, OR: [{ recordType: 'Shipment', recordId: shipment.id, messageKey: { in: ['portal.shipment.shipped', 'portal.shipment.not_left'] } }, ...(pack ? [{ recordType: 'Package', recordId: pack, messageKey: { in: ['portal.package.left', 'portal.package.box_left', 'portal.package.not_left'] } }] : [])] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { messageKey: true },
  })
  return last !== null && !last.messageKey.endsWith('.not_left')
}

export function takenBackNoticeHandler(runtime: { readonly email?: () => EmailRuntime; readonly clock?: Clock } = {}): EventHandler {
  const email = runtime.email ?? processEmail
  const clock = runtime.clock ?? serverClock
  return defineHandler({
    name: TAKEN_BACK_HANDLER,
    events: ['shipment.status_changed'],
    delayMs: undoNoticeWaitMs,
    async handle(event, { caller }) {
      const payload = statusChanged.parse(event.payload)
      if (payload.from !== 'SHIPPED' || payload.to !== 'PACKED') return
      const words = await caller.withClient(async (client) => {
        const shipment = await readShipment(client, payload.shipmentId)
        if (!shipment || shipment.shippedAt !== null || (await believersOf(client, shipment.id)).length === 0) return null
        const company = await client.company.findUnique({ where: { id: shipment.companyId }, select: { legalName: true, tradeName: true } })
        return { customerRef: orderWordsOf(await orderRefsOfShipment(client, shipment)), companyName: company?.tradeName ?? company?.legalName ?? '' }
      })
      if (!words) return
      const outcome = await runCommand(
        caller,
        { name: TAKEN_BACK_HANDLER, idempotencyKey: `taken-back:${event.eventId}`, input: { shipmentId: payload.shipmentId }, causationId: event.eventId },
        async (tools) => {
          const { tx, now } = tools
          const shipment = await readShipment(tx, payload.shipmentId)
          if (!shipment || shipment.shippedAt !== null) return { mails: [] }
          const believers = await believersOf(tx, shipment.id)
          const suppressed = await suppressedAmong(tx, believers.map((person) => person.email))
          const going = believers.filter((person) => !suppressed.has(person.email))
          if (going.length === 0) return { mails: [] }
          let identity
          try {
            identity = await sendingIdentity(tx, shipment.companyId, null, 'NOTIFICATION')
          } catch (error) {
            if (!(error instanceof DomainError)) throw error
            identity = await sendingIdentity(tx, shipment.companyId, null, 'CONVERSATION')
          }
          const from = fromLine(identity, null)
          const mails: { readonly outboundId: string; readonly text: string }[] = []
          for (const person of going) {
            const locale = noticeLocaleOf(person.locale)
            const mail = takenBackMail({ locale, companyName: words.companyName, shipmentNumber: shipment.number, customerRef: words.customerRef })
            const outboundId = newId()
            await tx.emailOutbound.create({
              data: { id: outboundId, companyId: identity.companyId, identityId: identity.id, recordType: 'Shipment', recordId: shipment.id, templateKey: TAKEN_BACK_TEMPLATE, locale, fromAddress: from.address, fromName: from.name, to: [person.email], subject: mail.subject, emailMessageId: messageIdFor(outboundId, identity.domain), status: 'QUEUED', queuedAt: now, createdAt: now, updatedAt: now, createdById: null },
              select: { id: true },
            })
            tools.audit({ recordType: 'EmailOutbound', recordId: outboundId, companyId: identity.companyId, after: { templateKey: TAKEN_BACK_TEMPLATE, shipmentId: shipment.id, identityId: identity.id, recipients: 1, automatic: true, status: 'QUEUED' } })
            mails.push({ outboundId, text: mail.text })
          }
          tools.audit({ action: TAKEN_BACK_HANDLER, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { mails: mails.length, skipped: [...suppressed].length } })
          return { mails }
        },
        { ...COMMAND_SETTINGS, clock },
      )
      if (outcome.replayed) return
      for (const mail of outcome.result.mails) await deliverLinkMail(email(), caller, mail.outboundId, { body: mail.text, link: null }, null, clock)
    },
  })
}
