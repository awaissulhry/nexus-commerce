import type { FactoryClient } from '@nexus/factory-db'
import { BRANDING_RECORD_TYPE } from '@nexus/factory-domain/branding/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { LookScope } from '@nexus/factory-domain/documents/look/contracts'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { logoBytes, usablePicture, type LogoBytes, type LogoFile } from '../../branding/logo'
import { officeOf } from '../../templates/store'
import { mayChange, mayRead } from './rights'

/**
 * The pictures of the looks (a race's stamp, a seal, a partner's logo). One belongs to the look it was put into (StoredFile
 * recordType DocumentLook), and with it to that look's customer: the generic files routes neither list nor open it (../../files/
 * owned.ts), and this one shows it only to who may see a look it stands in. The company's own logos are public anyway.
 *
 *   GET  /documents/looks/pictures/:companyId/:fileId          for the paper on the screen
 *   POST /documents/looks/:lookId/pictures, …/complete         one put into a draft (./looks.ts)
 */

/** The picture when this person may see it: a logo of the company, one they added, or one of a look they may see; else null, as for no picture at all. */
export async function seenPicture(caller: CommandCaller, companyId: string, fileId: string): Promise<LogoFile | null> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (!isUuid(companyId) || !isUuid(fileId)) return null
  return caller.withClient(async (client) => {
    const file = await usablePicture(client, companyId, fileId)
    if (!file) return null
    if (file.recordType === BRANDING_RECORD_TYPE) return mayRead(actor, companyId, null) ? file : null
    if (file.createdById === context.actorId) return file
    return (await looksShowing(client, companyId, fileId)).some((look) => mayRead(actor, companyId, look.partyId) || mayChange(actor, { companyId, ...look })) ? file : null
  })
}

/** Whose looks show this picture (a design is copied from version to version, its pictures with it). */
const looksShowing = (client: FactoryClient, companyId: string, fileId: string): Promise<{ partyId: string | null; scope: LookScope }[]> =>
  client.$queryRaw<{ partyId: string | null; scope: LookScope }[]>`SELECT DISTINCT "partyId"::text AS "partyId", "scope"::text AS "scope" FROM "DocumentLook" WHERE "companyId" = ${companyId}::uuid AND strpos("design"::text, ${fileId.toLowerCase()}) > 0`

/** GET /documents/looks/pictures/:companyId/:fileId */
export async function lookPicture(caller: CommandCaller, companyId: string, fileId: string): Promise<LogoBytes> {
  const file = await seenPicture(caller, companyId, fileId)
  const picture = file ? await logoBytes(caller, file) : null
  if (!picture) throw new NotFoundError('Picture not found.')
  return picture
}
