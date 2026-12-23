import { describe, expect, it } from 'vitest'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import type { QueueKit } from '../../core/queue'
import { emailSendHandler } from '../email-out/outbound'
import { requestReceiptHandler } from '../../modules/sales/inquiries/receipt'
import { approvedSendHandler } from '../../modules/purchasing/po-approvals/approved-send'
import { customerNoticeHandler } from '../../modules/shipping/notices/handler'
import { shipDocumentsHandler } from '../../modules/shipping/documents/handler'
import { trackingLinkHandler } from '../../modules/shipping/tracking-link/handler'
import { quietAskMailHandler } from '../approvals-out/quiet-mail'
import { instantMailHandler, notificationsHandler } from '../notifications/fan-out'
import { paperMailNotGoneHandler, partnerInstantMailHandler, partnerNotificationsHandler } from '../portal/notifications/fan-out'
import { sharesNotifyHandler } from '../shares/notify'
import { defineHandler, dispatchEvent } from './dispatch'

/** A visit to a mail service may take two minutes: mails have a queue of their own, so a help call and the bell never stand behind one. */

const event = (type: string): EventEnvelope => ({ eventId: '01900000-0000-7000-8000-000000000001', type, version: 1, context: 'email', tenantId: '01900000-0000-7000-8000-000000000002', companyId: null, siteId: null, subject: 'x', correlationId: 'c', causationId: null, source: 'test', occurredAt: '2026-12-22T12:00:00.000Z', payload: {} })

describe('the queue of a handler', () => {
  it('is the mails\' own for a mail that is sent, and the shared one for everything else', async () => {
    const added: string[][] = []
    const kit = { prefix: 'x', add: async (queue: string, name: string) => void added.push([queue, name]) } as unknown as QueueKit
    const bell = defineHandler({ name: 'made.bell', events: ['email.queued'], handle: async () => undefined })
    await dispatchEvent(event('email.queued'), { kit, handlers: [emailSendHandler(), bell] })
    expect(added).toEqual([['mail-sends', 'email.sendQueued'], ['event-handlers', 'made.bell']])
  })

  it('holds every handler that visits a mail service itself, and never the bell of a help call', () => {
    const mails = [emailSendHandler(), instantMailHandler(), requestReceiptHandler(), approvedSendHandler(), customerNoticeHandler(), shipDocumentsHandler(), trackingLinkHandler(), quietAskMailHandler(), sharesNotifyHandler(), partnerInstantMailHandler({ cookieSecret: () => 'made-up' }), paperMailNotGoneHandler({ cookieSecret: () => 'made-up' })]
    expect(mails.filter((handler) => handler.queue !== 'mail-sends').map((handler) => handler.name)).toEqual([])
    expect([notificationsHandler().queue, notificationsHandler().events.includes('help_call.raised')]).toEqual([undefined, true])
    // Nor the customers' own bell: its mails follow in their queue.
    const bell = partnerNotificationsHandler({ cookieSecret: () => 'made-up' })
    expect([bell.queue, bell.events.includes('partner_notification.created')]).toEqual([undefined, false])
  })
})
