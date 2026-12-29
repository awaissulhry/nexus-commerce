import { z } from 'zod'
import { defineEvent } from '../events/define'
import { HOLD_LOST } from './hold'
import { ANSWER_CHANNELS, APPROVAL_DECISIONS, APPROVAL_KINDS } from './kinds' // B-PR-24: APPROVAL_DECISIONS

/**
 * Approval requests to partners (B-W2b-184). apps/factory-api's platform/approvals-out emits them; the office screens of the
 * record (its approvals panel, Home) refresh on them (partners.approvals.view over the event's company). The partner's own
 * screens follow its task (partner_task.*). Ids, kinds and states only: never a name, an address, the words or an amount.
 *
 *   approval_request.asked      the office asked (the request, its APPROVAL link and the partner's task in one command)
 *   approval_request.answered   the partner answered (APPROVED, APPROVED_WITH_CHANGES or REFUSED), by its link or portal
 *   approval_request.answer_held  the partner answered and may still take it back for some seconds (./hold.ts): no screen of the office hears it
 *   approval_request.answer_not_taken  an answer that waited could not be given (withdrawn, changed, answered first, no right any more)
 *   approval_request.colleague_asked  a person of the customer who may not answer it (no prices) asked the colleagues who may
 *   approval_request.withdrawn  the office withdrew an open request (its link stops, its task is cancelled)
 *   approval_request.expired    nobody answered by the due time (the expiry job)
 *
 * B-PR-24 (production plan §3 "Full control: decide for a brand or undo, always with a reason it reads"; 08-backend §4.6, §6):
 *   approval_request.decided_for_party  an office person decided an open request for its party (production.brand.override,
 *                                       step-up; never the person who asked it; never a concession, a revised order, a
 *                                       signature or a proof) — the party reads why
 *   approval_request.reversed           an office person put the party's answer back, once, with why the party reads (the
 *                                       answer itself never changes; never on those four kinds)
 * Ids, kinds and the decision only: never the reason, the typed name or the person.
 */

const live = (fields: readonly string[]) => ({ permission: 'partners.approvals.view', fields }) as const
const kind = z.enum(APPROVAL_KINDS)
const about = { requestId: z.uuid(), kind, recordType: z.string(), recordId: z.uuid(), partyId: z.uuid() }
const FIELDS = ['requestId', 'kind', 'recordType', 'recordId', 'partyId'] as const

export const events = [
  defineEvent({
    type: 'approval_request.asked',
    context: 'approvals-out',
    description: 'The office asked a customer, supplier or outside signer to approve a record (by link and in its portal).',
    // `quiet` (./quiet.ts): its mail waits ten minutes and makes the link then, so a quiet ask names none yet (`linkId` null). A flag
    // only: never a live field.
    payload: z.strictObject({ ...about, dueAt: z.string(), linkId: z.uuid().nullable(), taskId: z.uuid(), files: z.number().int().min(0), quiet: z.boolean().optional() }),
    live: live([...FIELDS]),
  }),
  defineEvent({
    type: 'approval_request.answered',
    context: 'approvals-out',
    description: 'A partner answered an approval request: approved, approved with changes or refused, signed with its typed name.',
    payload: z.strictObject({ ...about, status: z.enum(['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED']), via: z.enum(ANSWER_CHANNELS), markedUp: z.boolean() }),
    live: live([...FIELDS, 'status', 'via']),
  }),
  defineEvent({
    type: 'approval_request.answer_held',
    context: 'approvals-out',
    description: 'A customer answered an approval request in its portal and can take the answer back for some seconds; the worker makes it the answer at `finalAt` (./hold.ts).',
    payload: z.strictObject({ holdId: z.uuid(), requestId: z.uuid(), partyId: z.uuid(), finalAt: z.string() }),
  }),
  defineEvent({
    type: 'approval_request.answer_not_taken',
    context: 'approvals-out',
    description: 'An answer a customer could take back for some seconds could not become the answer at the end (./hold.ts HOLD_LOST): the person who gave it is told why.',
    payload: z.strictObject({ holdId: z.uuid(), requestId: z.uuid(), partyId: z.uuid(), reason: z.enum(HOLD_LOST) }),
    live: live(['requestId', 'partyId']),
  }),
  defineEvent({
    type: 'approval_request.colleague_asked',
    context: 'approvals-out',
    description: 'A person of the customer who may not answer a request with an amount in it (their role sees no prices) asked the colleagues who may: they read it in their bell.',
    payload: z.strictObject({ requestId: z.uuid(), partyId: z.uuid(), askedById: z.uuid() }),
  }),
  defineEvent({
    type: 'approval_request.withdrawn',
    context: 'approvals-out',
    description: 'The office withdrew an open approval request: its link opens nothing any more, its task is cancelled.',
    payload: z.strictObject({ ...about }),
    live: live([...FIELDS]),
  }),
  defineEvent({
    type: 'approval_request.expired',
    context: 'approvals-out',
    description: 'Nobody answered an approval request by its due time: it expired, its link stopped, its task was cancelled.',
    payload: z.strictObject({ ...about }),
    live: live([...FIELDS]),
  }),
  // ---- B-PR-24: decided for the party, and its answer put back ---------------------------------------------------------------
  defineEvent({
    type: 'approval_request.decided_for_party',
    context: 'approvals-out',
    description: 'An office person decided an open approval request for its party, with a reason the party reads (never on a concession or a signature; a revised order or a proof only past the OWN_WORD warning, with a reason).',
    payload: z.strictObject({ ...about, decision: z.enum(APPROVAL_DECISIONS) }),
    live: live([...FIELDS, 'decision']),
  }),
  defineEvent({
    type: 'approval_request.reversed',
    context: 'approvals-out',
    description: "An office person put a party's answer to an approval request back, once, with a reason the party reads; the answer itself is kept.",
    /** `tellAt`: it can be undone, so the party is told of it from then on, and not at all when it was undone by then; absent: they were told with it. */
    payload: z.strictObject({ ...about, tellAt: z.iso.datetime().optional() }),
    live: live([...FIELDS]),
  }),
  defineEvent({
    type: 'approval_request.reversal_undone',
    context: 'approvals-out',
    description: "A party's answer about the design of an order that the office had put back counts again, as it was.",
    payload: z.strictObject({ ...about }),
    live: live([...FIELDS]),
  }),
] as const
