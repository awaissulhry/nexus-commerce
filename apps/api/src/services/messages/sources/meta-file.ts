/**
 * Messages — a picture, video or file out of an Instagram or Messenger chat, fetched when a person opens it and never stored (the same rules
 * as open-file.ts). Meta gives an address that ends after some days. So the address of the read is tried first; when it does not work any
 * more, Nexus asks Meta for the message again and takes the new one. Meta does that only for the 20 newest messages of a chat.
 *
 * `sourceRef` = "meta:<Meta's number of the message>:<which file of it>:<the address at the read>". Only Meta's own file servers are asked.
 */
import prisma from '../../../db.js'
import { META_NAME, type MetaPlatform } from '../meta-window.js'
import { MessageRefusal, refuse } from '../refusal.js'
import { ensureMetaSources } from './meta-accounts.js'
import { readMetaConversation } from './meta-client.js'
import { bytesOf, fileHeaders } from './open-file.js'

const META_FILES = /^(?:[a-z0-9-]+\.)*(?:fbcdn\.net|fbsbx\.com|cdninstagram\.com)$/
export const metaFileRef = (messageId: string, index: number, url: string): string => `meta:${encodeURIComponent(messageId)}:${index}:${url}`
export function readMetaFileRef(ref: string | null | undefined): { messageId: string; index: number; url: string } | null {
  const hit = /^meta:([^:]+):(\d{1,2}):(https:\/\/.+)$/.exec(ref ?? '')
  return hit && { messageId: decodeURIComponent(hit[1]), index: Number(hit[2]), url: hit[3] }
}

async function fetched(address: string): Promise<Buffer | null> {
  let url: URL
  try { url = new URL(address) } catch { return null }
  if (url.protocol !== 'https:' || url.port || url.username || !META_FILES.test(url.hostname)) return null
  try { return await bytesOf(url) } catch (error) {
    if (error instanceof MessageRefusal && error.code === 'TOO_BIG') throw error
    return null
  }
}

/** The file with its headers; null = this is no file of Meta. */
export async function openMetaFile(id: string): Promise<{ body: Buffer; headers: Record<string, string> } | null> {
  const file = await prisma.buyerMessageFile.findFirst({ where: { id, deletedAt: null, sourceRef: { startsWith: 'meta:' } }, select: { name: true, sourceRef: true, message: { select: { thread: { select: { channel: true, connectionId: true, externalThreadId: true } } } } } })
  const ref = readMetaFileRef(file?.sourceRef)
  if (!file || !ref) return null
  const answer = (body: Buffer) => ({ body, headers: fileHeaders(body, file.name) })
  const before = await fetched(ref.url)
  if (before) return answer(before)
  const thread = file.message.thread
  const platform = thread?.channel as MetaPlatform
  const gone = `Meta does not give this file any more. Open the chat in ${META_NAME[platform] ?? 'Messenger'}.`
  const account = (await ensureMetaSources()).find((row) => row.account.platform === platform && row.account.connectionId === thread?.connectionId)?.account
  if (!account || !thread?.externalThreadId) return refuse('NOT_FOUND', gone)
  const again = await readMetaConversation(account, thread.externalThreadId).catch(() => null)
  if (!again) return refuse('NOT_FOUND', 'The file could not be read now. Try again in a moment.')
  const url = again.messages.find((message) => message.id === ref.messageId)?.files[ref.index]?.url
  const body = url ? await fetched(url) : null
  if (!url || !body) return refuse('NOT_FOUND', gone)
  await prisma.buyerMessageFile.update({ where: { id }, data: { sourceRef: metaFileRef(ref.messageId, ref.index, url) } })
  return answer(body)
}
