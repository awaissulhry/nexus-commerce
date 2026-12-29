/**
 * Messages — a file a buyer sent, fetched when a person opens it and never stored: from the mail service (a mail's file) or
 * from eBay's picture server. The bytes come from a stranger, so:
 *
 *   - only the two known places are asked; an address inside a message can never point Nexus somewhere else (no redirect);
 *   - only pictures and PDF are shown; every other kind is a download, and nothing may run in the browser;
 *   - at most 25 MB, never kept in a cache.
 */
import prisma from '../../../db.js'
import { refuse } from '../refusal.js'
import { readingKeys } from './mail/own-box.js'

const MAX_BYTES = 25 * 1024 * 1024
const TIMEOUT_MS = 20_000
const EBAY_FILES = /^(?:[a-z0-9-]+\.)*(?:ebayimg\.com|ebaystatic\.com|ebayusercontent\.com)$/
const SHOWN: Record<string, RegExp> = { 'image/jpeg': /^\xff\xd8\xff/, 'image/png': /^\x89PNG/, 'image/gif': /^GIF8/, 'image/webp': /^RIFF[\s\S]{4}WEBP/, 'application/pdf': /^%PDF-/ }
const GONE = 'This file is not there any more. Open the chat on the channel.'

export async function bytesOf(url: URL, headers: Record<string, string> = {}): Promise<Buffer> {
  let answer: Response
  try {
    answer = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch { return refuse('NOT_FOUND', 'The file could not be read now. Try again in a moment.') }
  if (!answer.ok || !answer.body) return refuse('NOT_FOUND', GONE)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of answer.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > MAX_BYTES) return refuse('TOO_BIG', 'This file is bigger than 25 MB. Open it on the channel.')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

/** The mail service gives a short-lived address for a file; only that answer decides it, never the mail. */
async function mailFile(emailId: string, fileId: string): Promise<Buffer> {
  const keys = await readingKeys()
  if (!keys.length) return refuse('STORAGE_OFF', 'The mail service has no key yet. An owner sets it up in Settings › Mail.')
  const ask = (key: string) => bytesOf(new URL(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(fileId)}`), { Authorization: `Bearer ${key}`, Accept: 'application/json' })
  // A mail that came in by the mailbox of the server is not known to the account of the business: then the server's key is asked.
  const answer = await ask(keys[0]).catch((error) => (keys[1] ? ask(keys[1]) : Promise.reject(error)))
  let url: URL
  try { url = new URL(String((JSON.parse(answer.toString('utf8')) as { download_url?: unknown }).download_url)) } catch { return refuse('NOT_FOUND', GONE) }
  if (url.protocol !== 'https:') return refuse('NOT_FOUND', GONE)
  return bytesOf(url)
}

/** The file with the headers it must be answered with. */
export async function openBuyerFile(id: string): Promise<{ body: Buffer; headers: Record<string, string> }> {
  const file = await prisma.buyerMessageFile.findFirst({ where: { id, origin: 'BUYER', deletedAt: null }, select: { name: true, sourceRef: true } })
  if (!file?.sourceRef) return refuse('NOT_FOUND', GONE)
  const mail = /^resend:([\w-]+):([\w-]+)$/.exec(file.sourceRef)
  let body: Buffer
  if (mail) body = await mailFile(mail[1], mail[2])
  else {
    let url: URL
    try { url = new URL(file.sourceRef) } catch { return refuse('NOT_FOUND', GONE) }
    if (url.protocol !== 'https:' || url.port || url.username || !EBAY_FILES.test(url.hostname)) return refuse('NOT_FOUND', 'This file does not stand with eBay. Open the chat on eBay.')
    body = await bytesOf(url)
  }
  return { body, headers: fileHeaders(body, file.name) }
}

/** How a file of a chat is answered. What the file IS decides, not what its name or its sender says. */
export function fileHeaders(body: Buffer, fileName: string): Record<string, string> {
  const start = body.subarray(0, 16).toString('latin1')
  const kind = Object.entries(SHOWN).find(([, sign]) => sign.test(start))?.[0]
  const name = fileName.replace(/[^\p{L}\p{N}. _-]/gu, '_').slice(0, 120) || 'file'
  return {
    'Content-Type': kind ?? 'application/octet-stream', 'Content-Disposition': `${kind ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-site',
  }
}
