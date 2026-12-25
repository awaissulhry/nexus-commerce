/**
 * Content 2026-12-24 — "Send to Amazon" as a job. The press writes one row and answers at once; the worker does the work, also
 * when the page is closed. What goes out is exactly the document of the press: a change after it stops the send. In order:
 * Amazon's document as it is now (somebody may have changed it in Seller Central), what buyers see on these ASINs, the photos,
 * Amazon's own check, the document, its ASINs, and "please check it". Every step is kept, so a restart goes on where it was
 * and never makes a second document. SENT means Amazon took it for its check. "Live" comes only from a later read.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { getAmazonPublishMode } from '../amazon-publish-gate.service.js'
import { factHash } from '../agents/tool-types.js'
import { AplusError, aplusErrorSentence, getContentDocument, listAllAsinRelations, placeAplusMessages, resolveAplusMarket, searchContentPublishRecords, type AplusMessage, type AplusPlacedMessage, type AplusTarget } from './aplus-client.js'
import { AplusImageError, inspectAplusImages } from './aplus-images.js'
import { openChecks } from './aplus-checks.js'
import { checkDraft } from './aplus-checks.js'
import { aplusSendMode, aplusSendRefusal, APLUS_SEND_OFF } from './aplus-switch.js'
import { asinsOf, draftIsAtAmazon, draftOf, findDoc, keepFromAmazon, refuse, saveVersion, type DocRow } from './aplus-store.service.js'
import { checksOf } from './aplus-facts.js'
import { submitAplus, writeAplusAsins, writeAplusDocument } from './aplus-write.js'

const STALE_MS = 30 * 60_000
const LEASE_MS = 3 * 60_000
/** Every ASIN's publish record is asked right before the send, one after another. A document on more than this is refused. */
const LOOK_ASINS = 200
export type SendStatus = 'WAITING' | 'WORKING' | 'SENT' | 'FAILED' | 'UNKNOWN' | 'STOPPED'
export type SendRow = Prisma.AplusSendGetPayload<object>
export interface SendView { id: string; docId: string; status: SendStatus; message: string | null; messages: AplusPlacedMessage[]; startedAt: string; finishedAt: string | null }
export const sendView = (row: SendRow): SendView => ({ id: row.id, docId: row.docId, status: row.status as SendStatus, message: row.message, messages: Array.isArray(row.messages) ? (row.messages as unknown as AplusPlacedMessage[]) : [], startedAt: row.createdAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null })

/** Why the page cannot send this document now, in one sentence; null = it can. */
export function cannotSendAplus(asins: readonly string[]): string | null {
  const refusal = aplusSendRefusal('page', asins)
  if (refusal) return refusal
  return getAmazonPublishMode() === 'live' ? null : APLUS_SEND_OFF
}
export const sendDoor = () => ({ mode: aplusSendMode(), why: aplusSendMode() === 'test' ? null : cannotSendAplus([]) })

/**
 * After a send without a clear answer the document may be at Amazon already: a second send would make a second one. So it
 * waits until Amazon was read again in that market after the lost send. Null = the last send was clear, or Amazon was read.
 */
export async function lostSendRefusal(row: Pick<DocRow, 'id' | 'marketplace'>, last?: SendRow | null): Promise<string | null> {
  const lost = last === undefined ? await prisma.aplusSend.findFirst({ where: { docId: row.id }, orderBy: { createdAt: 'desc' } }) : last
  if (lost?.status !== 'UNKNOWN') return null
  const accountId = (lost.reference as Reference | null)?.accountId, since = lost.finishedAt ?? lost.updatedAt
  const read = await prisma.aplusRead.findFirst({ where: { market: row.marketplace, readAt: { gt: since }, ...(accountId ? { accountId } : {}) }, select: { id: true } })
  return read ? null : 'Amazon gave no clear answer to the last send, so it may have this document already. Press “Read again” first and look, then send.'
}

/** What was pressed, as one hash: the name, the modules, the language and the ASINs. */
export const pressHash = (row: DocRow) => factHash({ name: row.name, locale: row.locale, modules: draftOf(row), asins: asinsOf(row) })

export interface SendPress { requestKey: string; revision: number; /** The documents the person saw as "Now" (their Amazon keys). */ replaces: string[] }
interface Plan { revision: number; hash: string; replaces: string[]; amazonUpdatedAt: string | null }
interface Reference { key?: string; saved?: boolean; asins?: boolean; submitted?: boolean; writing?: string; pictures?: Record<string, string>; accountId?: string }

export async function startAplusSend(docId: string, press: SendPress, actorId: string | null): Promise<SendView> {
  const again = await prisma.aplusSend.findFirst({ where: { requestKey: press.requestKey } })
  if (again) return again.docId === docId ? sendView(again) : refuse('This press belongs to another document. Reload the page.')
  const row = await findDoc(docId), asins = asinsOf(row)
  if (row.revision !== press.revision) refuse('Somebody changed this document in another window. Reload it, look, then send.')
  const stop = cannotSendAplus(asins)
  if (stop) refuse(stop)
  const lost = await lostSendRefusal(row)
  if (lost) refuse(lost)
  if (asins.length > LOOK_ASINS) refuse(`This document stands on ${asins.length} ASINs. Nexus looks at each one before a send, at most ${LOOK_ASINS}. Split it into two documents.`, 422)
  if (row.status === 'SUBMITTED' && row.amazonReadAt) refuse('Amazon still checks the last version of this document. Wait for its answer, then send the new one.')
  if (!row.changedAt && row.status === 'APPROVED' && row.amazonReadAt) refuse('Amazon has this version already. There is nothing new to send.')
  const open = openChecks(await checksOf(row))
  if (open) refuse(`Repair ${open === 1 ? '1 point' : `${open} points`} first.`, 422)
  const plan: Plan = { revision: row.revision, hash: pressHash(row), replaces: [...new Set(press.replaces)].sort(), amazonUpdatedAt: row.amazonUpdatedAt?.toISOString() ?? null }
  await saveVersion(docId, 'pre_submit', actorId)
  try {
    return sendView(await prisma.aplusSend.create({ data: { docId, requestKey: press.requestKey, plan: plan as unknown as Prisma.InputJsonValue, openKey: docId, actorId, ...(row.amazonDocumentId && row.amazonReadAt && !row.amazonGoneAt ? { reference: { key: row.amazonDocumentId } } : {}) } }))
  } catch (error) {
    if ((error as { code?: string }).code !== 'P2002') throw error
    const other = await prisma.aplusSend.findFirst({ where: { OR: [{ requestKey: press.requestKey }, { openKey: docId }], docId }, orderBy: { createdAt: 'desc' } })
    return other ? sendView(other) : refuse('This document is being sent already.')
  }
}

export async function lastSends(docIds: readonly string[]): Promise<Map<string, SendRow>> {
  const rows = docIds.length ? await prisma.aplusSend.findMany({ where: { docId: { in: [...docIds] } }, orderBy: { createdAt: 'asc' } }) : []
  return new Map(rows.map(row => [row.docId, row]))
}
/** The library photo behind each picture Nexus uploaded: Amazon answers only its own number. */
export async function uploadedPictures(docIds: readonly string[]): Promise<Record<string, string>> {
  const rows = docIds.length ? await prisma.aplusSend.findMany({ where: { docId: { in: [...docIds] } }, select: { reference: true }, orderBy: { createdAt: 'asc' } }) : []
  return Object.assign({}, ...rows.map(row => (row.reference as Reference | null)?.pictures ?? {}))
}

/** "Stop": only what waits. What is on its way ends by itself. */
export async function stopAplusSend(docId: string, id: string): Promise<SendView> {
  await prisma.aplusSend.updateMany({ where: { id, docId, status: 'WAITING' }, data: { status: 'STOPPED', message: 'Stopped before it was sent.', openKey: null, finishedAt: new Date() } })
  const row = await prisma.aplusSend.findFirst({ where: { id, docId } })
  return row ? sendView(row) : refuse('This send is not here any more. Reload the page.', 404)
}

// ── The worker ──────────────────────────────────────────────────────────────────────────────────────

interface Outcome { status: SendStatus; message: string | null; messages?: AplusPlacedMessage[] }
const failed = (message: string, messages?: readonly AplusMessage[]): Outcome => ({ status: 'FAILED', message, ...(messages ? { messages: placeAplusMessages(messages) } : {}) })
const wordsOf = (error: unknown): Outcome => error instanceof AplusError && error.amazon.length ? { ...failed(error.message), messages: placeAplusMessages(error.amazon) }
  : failed(error instanceof AplusImageError ? error.message : aplusErrorSentence(error))
const sameSet = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join()

async function sendOne(send: SendRow): Promise<Outcome> {
  const plan = send.plan as unknown as Plan, reference: Reference = { ...((send.reference as Reference | null) ?? {}) }
  const keep = async (extra: Reference) => { Object.assign(reference, extra); await prisma.aplusSend.update({ where: { id: send.id }, data: { reference: reference as unknown as Prisma.InputJsonValue } }) }
  const row = await prisma.aPlusContent.findFirst({ where: { id: send.docId, isPattern: false, removedAt: null } }).then(found => found && findDoc(found.id))
  if (!row) return failed('This document was deleted, so nothing was sent.')
  // Once Amazon has it, the press is what Amazon has: a restart only finishes the last steps.
  if (!reference.saved && (row.revision !== plan.revision || pressHash(row) !== plan.hash)) return failed('The document changed after you pressed “Send”, so nothing was sent. Look at it again, then send.')
  const asins = asinsOf(row), stop = cannotSendAplus(asins)
  if (stop) return failed(stop)
  const market = await resolveAplusMarket({ market: row.marketplace, language: row.locale.split('-')[0], ...(row.accountId ? { accountId: row.accountId } : {}) })
  if ('error' in market) return failed(market.error)
  const target: AplusTarget = { accountId: market.accountId, marketplaceId: market.marketplaceId }
  const draft = checkDraft({ name: row.name, kind: row.kind, locale: row.locale, modules: draftOf(row) })
  if (!draft.ok) return failed((draft as { problems: string[] }).problems.slice(0, 3).join(' '))
  const checked = draft.doc

  if (reference.writing === 'document' && !reference.saved && !reference.key) return { status: 'UNKNOWN', message: 'Nexus stopped before Amazon answered. Press “Read again” to see whether Amazon has the document, before you send it once more.' }
  if (reference.writing === 'submit' && !reference.submitted) return { status: 'UNKNOWN', message: 'Nexus stopped before Amazon answered. Press “Read again” to see whether Amazon checks it.' }

  // Amazon's version must be the one the person looked at.
  if (reference.key && !reference.saved) {
    const { record } = await getContentDocument(target, reference.key, 'METADATA'), now = record.contentMetadata
    if (now?.status === 'SUBMITTED') return failed('Amazon still checks the last version of this document, so nothing was sent.')
    if (now?.updateTime && plan.amazonUpdatedAt && new Date(now.updateTime).toISOString() !== plan.amazonUpdatedAt) return failed('This document was changed at Amazon after Nexus read it, so nothing was sent. Press “Read again”, look, then send.')
  }
  // So must what buyers see on these ASINs.
  if (!reference.saved) {
    const seen = new Set(plan.replaces)
    for (const asin of asins) {
      const { records } = await searchContentPublishRecords(target, asin)
      const other = records.find(r => (r.contentType === 'BrandStory') === (row.kind === 'BRAND_STORY') && r.contentReferenceKey !== reference.key && !seen.has(r.contentReferenceKey))
      if (other) return failed(`Buyers see another document on ${asin} that you did not see before you pressed “Send”, so nothing was sent. Press “Read again”, look, then send.`)
    }
    const inspected = await inspectAplusImages(checked.images)
    if (inspected.problems.length) return failed(`${inspected.problems.slice(0, 3).join(' ')} Nothing was sent.`)
    await keep({ accountId: market.accountId, writing: 'document' })
    await prisma.aplusSend.update({ where: { id: send.id }, data: { sentAt: new Date() } })
    const answer = await writeAplusDocument('page', target, { key: reference.key ?? null, checked, images: inspected.images, asins })
    if (answer.ok) {
      const pictures = Object.fromEntries(inspected.images.flatMap(image => image.source.kind === 'asset' && answer.uploaded[image.contentHash] ? [[answer.uploaded[image.contentHash], image.source.assetId]] : []))
      // The key first: from here on a restart changes this document and never makes a second one.
      await keep({ key: answer.key, saved: true, writing: undefined, pictures })
      await draftIsAtAmazon(row.id, plan.revision, answer.key, market.accountId)
    } else if ('refused' in answer) {
      await keep({ writing: undefined })
      return failed('Amazon refused it. Nothing was changed at Amazon.', answer.refused)
    } else {
      const { error } = answer as { error: unknown }
      if (error instanceof AplusError && error.code === 'no_answer') return { status: 'UNKNOWN', message: 'Amazon did not answer. Press “Read again” to see whether Amazon has it, before you send it once more.' }
      await keep({ writing: undefined })
      return wordsOf(error)
    }
  }
  const key = reference.key!
  if (!reference.asins) {
    const now = await listAllAsinRelations(target, key)
    if (!now.complete || !sameSet(now.asins.map(a => a.asin), asins)) await writeAplusAsins('page', target, key, asins, [...new Set([...asins, ...now.asins.map(a => a.asin)])])
    await keep({ asins: true })
  }
  if (!reference.submitted) {
    await keep({ writing: 'submit' })
    try { await submitAplus('page', target, key, asins) } catch (error) {
      if (error instanceof AplusError && error.code === 'no_answer') return { status: 'UNKNOWN', message: 'Amazon has the document, but did not answer to “please check it”. Press “Read again” to see its state.' }
      await keep({ writing: undefined })
      return { ...wordsOf(error), message: `Amazon has the document as a draft, but did not take it for its check. ${wordsOf(error).message}` }
    }
    await keep({ submitted: true, writing: undefined })
  }
  return { status: 'SENT', message: null }
}

/** Amazon's own state after a send, read back: the list never guesses it. */
async function readBack(send: SendRow) {
  const reference = (await prisma.aplusSend.findFirst({ where: { id: send.id }, select: { reference: true } }))?.reference as Reference | null
  const row = reference?.key ? await prisma.aPlusContent.findFirst({ where: { id: send.docId }, select: { marketplace: true, locale: true } }) : null
  if (!row || !reference?.key || !reference.accountId) return
  const market = await resolveAplusMarket({ market: row.marketplace, accountId: reference.accountId })
  if ('error' in market) return
  const target = { accountId: market.accountId, marketplaceId: market.marketplaceId }
  const { record } = await getContentDocument(target, reference.key), { asins } = await listAllAsinRelations(target, reference.key, { metadata: true })
  await keepFromAmazon({ accountId: market.accountId, market: market.market, key: reference.key, metadata: record.contentMetadata, document: record.contentDocument, asins, messages: [], locale: row.locale })
}

async function work(send: SendRow, token: string) {
  const beat = setInterval(() => { void prisma.aplusSend.updateMany({ where: { id: send.id, leaseToken: token }, data: { leaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => undefined) }, LEASE_MS / 4)
  try {
    const outcome = !send.sentAt && Date.now() - send.createdAt.getTime() > STALE_MS ? failed('Nexus could not send this in time, so it was not sent. Look at it again, then send.')
      : await sendOne(send).catch((error: unknown): Outcome => { logger.error('aplus send failed', { sendId: send.id, error: error instanceof Error ? error.message : String(error) }); return wordsOf(error) })
    await prisma.aplusSend.update({ where: { id: send.id }, data: { status: outcome.status, message: outcome.message, ...(outcome.messages ? { messages: outcome.messages as unknown as Prisma.InputJsonValue } : {}), openKey: null, leaseToken: null, leaseUntil: null, finishedAt: new Date() } })
    await prisma.auditLog.create({ data: { entityType: 'APlusContent', entityId: send.docId, action: `APLUS_SEND_${outcome.status}`, userId: send.actorId, metadata: { sendId: send.id } } }).catch(() => undefined)
    if (outcome.status !== 'FAILED' || (await prisma.aplusSend.findFirst({ where: { id: send.id }, select: { reference: true } }))?.reference) await readBack(send).catch(error => logger.warn('aplus: the state after a send could not be read', { sendId: send.id, error: aplusErrorSentence(error) }))
  } finally { clearInterval(beat) }
}

/** One tick: takes the sends that wait (or whose worker died) and finishes them. It starts nothing by itself. */
export async function processAplusSends(limit = 2): Promise<number> {
  const free = () => ({ OR: [{ status: 'WAITING' }, { status: 'WORKING', leaseUntil: { lt: new Date() } }] })
  let worked = 0
  for (const send of await prisma.aplusSend.findMany({ where: free(), orderBy: { createdAt: 'asc' }, take: limit })) {
    const token = randomUUID()
    const taken = await prisma.aplusSend.updateMany({ where: { id: send.id, ...free() }, data: { status: 'WORKING', leaseToken: token, leaseUntil: new Date(Date.now() + LEASE_MS), attempts: { increment: 1 } } })
    if (!taken.count) continue
    worked++
    await work(send, token)
  }
  return worked
}
