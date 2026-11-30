import { cleanBody, MAX_BODY_LENGTH } from '@nexus/factory-domain/threads/rules'
import { actorOf } from '../../core/context'
import { ApiError } from '../../core/errors'
import { aboutProblems, type About, type AboutKind } from './about'
import { ensureThread, writeMessage, type ThreadTools } from './threads'

/**
 * The factory's own customer-visible message (owr- S1 THE CHAT, owr-s1-1 step 5; LF2 plan/S1-contract.md § 2 "Exported writer";
 * S1's answer of 2026-11-29 23:29 to S2's G1 "Ask the customer", walk 88): the ONE writer of a message the factory sends the customer
 * as itself — no person's name. S2's owr-s2-9 calls it from its own command ("Ask the customer": the floor's question goes into the
 * customer's ORDER chat as the factory; never a worker, a basket number or who asked).
 *
 *   postFactoryMessage(tools, input)   inside the CALLER's command (its transaction, audit and events): the record's thread (made when
 *                                      it has none), ONE message — OUTBOUND, PARTNER, channel APP, author SYSTEM with no id and no name
 *                                      (the portal draws "The factory": THE face rule), what it is about when the caller names a part
 *                                      of the order (a line …: about.ts), no event key — and one audit row `threads.factoryMessage`
 *                                      naming `actorId` (who pressed it: in the AUDIT row only, never in the message or its arguments)
 *
 * Unlike a quiet line (./quiet-lines.ts) it RINGS like any shared message: writeMessage emits thread.message_posted, so the portal's
 * news tells the customer's readers (portal/notifications rules/records.ts portalNews.messagePosted, as a reply in the portal does),
 * the office's followers hear of it, it moves the thread's last activity, reopens a conversation marked done and counts as unread for
 * the customer. Refused (an internal error: the caller's bug, nothing written): a DRAFT request (a draft has no chat with the factory),
 * a record that is not found or has no customer, an empty or too long text, an about that is not a part of this order. The party is
 * ALWAYS the record's own (its thread's, from the record's resolver) — never an input (the brand wall).
 */

export interface FactoryMessageInput {
  readonly record: { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string }
  readonly bodyText: string
  /** What it is about: a part of the order (about.ts ABOUT_KINDS; a sales order's thread only, never a work order: office only). */
  readonly aboutKind?: AboutKind
  readonly aboutId?: string
  /** Who pressed it: in the audit row only, never in the message. */
  readonly actorId: string | null
}

export async function postFactoryMessage(tools: ThreadTools, input: FactoryMessageInput): Promise<{ messageId: string; threadId: string }> {
  const { tx } = tools
  if (input.record.type === 'PortalOrderRequest') {
    const request = await tx.portalOrderRequest.findUnique({ where: { id: input.record.id }, select: { status: true } })
    if (!request) throw new ApiError('internal_error', 'A factory message goes to an order that exists.')
    if (request.status === 'DRAFT') throw new ApiError('internal_error', 'A factory message never goes to a draft: a draft has no chat with the factory.')
  } else if (!(await tx.salesOrder.findUnique({ where: { id: input.record.id }, select: { id: true } }))) {
    throw new ApiError('internal_error', 'A factory message goes to an order that exists.')
  }
  const bodyText = cleanBody(input.bodyText)
  if (bodyText === '' || bodyText.length > MAX_BODY_LENGTH) throw new ApiError('internal_error', `A factory message has 1 to ${MAX_BODY_LENGTH} characters.`)
  const about: About | null = input.aboutKind && input.aboutId ? { kind: input.aboutKind, id: input.aboutId } : null
  if ((input.aboutKind === undefined) !== (input.aboutId === undefined)) throw new ApiError('internal_error', 'A factory message names what it is about with its kind and its id, both or neither.')
  const { thread } = await ensureThread(tools, input.record, null)
  // The party is the record's own (the thread takes it from the record's resolver): a record of no customer takes no factory message.
  if (thread.partyId === null) throw new ApiError('internal_error', 'This order has no customer to send a factory message to.')
  if (about) {
    const issues = await aboutProblems(tx, actorOf(tools.context), thread, about, 'PARTNER')
    if (issues.length > 0) throw new ApiError('internal_error', `A factory message is about a part of its own order: ${issues[0]!.message}`)
  }
  const message = await writeMessage(tools, thread, {
    direction: 'OUTBOUND',
    channel: 'APP',
    author: { kind: 'SYSTEM', id: null, name: null },
    bodyText,
    ...(about ? { about } : {}),
  })
  tools.audit({
    action: 'threads.factoryMessage',
    recordType: 'Message',
    recordId: message.id,
    companyId: thread.companyId,
    siteId: thread.siteId,
    after: { threadId: thread.id, recordType: input.record.type, recordId: input.record.id, actorId: input.actorId, ...(about ? { about: { kind: about.kind, id: about.id } } : {}) },
  })
  return { messageId: message.id, threadId: thread.id }
}
