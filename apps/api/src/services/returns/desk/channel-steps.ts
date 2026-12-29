/**
 * Returns — what the channel has to hear: yes, no, "it is here". One row for each (`ReturnChannelStep`), so the window can always
 * say what the channel knows.
 *
 *   A press writes WAITS and leaves 10 seconds for Undo. Then ONE process takes it (WAITS → SENDING in one statement) and does it:
 *   the label first, then the channel, then the note to the buyer. The process that took the press starts it by a timer; the minute
 *   job (jobs/returns-desk.job.ts) does what a process that stopped left behind. A SENDING that never ended is NOT_SURE: nobody
 *   knows, a person looks. It is never sent twice.
 *
 * Switches, both off: NEXUS_ENABLE_EBAY_RETURN_ACTIONS, NEXUS_ENABLE_SHOPIFY_RETURN_ACTIONS (= "true"). While one is off, or the
 * channel lets no tool do it, the step is BY_HAND: a person does it on the channel's page and says "I have done it".
 */
import type { Prisma } from '@prisma/client'
import { canOf } from '@nexus/shared/returns'
import { captureWorkspace, workspaceContext } from '@nexus/database/workspace-context'
import prisma from '../../../db.js'
import type { LabelYes } from '../label-lock.js'
import { logger } from '../../../utils/logger.js'
import { tryResolveConnection } from '../../connection-resolver.service.js'
import { ebayApprove, ebayDecline, ebayReceived, type ChannelAnswer } from '../../ebay-returns/actions.js'
import { shopifyApprove, shopifyDecline } from '../../shopify-returns/actions.js'

export const RETURN_SWITCH: Record<string, string> = { EBAY: 'NEXUS_ENABLE_EBAY_RETURN_ACTIONS', SHOPIFY: 'NEXUS_ENABLE_SHOPIFY_RETURN_ACTIONS' }
export const returnActionsOn = (channel: string): boolean => !!RETURN_SWITCH[channel] && process.env[RETURN_SWITCH[channel]] === 'true'
export type StepKind = 'YES' | 'NO' | 'HERE' | 'KEEP'
export const UNDO_MS = 10_000
const STUCK_MS = 5 * 60_000

/** true = Nexus tells the channel itself. Else why not, and what a person does. `null` = there is nobody to tell. */
export function canTell(ret: { channel: string; channelReturnId: string | null; orderKnown: boolean }, kind: StepKind): true | string | null {
  const can = canOf(ret.channel)
  if (kind === 'HERE' && ret.channel !== 'EBAY') return null
  if (can.yes !== true) return can.yes
  // Made by hand in Nexus: the channel does not know this return.
  if (!ret.channelReturnId) return null
  return returnActionsOn(ret.channel) ? true : `Nexus may not talk to ${can.page} about returns yet. Do it there.`
}

export interface StepPayload { reason?: string | null; late?: boolean; label?: boolean; labelPaidBy?: 'US' | 'BUYER'; /** What allows the label: the price a person saw, or the rule (label-lock.ts). A step from before has none, and buys none. */ labelYes?: LabelYes; /** `withLabel` holds {label} where the address of the label goes; `text` is sent when no label was made. */
  note?: { text: string; withLabel?: string; language: string } | null }
export interface StepRow { id: string; kind: string; state: string; undoUntil: string | null }

/** Writes the step in the transaction of the decision. `waits`: Undo runs, then it goes. */
export async function addStep(tx: Prisma.TransactionClient, input: { returnId: string; channel: string; kind: StepKind; tell: true | string | null; payload: StepPayload; actor: string | null; now: Date }): Promise<StepRow | null> {
  const { tell, payload } = input
  const work = !!payload.label || !!payload.note
  if (tell === null && !work) return null
  const byHand = typeof tell === 'string'
  const waits = tell === true || work
  const row = await tx.returnChannelStep.create({
    data: { returnId: input.returnId, channel: input.channel, kind: input.kind, state: waits ? 'WAITS' : 'BY_HAND', sendAfter: waits ? new Date(input.now.getTime() + UNDO_MS) : null, payload: { ...payload, tell: tell === true } as unknown as Prisma.InputJsonValue, channelWords: byHand ? tell : null, askedBy: input.actor },
    select: { id: true, kind: true, state: true, sendAfter: true },
  })
  return { id: row.id, kind: row.kind, state: row.state, undoUntil: row.sendAfter?.toISOString() ?? null }
}

/** The timer of this process. The row says when; the minute job is behind it. */
export function startStep(step: StepRow | null): void {
  if (!step || step.state !== 'WAITS' || !step.undoUntil) return
  const run = workspaceContext() ? captureWorkspace() : <T,>(work: () => T) => work()
  const wait = Math.max(0, new Date(step.undoUntil).getTime() - Date.now()) + 250
  setTimeout(() => { void run(() => deliverStep(step.id)).catch((error: unknown) => logger.error('returns: a step for a channel failed', { stepId: step.id, error: error instanceof Error ? error.message : String(error) })) }, wait).unref()
}

/** Takes a step back that nobody heard. false = it is on its way, its label or note is with the buyer, or a person said it there (`doneAt`). */
export async function takeBack(tx: Prisma.TransactionClient, stepId: string): Promise<boolean> {
  return (await tx.returnChannelStep.updateMany({ where: { id: stepId, state: { in: ['WAITS', 'BY_HAND'] }, doneAt: null }, data: { state: 'TAKEN_BACK' } })).count === 1
}

async function tellChannel(step: { channel: string; kind: string; returnId: string; payload: StepPayload }): Promise<ChannelAnswer> {
  const ret = await prisma.return.findUnique({ where: { id: step.returnId }, select: { channelReturnId: true, orderId: true } })
  if (!ret?.channelReturnId) return { state: 'REFUSED', words: 'The channel does not know this return.' }
  if (!returnActionsOn(step.channel)) return { state: 'REFUSED', words: 'The switch was turned off in the meantime. Do it on the page of the channel.' }
  const connection = ret.orderId ? await tryResolveConnection({ orderId: ret.orderId }) : await tryResolveConnection({ channel: step.channel as 'EBAY', primary: true })
  if (!connection) return { state: 'REFUSED', words: 'No connected account for this order.' }
  const { payload } = step
  if (step.channel === 'EBAY') return step.kind === 'YES' ? ebayApprove(connection.id, ret.channelReturnId, ret.orderId) : step.kind === 'NO' ? ebayDecline(connection.id, ret.channelReturnId, payload.reason ?? '', ret.orderId) : ebayReceived(connection.id, ret.channelReturnId, ret.orderId)
  if (step.channel === 'SHOPIFY') return step.kind === 'YES' ? shopifyApprove(connection.id, ret.channelReturnId) : shopifyDecline(connection.id, ret.channelReturnId, payload.reason ?? '', !!payload.late)
  return { state: 'REFUSED', words: 'Nexus cannot do this there.' }
}

/** Does one step, once. Whoever changes WAITS into SENDING owns it. */
export async function deliverStep(stepId: string, now = new Date()): Promise<'done' | 'not-mine'> {
  const mine = await prisma.returnChannelStep.updateMany({ where: { id: stepId, state: 'WAITS', sendAfter: { lte: now } }, data: { state: 'SENDING' } })
  if (!mine.count) return 'not-mine'
  const step = await prisma.returnChannelStep.findUniqueOrThrow({ where: { id: stepId }, include: { return: { select: { rmaNumber: true } } } })
  const payload = (step.payload ?? {}) as StepPayload & { tell?: boolean }
  const words: string[] = []
  let labelUrl: string | null = null
  if (payload.label) {
    const made = await makeLabel(step.returnId, step.askedBy, payload.labelPaidBy ?? null, payload.labelYes)
    if (made.url) labelUrl = made.url; else words.push(made.words)
  }
  let answer: ChannelAnswer = { state: 'DONE', words: null }
  if (payload.tell) {
    try { answer = await tellChannel({ channel: step.channel, kind: step.kind, returnId: step.returnId, payload }) } catch (error) {
      // Nobody can say what left: it is never sent again by itself.
      answer = { state: 'NOT_SURE', words: 'No clear answer came.' }
      logger.warn('returns: a channel gave no clear answer', { stepId, channel: step.channel, kind: step.kind, error: error instanceof Error ? error.name : 'unknown' })
    }
  }
  if (payload.note && answer.state === 'DONE') {
    const { deskById } = await import('./facts.js')
    const { sendNote } = await import('./note.js')
    const read = await deskById(step.returnId)
    const text = labelUrl && payload.note.withLabel ? payload.note.withLabel.replace('{label}', labelUrl) : payload.note.text
    if (read) { const sent = await sendNote(read.desk, text, payload.note.language as never, `return-step:${stepId}`, step.askedBy, step.createdAt); words.push(sent.words) }
  }
  if (answer.words) words.unshift(answer.words)
  await prisma.returnChannelStep.update({ where: { id: stepId }, data: { state: !payload.tell ? (step.channelWords && !(await saidDone(stepId)) ? 'BY_HAND' : 'DONE') : answer.state, channelWords: [step.channelWords, ...words].filter(Boolean).join(' ').slice(0, 500) || null, ...(answer.state === 'DONE' ? { doneAt: new Date() } : {}) } })
  await prisma.auditLog.create({ data: { userId: step.askedBy, entityType: 'Return', entityId: step.returnId, action: `channel-${step.kind.toLowerCase()}`, after: { stepId, channel: step.channel, told: !!payload.tell, state: answer.state, words: words.join(' ').slice(0, 300) || null, label: !!labelUrl } } })
  return 'done'
}

const saidDone = async (stepId: string) => !!(await prisma.returnChannelStep.findUnique({ where: { id: stepId }, select: { doneBy: true } }))?.doneBy

/** Our label for the way back. A label of the carrier's test client is stored as a test, and nobody gets it. */
export async function makeLabel(returnId: string, actor: string | null, paidBy: 'US' | 'BUYER' | null, yes?: LabelYes): Promise<{ url: string | null; test: boolean; words: string }> {
  const { generateReturnLabel } = await import('../return-label.service.js')
  const quiet = { warn: () => undefined, error: () => undefined }
  try {
    const answer = await generateReturnLabel(returnId, quiet, { userId: actor, ip: null }, yes)
    if (!answer.ok) return { url: null, test: false, words: `No label: ${(answer.body as { error?: string }).error ?? 'the carrier gave no reason'}` }
    if (paidBy) await prisma.return.update({ where: { id: returnId }, data: { labelPaidBy: paidBy } })
    const body = answer.body as { dryRun?: boolean; return?: { returnLabelUrl?: string | null } }
    return body.dryRun ? { url: null, test: true, words: 'A test label was made: no carrier takes it, and it was not sent.' } : { url: body.return?.returnLabelUrl ?? null, test: false, words: 'The label is made.' }
  } catch (error) { return { url: null, test: false, words: `No label: ${error instanceof Error ? error.message : String(error)}` } }
}

/** The minute job: steps whose process stopped, and sends that never ended. */
export async function stepsTick(now = new Date()): Promise<{ done: number; unsure: number }> {
  const due = await prisma.returnChannelStep.findMany({ where: { state: 'WAITS', sendAfter: { lte: new Date(now.getTime() - 5_000) } }, orderBy: { sendAfter: 'asc' }, take: 50, select: { id: true } })
  let done = 0
  for (const { id } of due) { try { if (await deliverStep(id, now) === 'done') done++ } catch (error) { logger.error('returns: a step for a channel failed', { stepId: id, error: error instanceof Error ? error.message : String(error) }) } }
  const unsure = await prisma.returnChannelStep.updateMany({ where: { state: 'SENDING', updatedAt: { lt: new Date(now.getTime() - STUCK_MS) } }, data: { state: 'NOT_SURE', channelWords: 'No clear answer came. Look on the page of the channel.' } })
  return { done, unsure: unsure.count }
}

const KIND_WORDS: Record<string, string> = { YES: 'Yes, send it back', NO: 'No, we do not take it', HERE: 'It is here', KEEP: 'The buyer may keep it' }
export function stepWords(step: { kind: string; state: string; channel: string; channelWords: string | null; doneBy: string | null }, name: string): { words: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  const what = KIND_WORDS[step.kind] ?? step.kind
  const more = step.channelWords ? ` ${step.channelWords}` : ''
  // A person must say it there; a label or a note that goes out meanwhile changes nothing about that.
  if (step.state === 'WAITS' && step.channelWords && !step.doneBy) return { words: `Say “${what}” on ${name}.${more}`, tone: 'warning' }
  switch (step.state) {
    case 'WAITS': case 'SENDING': return { words: `“${what}” goes out now.`, tone: 'neutral' }
    case 'DONE': return { words: step.doneBy ? `“${what}”: you said it on ${name}.` : `“${what}”.${more}`, tone: 'success' }
    case 'BY_HAND': return { words: `Say “${what}” on ${name}.${more}`, tone: 'warning' }
    case 'REFUSED': return { words: `${name} did not take “${what}”.${more}`, tone: 'danger' }
    case 'NOT_SURE': return { words: `Nobody knows if ${name} heard “${what}”.${more}`, tone: 'danger' }
    default: return { words: `“${what}” was taken back.`, tone: 'neutral' }
  }
}
/** "I have done it", on the page of the channel. */
export async function doneByHand(stepId: string, returnId: string, actor: string | null): Promise<boolean> {
  const said = { doneAt: new Date(), doneBy: actor ?? 'system' }
  let { count } = await prisma.returnChannelStep.updateMany({ where: { id: stepId, returnId, state: { in: ['BY_HAND', 'REFUSED', 'NOT_SURE'] } }, data: { ...said, state: 'DONE' } })
  // Its label or note is still on the way: the word is kept, and the step ends when they are out.
  if (!count) count = (await prisma.returnChannelStep.updateMany({ where: { id: stepId, returnId, state: { in: ['WAITS', 'SENDING'] }, channelWords: { not: null }, doneBy: null }, data: said })).count
  if (count) await prisma.auditLog.create({ data: { userId: actor, entityType: 'Return', entityId: returnId, action: 'channel-by-hand', after: { stepId } } })
  return count === 1
}
