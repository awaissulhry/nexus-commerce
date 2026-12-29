/**
 * Messages — the files we send with an answer. A file hangs on the draft in the write box, so it is still there after a
 * reload, and it leaves with that message or goes away with it.
 *
 *   attachFile   one file for the box of a chat. What the file IS decides (its bytes), never its name or what the browser
 *                says: pictures, PDF, DOC, TXT; at most 10 MB each, 25 MB together, and as many as the channel takes. A
 *                picture is written anew: a real picture comes out, without the place and the camera a phone writes into it.
 *   detachFile   takes one off a draft.   openFile   shows a file of either side.
 */
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { MessageFileView } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { threadChanged } from '../message-events.service.js'
import { fileStoreProblem, getFile, putFile, removeFiles } from './file-store.js'
import { loadPanelOrder } from './order-panel.js'
import { refuse } from './refusal.js'
import { openMetaFile } from './sources/meta-file.js'
import { fileHeaders, openBuyerFile } from './sources/open-file.js'
import { COPIED, composerFor, readThreadRow } from './thread-read.js'
import { recount } from './thread-store.js'

export const FILE_MAX_BYTES = 10 * 1024 * 1024
/** All files of one message: a mail with more is refused by the mail service. */
export const FILES_MAX_BYTES = 25 * 1024 * 1024
const MAX_PIXELS = 60_000_000

export interface FileKind { mime: string; ext: string; picture: boolean }
const PICTURES: [RegExp, string, string][] = [[/^\xff\xd8\xff/, 'image/jpeg', 'jpg'], [/^\x89PNG\r\n\x1a\n/, 'image/png', 'png'], [/^GIF8[79]a/, 'image/gif', 'gif'], [/^RIFF[\s\S]{4}WEBP/, 'image/webp', 'webp']]

/** What these bytes are; null = nothing we send. A Word file with a program inside is refused. */
export function fileKind(bytes: Buffer, name: string): FileKind | null {
  const start = bytes.subarray(0, 16).toString('latin1')
  const ends = (ext: string) => name.toLowerCase().endsWith(ext)
  const picture = PICTURES.find(([sign]) => sign.test(start))
  if (picture) return { mime: picture[1], ext: picture[2], picture: true }
  if (start.startsWith('%PDF-')) return { mime: 'application/pdf', ext: 'pdf', picture: false }
  if (start.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1') && ends('.doc') && !bytes.includes('_\0V\0B\0A\0')) return { mime: 'application/msword', ext: 'doc', picture: false }
  if (start.startsWith('PK\x03\x04') && ends('.docx') && bytes.includes('word/document.xml') && !bytes.includes('vbaProject')) return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx', picture: false }
  if (ends('.txt') && bytes.length) {
    const text = bytes.toString('utf8')
    // eslint-disable-next-line no-control-regex
    if (!text.includes('\ufffd') && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return { mime: 'text/plain', ext: 'txt', picture: false }
  }
  return null
}

/** The name the buyer sees: plain letters, and the ending of what the file really is. */
export function fileName(name: string, kind: FileKind): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}. _-]/gu, '_').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 80)
  return `${base || 'file'}.${kind.ext}`
}

export async function cleanPicture(bytes: Buffer, kind: FileKind): Promise<Buffer> {
  try {
    const moving = kind.ext === 'gif' || kind.ext === 'webp'
    const picture = sharp(bytes, { animated: moving, limitInputPixels: MAX_PIXELS, failOn: 'error' })
    // Turned as the phone held it, then written without its notes (place, camera, time).
    const turned = moving ? picture : picture.rotate()
    return await (kind.ext === 'jpg' ? turned.jpeg({ quality: 90 }) : kind.ext === 'png' ? turned.png() : kind.ext === 'gif' ? turned.gif() : turned.webp({ quality: 90 })).toBuffer()
  } catch { return refuse('FILE_KIND', 'This picture is broken or too big to open.') }
}

const FILE_SELECT = { id: true, name: true, mime: true, bytes: true } as const
const view = (row: { id: string; name: string; mime: string | null; bytes: number | null }): MessageFileView => ({ ...row, from: 'US', href: `/api/messages/files/${row.id}` })
/** The bytes of a file whose row is gone already. The store may be down: then they stay behind, and the log says how many. */
export async function forgetFiles(keys: readonly string[]): Promise<void> {
  try { await removeFiles(keys) } catch (error) { logger.error('messages: files of a draft stayed in the store', { files: keys.length, kind: error instanceof Error ? error.name : 'unknown' }) }
}

/** Puts one file on the draft of a chat; the draft is made when there is none. The same file twice is one file. */
export async function attachFile(threadId: string, file: { bytes: Buffer; name: string }, options: { draftId?: string | null; actor: string }): Promise<{ draftId: string; file: MessageFileView }> {
  const problem = fileStoreProblem()
  if (problem) refuse('STORAGE_OFF', problem)
  if (file.bytes.length > FILE_MAX_BYTES) refuse('TOO_BIG')
  const kind = fileKind(file.bytes, file.name) ?? refuse('FILE_KIND')
  const thread = await readThreadRow(threadId)
  if (!thread || thread.deletedAt) refuse('NOT_FOUND')
  const composer = await composerFor(thread!, await loadPanelOrder(thread!.orderId), new Date())
  if (composer.files.held) refuse('HELD', composer.files.held)
  if (composer.heldCode && composer.heldCode !== 'SENDING_OFF') refuse('HELD', composer.held ?? undefined, { heldCode: composer.heldCode })
  const sha256 = createHash('sha256').update(file.bytes).digest('hex')
  const bytes = kind.picture ? await cleanPicture(file.bytes, kind) : file.bytes
  const storageKey = `messages/${workspaceIdForQuery()}/${randomUUID()}.${kind.ext}`
  await putFile(storageKey, bytes, kind.mime)
  let isNew = false
  try {
    const answer = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
      const draft = await tx.buyerMessage.findFirst({ where: { threadId, status: 'DRAFT', ...(options.draftId ? { id: options.draftId } : { OR: [{ errorCode: null }, { errorCode: { not: COPIED } }] }) }, orderBy: { updatedAt: 'desc' }, select: { id: true, files: { where: { origin: 'US', deletedAt: null }, select: { ...FILE_SELECT, sha256: true } } } })
      if (options.draftId && !draft) refuse('VERSION', 'This draft was sent or deleted in the meantime.')
      const same = draft?.files.find((f) => f.sha256 === sha256)
      if (draft && same) return { draftId: draft.id, file: view({ id: same.id, name: same.name, mime: same.mime, bytes: same.bytes }) }
      const files = draft?.files ?? []
      if (files.length >= composer.files.max) refuse('CHECK', `${composer.files.words}: take one off first.`)
      if (files.reduce((sum, f) => sum + (f.bytes ?? 0), bytes.length) > FILES_MAX_BYTES) refuse('TOO_BIG', 'All files of one message together may have at most 25 MB.')
      const messageId = draft?.id ?? (await tx.buyerMessage.create({ data: { threadId, orderId: thread!.orderId, direction: 'OUT', channel: thread!.channel, route: composer.route, connectionId: thread!.connectionId, subject: thread!.subject, language: composer.language, body: '', status: 'DRAFT', via: 'app', savedByUserId: options.actor }, select: { id: true } })).id
      const row = await tx.buyerMessageFile.create({ data: { messageId, name: fileName(file.name, kind), mime: kind.mime, bytes: bytes.length, origin: 'US', storageKey, sha256 }, select: FILE_SELECT })
      if (!draft) await recount(tx, threadId)
      isNew = true
      return { draftId: messageId, file: view(row) }
    })
    if (!isNew) await forgetFiles([storageKey])
    else threadChanged(threadId)
    return answer
  } catch (error) {
    await forgetFiles([storageKey])
    throw error
  }
}

/** Takes a file off a draft. An empty draft without a file goes away too. */
export async function detachFile(fileId: string): Promise<{ draftId: string | null }> {
  const gone = await prisma.$transaction(async (tx) => {
    const file = await tx.buyerMessageFile.findFirst({ where: { id: fileId, origin: 'US' }, select: { storageKey: true, message: { select: { id: true, threadId: true } } } })
    if (!file?.message.threadId) return refuse('NOT_FOUND', 'This file is not there any more.')
    const { id: messageId, threadId } = file.message
    await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
    const draft = await tx.buyerMessage.findFirst({ where: { id: messageId, status: 'DRAFT' }, select: { body: true, bodyEn: true, runId: true, _count: { select: { files: true } } } })
    if (!draft) refuse('TOO_LATE', 'This file left with its message.')
    await tx.buyerMessageFile.delete({ where: { id: fileId } })
    const empty = draft!._count.files === 1 && !draft!.body.trim() && !draft!.bodyEn && !draft!.runId
    if (empty) { await tx.buyerMessage.delete({ where: { id: messageId } }); await recount(tx, threadId) }
    return { threadId, draftId: empty ? null : messageId, keys: file.storageKey ? [file.storageKey] : [] }
  })
  await forgetFiles(gone.keys)
  threadChanged(gone.threadId)
  return { draftId: gone.draftId }
}

/** A file of a chat, whoever sent it, with the headers it must be answered with. */
export async function openFile(id: string): Promise<{ body: Buffer; headers: Record<string, string> }> {
  // Instagram and Messenger, whoever sent it: the file stands with Meta.
  const atMeta = await openMetaFile(id)
  if (atMeta) return atMeta
  // Ours, or a photo a buyer gave us on our own page (services/outside/buyer-answer.service.ts): both lie in our store.
  const ours = await prisma.buyerMessageFile.findFirst({ where: { id, deletedAt: null, OR: [{ origin: 'US' }, { storageKey: { not: null } }] }, select: { name: true, storageKey: true } })
  if (!ours) return openBuyerFile(id)
  const problem = fileStoreProblem()
  if (problem) refuse('STORAGE_OFF', problem)
  const body = (ours.storageKey ? await getFile(ours.storageKey) : null) ?? refuse('NOT_FOUND', 'This file is not there any more.')
  return { body, headers: fileHeaders(body, ours.name) }
}
