import { describe, expect, it } from 'vitest'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import type { QueueKit } from '../../core/queue'
import { emailSendHandler } from '../email-out/outbound'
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
})
