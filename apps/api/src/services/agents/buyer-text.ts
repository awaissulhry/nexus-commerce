/**
 * Round 36 — our words to a buyer, in the records of the requests that carried them.
 *
 * A request is kept for ever (AgentApproval, its plan steps, its change, its exemplar), a chat is not: Amazon's after 30 days, the
 * others after some months, and at once when a buyer asks to be forgotten. Our answer often says what the chat was about ("your knee
 * is still swollen, so …"). So:
 *
 *   the run of a call never keeps such words, nor what somebody typed to find a person (secret-args.ts `keptArgs`): the request has them.
 *   when a chat is cleaned or deleted, its words go out of every record of a request too (`forgetWordsOf`). What stays: which tool,
 *   which chat, which order, when, who approved, how many. A request that still waits is closed: it must not run on empty words. And what a
 *   mail service or a channel answered about the person ("mailbox … does not exist") loses the person: the reason of a request and of a
 *   step, the fault of a run, the note in the history.
 *
 * Where a buyer lives is not kept that long: it goes when its request is over (address-records.ts), and here when they ask to be forgotten.
 *
 * It imports no tool: the chats' own services call it, and the tools call them.
 */
import { Prisma } from '@nexus/database'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import { namesOf, personOfAddress, withoutPerson, type PersonInText } from '@nexus/shared/message-privacy'
import prisma from '../../db.js'
import { forgetAddressesOf } from './address-records.js'
import { PLAN_TOOL } from './tool-types.js'

/**
 * The tools whose requests carry words to a buyer, and the arguments that hold them. tool-contract.vitest.test.ts holds it: every
 * change tool that needs the right to write to buyers (messages.send) is here.
 */
export const BUYER_TEXT_ARGS: Readonly<Record<string, readonly string[]>> = {
  'send-customer-message': ['message'],
  'answer-buyer': ['text', 'english'],
  'save-answer-draft': ['text', 'english'],
  'message-buyers': ['texts', 'english'],
  'decide-automatic-drafts': [],
  // Its preview shows an owner the last drafts of each message (it needs messages.manage).
  'run-automatic-messages': [],
}
const TOOLS = Object.keys(BUYER_TEXT_ARGS)

/** What a run keeps in place of the words. */
export const NOT_KEPT = '(not kept here)'
/** What a cleaned record says in place of the words. */
export const CLEANED = '(taken out: the chat was cleaned)'
const GONE = 'the chat it was for was cleaned, so its words are gone. Ask again if it is still needed.'
/** Why a request that still waited is closed (the Approvals page shows what stands after "expired:"). */
export const CLEANED_REASON = `expired: ${GONE}`

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Keys whose value is always our words or a person, also when it is one word ("Grazie"). */
const WORD_KEYS = new Set(['text', 'textEn', 'texts', 'english', 'message', 'subject', 'body', 'draft', 'words', 'summary', 'note', 'signature', 'title', 'to', 'buyer', 'name', 'recipient'])
/** Keys whose value is never words, also when it has a space in it. */
const PLAIN_KEYS = new Set(['tool', 'toolName', 'chatId', 'threadId', 'orderId', 'orderIds', 'order', 'orders', 'channel', 'marketplace', 'market', 'language', 'template', 'route', 'way', 'action'])

/** The same record without words: a sentence goes, whatever its key; ids, codes, numbers and yes / no stay. */
export function withoutWords(value: unknown, key = ''): unknown {
  if (typeof value === 'string') return PLAIN_KEYS.has(key) ? value : WORD_KEYS.has(key) || /\s/.test(value.trim()) ? CLEANED : value
  if (Array.isArray(value)) return value.map((one) => withoutWords(one, key))
  if (!isRecord(value)) return value
  // Under a key of words nothing stays readable ({ texts: { it: "…" } }).
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withoutWords(one, WORD_KEYS.has(key) ? key : name)]))
}

type Row = { id: string }
const json = (value: unknown) => (value === null || value === undefined ? Prisma.DbNull : (withoutWords(value) as Prisma.InputJsonValue))

/** Why a request with the address of a buyer who asked to be forgotten is closed. */
const FORGOTTEN = 'the buyer asked to be forgotten, so the address is gone.'

/**
 * The words of these chats (and orders) go out of the records of every request that was for them: found by the id of the chat or of its order.
 * `orderIds`: named only when the buyer asked to be forgotten; then their address goes out of a request that still waits too. A chat that is
 * cleaned because its time has come stops no change of an address.
 * Safe to run twice. Throws when the database does not answer: the caller tries again.
 */
export async function forgetWordsOf(chatIds: readonly string[], orderIds: readonly string[] = []): Promise<{ requests: number }> {
  if (!chatIds.length && !orderIds.length) return { requests: 0 }
  await forgetAddressesOf(orderIds, FORGOTTEN)
  const workspaceId = workspaceIdForQuery()
  const chats = await prisma.buyerThread.findMany({ where: { id: { in: [...chatIds] } }, select: { id: true, orderId: true, buyerName: true } })
  const ids = [...new Set([...chatIds, ...orderIds, ...chats.flatMap((chat) => chat.orderId ?? [])])]
  /*
   * An id stands in quotes in the JSON as text, and an id has no sign that JSON writes in another way: so "is it in there" is asked of
   * the whole record, wherever the tool put it ({ chatId }, { orderIds: [...] }, lines[].orderId).
   */
  const like = ids.map((id) => `%"${id.replace(/[\\%_]/g, '\\$&')}"%`)
  const steps = await prisma.$queryRaw<Array<Row & { approvalId: string }>>`
    SELECT id, "approvalId" FROM "AgentPlanStep"
     WHERE "workspaceId" = ${workspaceId} AND "toolName" = ANY(${TOOLS}) AND (args::text LIKE ANY(${like}) OR preview::text LIKE ANY(${like}))`
  // A plan that runs at this moment: a step it did not reach must not write to the buyer on words that are gone.
  await prisma.agentPlanStep.updateMany({ where: { id: { in: steps.map((step) => step.id) }, status: 'pending' }, data: { status: 'skipped', reason: `not run — ${GONE}`, endedAt: new Date() } })
  const approvals = await prisma.$queryRaw<Array<Row & { agentRunId: string }>>`
    SELECT id, "agentRunId" FROM "AgentApproval"
     WHERE "workspaceId" = ${workspaceId} AND (id = ANY(${steps.map((step) => step.approvalId)})
       OR ("toolName" = ANY(${TOOLS}) AND (args::text LIKE ANY(${like}) OR preview::text LIKE ANY(${like}))))`
  const approvalIds = approvals.map((row) => row.id)
  // Runs of before this release kept the words of every call, also of one that was refused and left no request.
  const runs = await prisma.$queryRaw<Row[]>`
    SELECT id FROM "AgentRun"
     WHERE "workspaceId" = ${workspaceId} AND (id = ANY(${approvals.map((row) => row.agentRunId)})
       OR ("agentKey" = 'claude' AND input->>'tool' = ANY(${TOOLS}) AND input::text LIKE ANY(${like})))`
  const exemplars = await prisma.$queryRaw<Row[]>`
    SELECT id FROM "AgentExemplar"
     WHERE "workspaceId" = ${workspaceId} AND situation->>'toolName' = ANY(${TOOLS}) AND (situation::text LIKE ANY(${like}) OR proposal::text LIKE ANY(${like}))`
  const person = await personsOf(chats, ids)
  await cleanApprovals(approvalIds, person)
  await cleanSteps(steps.map((step) => step.id), person)
  await cleanHistory(approvalIds, person)
  // A taught example without its words teaches nothing: it goes.
  await prisma.agentExemplar.deleteMany({ where: { id: { in: exemplars.map((row) => row.id) } } })
  await cleanRuns(runs.map((run) => run.id), person)
  return { requests: approvalIds.length }
}

/** Who these chats and orders are about, for taking the person out of a sentence of a mail service, a channel or a fault. */
async function personsOf(chats: ReadonlyArray<{ buyerName: string | null }>, orderIds: readonly string[]): Promise<PersonInText> {
  const orders = await prisma.order.findMany({ where: { id: { in: [...orderIds] } }, select: { channelOrderId: true, customerName: true, shippingAddress: true, shippingAddressOverride: true } })
  const places = orders.flatMap((order) => [personOfAddress(order.shippingAddress), personOfAddress(order.shippingAddressOverride)])
  return {
    names: [...chats.flatMap((chat) => namesOf(chat.buyerName)), ...orders.flatMap((order) => namesOf(order.customerName)), ...places.flatMap((place) => place.names)],
    address: places.flatMap((place) => place.address), keep: orders.map((order) => order.channelOrderId),
  }
}

/** The history of the decisions: what was said when a request of these failed. */
async function cleanHistory(approvalIds: string[], person: PersonInText): Promise<void> {
  const rows = await prisma.$queryRaw<Array<Row & { note: string }>>`
    SELECT id, note FROM "AgentControlAudit"
     WHERE "workspaceId" = ${workspaceIdForQuery()} AND note IS NOT NULL AND ("toValue"->>'approvalId' = ANY(${approvalIds}) OR "fromValue"->>'approvalId' = ANY(${approvalIds}))`
  for (const { id, note } of rows) {
    const clean = withoutPerson(note, person)
    if (clean !== note) await prisma.agentControlAudit.update({ where: { id }, data: { note: clean } })
  }
}

async function cleanSteps(ids: string[], person: PersonInText): Promise<void> {
  for (const id of ids) {
    const step = await prisma.agentPlanStep.findUnique({ where: { id }, select: { args: true, preview: true, reason: true } })
    if (step) await prisma.agentPlanStep.update({ where: { id }, data: { args: withoutWords(step.args) as Prisma.InputJsonValue, preview: json(step.preview), ...(step.reason ? { reason: withoutPerson(step.reason, person) } : {}) } })
  }
}

async function cleanApprovals(ids: string[], person: PersonInText): Promise<void> {
  for (const id of ids) {
    // First closed, then cleaned: a request that waits must never run on words that are gone.
    await prisma.agentApproval.updateMany({
      where: { id, status: { in: ['pending', 'scheduled'] } },
      data: { status: 'expired', executeAfter: null, decisionVia: null, reason: CLEANED_REASON },
    })
    const ap = await prisma.agentApproval.findUnique({ where: { id }, select: { args: true, preview: true, summary: true, toolName: true, reason: true } })
    if (!ap) continue
    // A plan's own row holds its title and a count of its steps, no words of theirs: only the title goes.
    const plan = ap.toolName === PLAN_TOOL
    const untitled = (value: unknown) => (isRecord(value) && 'title' in value ? { ...value, title: CLEANED } : value) as Prisma.InputJsonValue
    await prisma.agentApproval.update({
      where: { id },
      data: { args: plan ? untitled(ap.args) : (withoutWords(ap.args) as Prisma.InputJsonValue), preview: plan ? untitled(ap.preview ?? {}) : json(ap.preview), ...(ap.summary && !plan ? { summary: CLEANED } : {}), ...(ap.reason ? { reason: withoutPerson(ap.reason, person) } : {}) },
    })
    for (const change of await prisma.agentChange.findMany({ where: { approvalId: id, toolName: { in: TOOLS } }, select: { id: true, before: true, after: true, undoArgs: true } })) {
      await prisma.agentChange.update({ where: { id: change.id }, data: { before: json(change.before), after: json(change.after), undoArgs: json(change.undoArgs) } })
    }
  }
}

async function cleanRuns(ids: string[], person: PersonInText): Promise<void> {
  for (const id of ids) {
    const run = await prisma.agentRun.findUnique({ where: { id }, select: { input: true, steps: true, errorMessage: true } })
    if (run) await prisma.agentRun.update({ where: { id }, data: { input: json(run.input), ...(run.steps ? { steps: json(run.steps) } : {}), ...(run.errorMessage ? { errorMessage: withoutPerson(run.errorMessage, person) } : {}) } })
  }
}
