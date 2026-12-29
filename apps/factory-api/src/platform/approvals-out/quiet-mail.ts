import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { KIND_RULES, type ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { APPROVAL_MAIL_TEMPLATES, requestMail } from '@nexus/factory-domain/approvals-out/mail'
import { isQuiet, quietAskWaitMs } from '@nexus/factory-domain/approvals-out/quiet'
import { newId } from '@nexus/factory-domain/core/ids'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { command, type CommandCaller } from '../../core/command'
import { serverClock, type Clock } from '../../core/time'
import { suppressedAmong } from '../email-out/outbound'
import { processEmail } from '../email-out/service'
import { defineHandler, type EventHandler } from '../outbox/dispatch'
import { noticeMailedTo } from '../portal/notifications/mailed'
import { partnerMailWords, partnerRefsOf } from '../portal/tasks/partner-label'
import { mayReadPrices } from '../portal/tasks/price-sight'
import { deliverMail, mailReadyFor, queueMail } from './mail'
import { makeLinkInCommand } from './office'
import { openAboutBefore } from './picture-before'
import { adapterOf } from './records'
import { localeOf, lockRequest } from './store'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'

/**
 * The mail of a quiet ask (factory-domain approvals-out/quiet; ./office.ts AskToWrite.quiet): the worker's handler on
 * `approval_request.asked` with `quiet`, ten minutes after the ask. Only while the request is still the one that waits (a newer ask
 * withdrew it, or it was answered in the portal: nothing), to the contact it was asked of, in their language, as the person who asked.
 * A link's token is never kept (only its hash), so the link is made here, in the mail's own command, once per request (a repeat of the
 * job answers from its receipt and sends nothing). Never to an address that gets the notice mail of the same request, and never to one
 * that bounced: the request waits on the customer's Home all the same.
 */

export const QUIET_ASK_MAIL_HANDLER = 'approvalsOut.quietMail'

/** One quiet ask's mail (the handler's work; tests call it). Whether it went. */
export async function mailQuietAsk(caller: CommandCaller, event: Pick<EventEnvelope, 'eventId' | 'payload'>, options: { readonly linkUrl?: (token: string) => string; readonly clock?: Clock } = {}): Promise<boolean> {
  const context = caller.factoryContext
  if (!isQuiet(event.payload) || !context || !('tenantId' in context)) return false
  const { tenantId } = context
  const { requestId } = event.payload as { readonly requestId: string }
  const clock = options.clock ?? serverClock
  const now = clock.now()
  const facts = await caller.withClient(async (client) => {
    const request = await client.approvalRequest.findUnique({ where: { id: requestId }, select: { id: true, status: true, kind: true, companyId: true, partyId: true, contactId: true, recordType: true, recordId: true, question: true, dueAt: true, createdById: true, createdAt: true } })
    if (!request || request.status !== 'OPEN' || !request.contactId || !request.createdById || (await openAboutBefore(client, [request])).size > 0) return null
    const { companyId, partyId, recordId, recordType } = request
    const kind = request.kind as ApprovalKind
    const contact = await client.partyContact.findFirst({ where: { id: request.contactId, partyId, status: 'ACTIVE' }, select: { email: true, language: true } })
    const to = contact?.email?.trim().toLowerCase()
    // The page behind its link shows sums: who sees no prices is asked in the portal alone.
    if (to && KIND_RULES[kind].price && !(await mayReadPrices(client, { companyId, partyId }, to))) return null
    const record = await adapterOf(kind, recordType)?.read(client, recordId, kind, { partyId, now })
    if (!contact || !to || !record || (await noticeMailedTo(client, tenantId, { kind: KIND_RULES[kind].task, companyId, partyId }, now)).has(to)) return null
    const party = await client.party.findUnique({ where: { id: partyId }, select: { language: true } })
    const company = await client.company.findUnique({ where: { id: companyId }, select: { legalName: true, tradeName: true, timezone: true } })
    const asker = await client.user.findUnique({ where: { id: request.createdById }, select: { id: true, displayName: true, email: true } })
    const refs = await partnerRefsOf(client, partyId, [{ type: recordType, id: recordId }], [])
    const locale = localeOf(contact.language ?? party?.language)
    return {
      companyId,
      partyId,
      contactId: request.contactId,
      askedById: request.createdById,
      to,
      locale,
      sender: asker ? { userId: asker.id, name: asker.displayName, email: asker.email } : null,
      // The same words as the ask's own mail (orders/ask-revised.ts): the customer's number of its order, never an amount.
      mail: { timeZone: company?.timezone ?? BUSINESS_TIME_ZONE, companyName: company?.tradeName ?? company?.legalName ?? '', kind, label: partnerMailWords(refs, { type: recordType, id: recordId }, record.label)[locale], question: refs.own(questionIn(request.question, locale)), dueAt: request.dueAt },
    }
  })
  if (!facts) return false
  const { companyId, partyId, contactId, to, locale, sender, mail } = facts
  const linkId = newId()
  const token = mintLinkToken({ tenantId, partyId, linkId })
  const { result, replayed } = await command(caller, { name: 'partners.approvals.quietMail', idempotencyKey: `quiet-ask-mail-${requestId}`, input: { requestId }, causationId: event.eventId }, async (tools) => {
    if ((await lockRequest(tools.tx, requestId)).status !== 'OPEN' || (await suppressedAmong(tools.tx, [to])).size > 0 || !(await mailReadyFor(tools, companyId, sender === null))) return { outboundId: null }
    // Made in the asker's name, as the ask's own link is: "Ask for a new link" on it tells them (links/renew.ts).
    await makeLinkInCommand(tools, { id: linkId, tokenHash: linkTokenHash(token.value), companyId, partyId, requestId, email: to, contactId, createdById: facts.askedById })
    return { outboundId: await queueMail(tools, { companyId, record: { type: 'OneOffLink', id: linkId }, template: APPROVAL_MAIL_TEMPLATES.request, to, locale, subject: requestMail(locale, mail, '').subject, sender }) }
  })
  if (replayed || !result.outboundId) return false
  const linkUrl = options.linkUrl ?? ((value: string) => `${processEmail().webOrigin}/l#token=${encodeURIComponent(value)}`)
  const url = linkUrl(token.value)
  return (await deliverMail(caller, result.outboundId, { body: requestMail(locale, mail, url).body, link: url }, sender?.name ?? null, clock)) === 'SENT'
}

/** The worker's handler (background.ts APPROVALS_OUT_HANDLERS). */
export function quietAskMailHandler(): EventHandler {
  return defineHandler({
    name: QUIET_ASK_MAIL_HANDLER,
    queue: 'mail-sends', // it visits the mail service itself
    events: ['approval_request.asked'],
    delayMs: quietAskWaitMs,
    async handle(event, tools) {
      await mailQuietAsk(tools.caller, event)
    },
  })
}
