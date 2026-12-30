import { FILES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { FLOOR_ASK_CODES } from '@nexus/factory-domain/production/baskets/signals'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { floorPriceHeld, postNote } from '../../../platform/threads/threads'
import { basketNameOfCode } from '../../production/baskets/name'
import { answerCall } from '../../production/calls/answer'
import { ANSWER_PICTURES, ANSWER_PICTURES_MAX } from '../../production/calls/answer-pictures'
import { ASK_ANSWERED } from '../../production/calls/asks'
import { officeContextOf } from './access'
import { mayReachFloor, PICTURE_FILE } from './floor-picture'
import { officeOrder } from './moves'

/**
 * POST /sales/orders/:orderId/floor-asks/:callId/answer { answer, fileIds } — a worker's question answered from the order's chat ("Chat"
 * beside the question). The answer belongs to the BASKET that was asked for: the worker reads it there as "An answer for you", with the
 * pictures sent along, and no other basket of the work order shows it. Nobody is asked which work order: the question names its basket.
 *
 *   who       who answers the floor's calls (production.calls.answer: ../../production/calls/answer.ts) on an order they see (its wall; a
 *             factory designer only while on it)
 *   words     the call's own SOLVED step, resolution ANSWERED, as "Done — tell the worker" on the Design desk
 *   pictures  files of this order: a picture that may be on a floor at all (./floor-picture.ts: never one with prices or a person's
 *             measures), the sender's own upload (or a keeper of files). It is shared with the floor of the basket's site, and the question's
 *             history names it (calls/answer-pictures.ts), so the basket's page shows it
 *   the chat  the same words and pictures stand in the order's chat as an office note that names the basket: the office reads along
 */

const PICTURE_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

export const ANSWER_PICTURE_WORDS = Object.freeze({
  NOT_A_PICTURE: 'Only a picture (a photo, JPEG or PNG) goes to the worker’s phone.',
  NOT_FOR_THE_FLOOR: 'This file never goes to the floor: it holds prices or a person’s measures.',
  NOT_YOURS: 'Send a picture you added yourself.',
  OTHER_SITE: 'This picture is with the floor of another site already: add it again.',
})

export async function answerFloorAsk(caller: CommandCaller, orderId: string, callId: string, body: { readonly answer: string; readonly fileIds?: readonly string[] | undefined }, idempotencyKey?: string): Promise<{ callId: string; done: true }> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const order = await officeOrder(caller, orderId)
  const ask = isUuid(callId)
    ? await caller.withClient((db) =>
        db.helpCall.findFirst({
          where: { id: callId, type: { code: { in: [...FLOOR_ASK_CODES] } }, bundle: { is: { workOrderSize: { salesOrderLine: { is: { orderId: order.id } } } } } },
          select: { id: true, siteId: true, status: true, solvedById: true, resolutionNote: true, bundle: { select: { code: true } }, station: { select: { companyId: true } } },
        }),
      )
    : null
  if (!ask?.bundle) throw new NotFoundError('Ask not found.')
  if (!can(actor, PRODUCTION_CALLS_ANSWER, { companyId: ask.station.companyId, siteId: ask.siteId, partyId: order.partyId })) throw new ForbiddenError('Who answers the floor’s questions answers this one.', 'A questa domanda risponde chi risponde al reparto.')
  const fileIds = [...new Set(body.fileIds ?? [])]
  if (fileIds.length > ANSWER_PICTURES_MAX) throw new ValidationError(`At most ${ANSWER_PICTURES_MAX} pictures go with an answer.`, [{ path: 'body/fileIds', ...inWords(`At most ${ANSWER_PICTURES_MAX} pictures.`, `Al massimo ${ANSWER_PICTURES_MAX} foto.`) }], `Con una risposta vanno al massimo ${ANSWER_PICTURES_MAX} foto.`)
  const answer = body.answer.trim()
  const held = floorPriceHeld(answer) // the floor never reads a price
  if (held) throw held
  // Pressed again after an answer that got lost on its way back: it is done.
  if (ask.status === 'SOLVED' && ask.solvedById === context.actorId && ask.resolutionNote === answer) return { callId: ask.id, done: true }

  if (fileIds.length > 0 && (OPEN_CALL_STATUSES as readonly string[]).includes(ask.status)) {
    await command(caller, { name: 'orders.floorAsk.answerPictures', idempotencyKey: idempotencyKey ? `${idempotencyKey}:pictures` : undefined, input: { orderId: order.id, callId: ask.id, fileIds } }, async (tools) => {
      const files = await tools.tx.storedFile.findMany({ where: { id: { in: fileIds }, recordType: 'SalesOrder', recordId: order.id, supersededAt: null }, select: { ...PICTURE_FILE, companyId: true, createdById: true } })
      const refuse = (index: number, code: keyof typeof ANSWER_PICTURE_WORDS): never => {
        throw new DomainError('conflict', ANSWER_PICTURE_WORDS[code], [{ path: `refusal/ANSWER_${code}`, message: ANSWER_PICTURE_WORDS[code] }, { path: `body/fileIds/${index}`, message: ANSWER_PICTURE_WORDS[code] }])
      }
      for (const [index, fileId] of fileIds.entries()) {
        const file = files.find((row) => row.id === fileId)
        if (!file || file.companyId !== ask.station.companyId) throw new ValidationError('The answer is not valid.', [{ path: `body/fileIds/${index}`, ...inWords('File not found.', 'Il file non si trova.') }], 'La risposta non è valida.')
        if (!mayReachFloor(file)) refuse(index, 'NOT_FOR_THE_FLOOR')
        if (!PICTURE_TYPES.has(file.contentType)) refuse(index, 'NOT_A_PICTURE')
        if (file.createdById !== context.actorId && !can(actor, FILES_MANAGE, { companyId: file.companyId, partyId: order.partyId })) refuse(index, 'NOT_YOURS')
        if (file.visibility.includes('FLOOR')) {
          if (file.floorSiteId !== ask.siteId) refuse(index, 'OTHER_SITE')
          continue
        }
        const visibility = [...file.visibility, 'FLOOR' as const]
        await tools.tx.storedFile.update({ where: { id: file.id }, data: { visibility, floorSiteId: ask.siteId, version: { increment: 1 } }, select: { id: true } })
        tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { visibility: file.visibility, floorSiteId: null }, after: { visibility, floorSiteId: ask.siteId }, reason: 'A picture with the answer to a worker' })
      }
      tools.audit({ action: ANSWER_PICTURES, recordType: 'HelpCall', recordId: ask.id, companyId: order.companyId, siteId: ask.siteId, after: { orderId: order.id, fileIds } })
      return { fileIds }
    })
  }
  // The floor's own SOLVED step: its right, the brand wall and "answered already" are answerCall's.
  await answerCall(caller, ask.id, 'SOLVED', { resolutionCode: ASK_ANSWERED, resolutionNote: answer }, idempotencyKey)
  // The worker has the answer. The copy in the order's chat is for the office: a chat that takes no note (closed, or the writer posts in
  // none) does not turn a given answer into a refusal.
  try {
    await postNote(caller, { type: 'SalesOrder', id: order.id }, { body: `${basketNameOfCode(ask.bundle.code)} · ${answer}`, attachments: fileIds }, idempotencyKey ? `${idempotencyKey}:note` : undefined)
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
  }
  return { callId: ask.id, done: true }
}
