import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { pricedFileProblem } from '@nexus/factory-domain/files/priced'
import { hideAnswer, showAnswer, type ShowTo } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { StaleVersionError, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import type { FileView } from '../../files/contract'
import { contentWalledFor } from '../../files/content-wall'
import { readOfficeReached, viewOf, withRecordParty, writeSharing, type OfficeRow } from '../../files/files'
import { normaliseVisibility } from '../../files/rules'
import { contextOf } from '../threads'
import { floorBridgeOf, mayShowBridgeFile, paperSidesOf, type BridgePlace } from './bridge-walls'
import { officeGroupOf } from './groups'
import { chatRefusal, OFFICE_DOOR } from './refusals'

/**
 * Session 5 of the Owner round 2026-12-17, wish N23 (the Owner's answer: Sales may press it too, only in a chat the office opened with
 * the floor) — "Show to the brand" and "Show to the floor" on a paper that waits in such a chat:
 *
 *   POST /chat/bridges/:groupId/files/:fileId/show { to: 'brand' | 'floor', version }   office
 *
 * The ONE step, nothing else of the file's sharing: it adds one mark (Hide, below, takes that one away again: next round PR-11). PUT
 * /files/:id/visibility stays the holders' of files.manage, everywhere. Both buttons use this route for everybody.
 *
 *   who      mayShowBridgeFile (bridge-walls.ts): a group right over the chat's company and customer, or files.manage; the chat out of
 *            reach: 404 "Chat not found." (the group wall), no right: 403
 *   what     a file of THIS chat (else 404), in a chat with the floor that is not deleted; ready (never uploading, held by the virus check,
 *            deleted or taken out); one that waits (a file of an office note stays the office's)
 *   walls    a file that shows prices never goes to the floor, whoever asks; a file whose content is another customer's record (a copy:
 *            files/content-wall.ts) goes to neither; the brand reads a floor person's paper under its plain name (plainFloorNames)
 *   marks    brand: PARTNER with the chat's own customer. Floor: FLOOR with one site — a file names one; the first floor person's of the
 *            chat — and every floor person of the chat reads it, wherever they work (floor/read.ts bridgeSeenOf: the mark + their row)
 *   twice    shown already (also by a press at the same moment): the same answer, nothing written. Changed by somebody in between and
 *            still waiting: the usual version conflict
 */
export async function showBridgeFile(caller: CommandCaller, groupId: string, fileId: string, input: { readonly to: ShowTo; readonly version: number; readonly override?: OverrideInput | undefined }, idempotencyKey?: string): Promise<FileView> {
  const { bridge, file } = await bridgeFileOf(caller, groupId, fileId)

  const answer = showAnswer(file, input.to)
  if (answer === 'NOT_READY') throw chatRefusal('BRIDGE_FILE_NOT_READY', OFFICE_DOOR)
  if (answer === 'PRICED') {
    const message = pricedFileProblem({ priced: true, visibility: ['FLOOR'] })!
    throw new ValidationError('The sharing is not valid.', [{ path: 'body/to', message }], 'Così non si può condividere.')
  }
  if (answer === 'NOT_WAITING') throw chatRefusal('BRIDGE_FILE_NOT_WAITING', OFFICE_DOOR)
  const others = await caller.withClient((client) => contentWalledFor(client, bridge.partyId, [file.id]))
  if (others.has(file.id)) throw chatRefusal('BRIDGE_FILE_OTHERS', OFFICE_DOOR)
  if (answer === 'SHOWN') return viewOf(file)

  const floorSiteId = input.to === 'floor' ? (file.floorSiteId ?? (await floorSiteOf(caller, bridge.groupId))) : file.floorSiteId
  const sharing = await withRecordParty(caller, file, {
    visibility: normaliseVisibility([...file.visibility, input.to === 'brand' ? 'PARTNER' : 'FLOOR']),
    companyId: file.companyId,
    floorSiteId,
    partyId: input.to === 'brand' ? bridge.partyId : file.partyId,
  })
  try {
    return await writeSharing(caller, file, sharing, { name: 'threads.chatBridge.showFile', input: { groupId: bridge.groupId, fileId: file.id, ...input }, version: input.version, idempotencyKey, override: input.override })
  } catch (error) {
    if (!(error instanceof StaleVersionError)) throw error
    const now = await readOfficeReached(caller, file.id)
    if (showAnswer(now, input.to) !== 'SHOWN') throw error
    return viewOf(now)
  }
}

/**
 * Next round PR-11, item D1 (the Owner's answer D2 = A, 2026-12-18: who may Show may Hide; hiding only narrows) — "Hide from the brand"
 * and "Hide from the floor" on a paper Show let through:
 *
 *   POST /chat/bridges/:groupId/files/:fileId/hide { from: 'brand' | 'floor', version }   office
 *
 * The way back of Show, for the same people and behind the same walls (bridgeFileOf: the chat out of reach 404 "Chat not found.", a file
 * of another chat 404, no right 403). It takes away ONLY the mark Show adds (factory-domain floor-bridge hideAnswer): `brand` the PARTNER
 * mark of a floor person's paper (the customer reads it no more: 404 "File not found." again, the party goes with the mark), `floor` the
 * FLOOR mark of the customer's or the office's paper (the site goes with it). The paper waits again and Show works again. Never the
 * customer's own file from the customer, nor a floor person's from the floor (409 in words); a photo or a voice message, the office's own
 * shared file, a file on no message: 409 (their sharing is changed on the file, files.manage). Nothing is deleted: writeSharing writes
 * the one audit row files.setVisibility by whoever pressed and file.visibility_changed, so the history keeps both acts. What the customer
 * downloaded before stays with it. Hidden already (also by a press at the same moment): the same answer, nothing written.
 */
export async function hideBridgeFile(caller: CommandCaller, groupId: string, fileId: string, input: { readonly from: ShowTo; readonly version: number }, idempotencyKey?: string): Promise<FileView> {
  const { bridge, file } = await bridgeFileOf(caller, groupId, fileId)
  const side = (await caller.withClient((client) => paperSidesOf(client, [file]))).get(file.id) ?? 'UNKNOWN'
  const answer = hideAnswer(file, input.from, side)
  if (answer === 'NOT_READY') throw chatRefusal('BRIDGE_HIDE_NOT_READY', OFFICE_DOOR)
  if (answer === 'BRANDS_OWN') throw chatRefusal('BRIDGE_FILE_BRANDS_OWN', OFFICE_DOOR)
  if (answer === 'FLOORS_OWN') throw chatRefusal('BRIDGE_FILE_FLOORS_OWN', OFFICE_DOOR)
  if (answer === 'NOT_SHOWN_HERE') throw chatRefusal('BRIDGE_FILE_NOT_SHOWN_HERE', OFFICE_DOOR)
  if (answer === 'HIDDEN') return viewOf(file)

  const mark = input.from === 'brand' ? 'PARTNER' : 'FLOOR'
  const visibility = normaliseVisibility(file.visibility.filter((audience) => audience !== mark))
  const sharing = await withRecordParty(caller, file, {
    visibility,
    companyId: file.companyId,
    floorSiteId: visibility.includes('FLOOR') ? file.floorSiteId : null,
    partyId: visibility.includes('PARTNER') || visibility.includes('LINK') ? file.partyId : null,
  })
  try {
    return await writeSharing(caller, file, sharing, { name: 'threads.chatBridge.hideFile', input: { groupId: bridge.groupId, fileId: file.id, ...input }, version: input.version, idempotencyKey })
  } catch (error) {
    if (!(error instanceof StaleVersionError)) throw error
    const now = await readOfficeReached(caller, file.id)
    if (hideAnswer(now, input.from, side) !== 'HIDDEN') throw error
    return viewOf(now)
  }
}

/**
 * The walls both doors ask first: an office person who reads the chat (else 404 "Chat not found."), a chat with the floor that is not
 * deleted, a file of THIS chat the person reaches (else 404), and the right to let its papers through (mayShowBridgeFile, else 403).
 */
async function bridgeFileOf(caller: CommandCaller, groupId: string, fileId: string): Promise<{ readonly bridge: BridgePlace & { readonly groupId: string }; readonly file: OfficeRow }> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const bridge = await caller.withClient(async (client) => {
    const group = await officeGroupOf(client, actor, groupId)
    const found = await floorBridgeOf(client, group.id)
    if (!found) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
    if (group.deleted) throw chatRefusal('GROUP_DELETED', OFFICE_DOOR)
    return { ...found, groupId: group.id }
  })
  const file = await readOfficeReached(caller, fileId)
  if (file.recordType !== CHAT_GROUP_RECORD || file.recordId !== bridge.groupId) throw new NotFoundError('File not found.', 'Il file non si trova.')
  if (!mayShowBridgeFile(actor, bridge, file)) throw new ForbiddenError()
  return { bridge, file }
}

/** The site a file shown to this chat's floor names: the first floor person's who is in it now, else the first one's ever. */
async function floorSiteOf(caller: CommandCaller, groupId: string): Promise<string | null> {
  const member = await caller.withClient((client) =>
    client.chatFloorMember.findFirst({ where: { groupId }, orderBy: [{ endedAt: { sort: 'desc', nulls: 'first' } }, { addedAt: 'asc' }, { id: 'asc' }], select: { siteId: true } }),
  )
  return member?.siteId ?? null
}
