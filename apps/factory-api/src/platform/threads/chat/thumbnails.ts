import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import { readsQuestion } from '../../approvals-out/answer'
import { systemCallerOf } from '../../files/files'
import { walledForOutside } from '../../files/content-wall'
import { hasSmallPreview } from '../../files/thumbs/small'
import { smallAddresses } from '../../../modules/product/images/small-pictures'
import { partnerVisibleAttachments } from '../partner/service'
import { visibleAttachments } from '../threads'
import { isChatRecordType } from '@nexus/factory-domain/threads/chat/conversations'
import { asReader, chatReaderOf, openChat, type ChatReader } from './chat-reader'

/**
 * owr-s1-3 s3.3 — the small previews of a chat's pictures (S1-contract § 4; platform/files/thumbs/small.ts: ~320 px, made from the
 * stripped copy — no EXIF, no position — never the original):
 *
 *   POST /chat/thumbnails · POST /portal/chat/thumbnails   { fileIds: 1–60 } → one item per asked id, in order
 *
 * An item has an address only for a file whose RECORD is a chat (an order, its request, General, a group — a group's photo too) that
 * the reader passes the walls of (the chat's read: ./chat-reader openChat — the order wall, the group wall, the brand wall; a deleted
 * group's D2 readers still read it), seen through the reader's own file walls (office: the thread read's visibleAttachments; portal:
 * the partner's own and the content wall), a PHOTO that is not locked (priced for a reader without the price grain, a measurement
 * sheet without its right) and has its small preview. Anything else — another customer's file, a locked one, not a picture, no
 * preview yet, an unknown id — answers `url: null`, the same for each: nothing says why or that it exists. The addresses live 60
 * seconds; the portal's are presigned by the tenant's system (smallAddresses), as the portal's line pictures are. A read: no command.
 */

interface Asked {
  readonly id: string
  readonly recordType: string
  readonly recordId: string
}

/** The chats among these files' records the reader may read (one open per chat; a refusal leaves the chat out, never says why). */
async function readableRecords(reader: ChatReader, files: readonly Asked[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const key of new Set(files.map((file) => `${file.recordType}:${file.recordId}`))) {
    const at = key.indexOf(':')
    const type = key.slice(0, at)
    const id = key.slice(at + 1)
    // A picture of a question the factory asked (a card of the chat, ./cards.ts): for who reads that question's own page.
    if (type === 'ApprovalRequest' && reader.door === 'portal') {
      if (await readsQuestion(reader.request, id)) out.add(key)
      continue
    }
    if (!isChatRecordType(type)) continue
    try {
      await openChat(reader, { type, id })
      out.add(key)
    } catch {
      // Out of reach (404) or refused: the file answers url null like any other.
    }
  }
  return out
}

/** POST /chat/thumbnails · POST /portal/chat/thumbnails (see the file's head). */
export async function chatThumbnails(request: CommandCaller, body: { readonly fileIds: readonly string[] }) {
  if (new Set(body.fileIds).size !== body.fileIds.length) throw new ValidationError('Each file once: the same file was asked twice.', [{ path: 'body/fileIds', ...inWords('Each file once.', 'Ogni file una volta sola.') }], 'Lo stesso file è stato chiesto due volte.')
  const reader = chatReaderOf(request)
  // The asked files as the reader's own scope reads them (the portal: its party's shared files only — row-level security).
  const asked = await asReader(reader, (client) => client.storedFile.findMany({ where: { id: { in: [...body.fileIds] } }, select: { id: true, recordType: true, recordId: true } }))
  const records = await readableRecords(reader, asked)
  const inChat = asked.filter((file) => records.has(`${file.recordType}:${file.recordId}`)).map((file) => file.id)
  const seen = await asReader(reader, (client) => (reader.door === 'office' ? visibleAttachments(client, reader.context, inChat) : partnerVisibleAttachments(client, reader.caller, inChat)))
  const walled = reader.door === 'portal' && seen.size > 0 ? await walledForOutside(reader.request as unknown as CommandCaller, [...seen.keys()]) : new Set<string>()
  const pictures = [...seen.values()].filter((file) => file.kind === 'PHOTO' && file.locked === undefined && file.status === 'AVAILABLE' && !walled.has(file.id)).map((file) => file.id)
  // The store's columns of those pictures (their small preview's key): one read, after the walled ones, for these files only.
  const stored = pictures.length === 0 ? [] : await asReader(reader, (client) => client.storedFile.findMany({ where: { id: { in: pictures } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } }))
  const presigner = reader.door === 'office' ? request : systemCallerOf(reader.request)(reader.caller.context.tenantId)
  // The name its link is served with: the one the reader reads (a floor person's photo in a chat with the brand: its plain name).
  const addresses = await smallAddresses(presigner, stored.filter((file) => hasSmallPreview(file)).map((file) => ({ ...file, originalName: seen.get(file.id)?.originalName ?? file.originalName })))
  return {
    items: body.fileIds.map((fileId) => {
      const address = addresses.get(fileId)
      return { fileId, url: address?.url ?? null, expiresAt: address?.expiresAt ?? null }
    }),
  }
}
