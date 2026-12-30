import type { LogoUploadBody } from '@nexus/factory-domain/branding/contracts'
import { LOGO_FILE_KIND, LOGO_MAX_BYTES, logoUploadProblems } from '@nexus/factory-domain/branding/rules'
import { saidAlways, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { command, type CommandCaller } from '../../core/command'
import { ApiError } from '../../core/errors'
import type { FileView } from '../files/contract'
import { completeUpload, putGeneratedFile, recordGeneratedFile, requestUpload } from '../files/files'
import { removeContent } from '../files/gone'
import { normaliseContentType } from '../files/rules'
import { processFiles } from '../files/service'
import { cleanPicture, PICTURE_SIDE_MAX } from './pictures'

/**
 * The way of a person's picture into the store, for a company's logo (./branding.ts) and for a picture of a look (../documents/looks/
 * pictures.ts). The caller asked its own rights before.
 *
 *   announcePicture   the picture announced; its bytes go straight to the store with the presigned PUT
 *   keepPicture       confirmed, opened once and written again (./pictures.ts): the file that is kept, and named from then on, holds
 *                     what was written; the one that was sent goes. One that does not open is refused, and goes too.
 */

/** Whose picture it is: a file's record, of one company. */
export interface PictureHome {
  readonly companyId: string
  readonly recordType: string
  readonly recordId: string
}

export async function announcePicture(caller: CommandCaller, home: PictureHome, body: LogoUploadBody, idempotencyKey?: string) {
  const problems = logoUploadProblems(body)
  if (problems.length > 0) throw new ValidationError('The picture is not valid.', problems, 'L’immagine non è giusta.')
  return requestUpload(processFiles(), caller, { ...home, kind: LOGO_FILE_KIND, originalName: body.originalName, contentType: normaliseContentType(body.contentType), sizeBytes: body.sizeBytes, sha256: body.sha256 }, idempotencyKey, { viaModule: true })
}

const REFUSED = {
  NOT_A_PICTURE: saidAlways('This file is not a PNG or JPEG picture that opens: pick it again, or another one.', 'Questo file non è un’immagine PNG o JPEG che si apre: sceglilo di nuovo, o scegline un altro.'),
  TOO_LARGE: saidAlways(`This picture is too large: at most ${PICTURE_SIDE_MAX} points on a side.`, `Questa immagine è troppo grande: al massimo ${PICTURE_SIDE_MAX} punti per lato.`),
} as const

export async function keepPicture(caller: CommandCaller, home: PictureHome, fileId: string, idempotencyKey?: string): Promise<FileView> {
  const mine = { id: fileId, recordType: home.recordType, recordId: home.recordId, companyId: home.companyId, kind: LOGO_FILE_KIND } as const
  if (!isUuid(fileId) || !(await caller.withClient((client) => client.storedFile.findFirst({ where: mine, select: { id: true } })))) throw new NotFoundError('File not found.', 'Il file non si trova.')
  const runtime = processFiles()
  const sent = await completeUpload(runtime, caller, fileId, idempotencyKey, { viaModule: true })
  if (sent.status !== 'AVAILABLE') throw new InvalidStateError(`The picture is not available (${sent.quarantineReason ?? sent.status.toLowerCase()}): upload it again.`, 'Questa immagine non si può usare: caricala di nuovo.')
  const stored = (await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: { storeAccountId: true, storageKey: true } })))!
  const bytes = await runtime.storage.read(caller, stored.storeAccountId, stored.storageKey, LOGO_MAX_BYTES).catch(() => null)
  if (!bytes) throw new ApiError('not_ready', 'The file store did not answer: upload the picture again shortly.')
  const picture = await cleanPicture(bytes)
  const written = typeof picture === 'string' ? null : await putGeneratedFile(runtime, caller, { ...home, kind: LOGO_FILE_KIND, originalName: sent.originalName, contentType: picture.contentType, body: picture.bytes })
  const { result } = await command(caller, { name: 'branding.keepPicture', input: { fileId, sha256: written?.sha256 ?? null } }, async (tools) => {
    const kept = written ? await recordGeneratedFile(tools, written) : null
    const gone = await tools.tx.storedFile.updateMany({ where: { id: fileId, status: 'AVAILABLE' }, data: { status: 'DELETED', deletedAt: tools.now, version: { increment: 1 } } })
    if (gone.count === 0) throw new InvalidStateError('This picture was confirmed already: upload it again.', 'Questa immagine è già stata confermata: caricala di nuovo.')
    tools.audit({ action: 'files.delete', recordType: 'StoredFile', recordId: fileId, companyId: home.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED', ...(kept ? { writtenAgain: kept.id } : { refused: picture as string }) } })
    return kept
  })
  await removeContent(runtime, caller, [fileId])
  if (!result) throw new ValidationError('The picture cannot be used.', [{ path: 'params/fileId', message: REFUSED[picture as keyof typeof REFUSED] }], 'L’immagine non si può usare.')
  return result
}
