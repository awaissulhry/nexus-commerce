import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { SECURITY_SETTINGS_MANAGE } from '@nexus/factory-domain/auth/sessions/permissions'
import { inWords, ConflictError, DomainError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { command } from '../../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../../core/context'
import { readFactoryVariables } from '../../../env'
import { holdsOwnerRole } from '../../auth/roles/assignments'
import { outsideDoorsGuarded, outsideScanner } from '../../files/multipart/outside'
import { storeSpace } from '../../files/space'
import type { SettingsFacts } from './contract'

/**
 * "Customers and suppliers may send files": the Owner's one press (SecuritySettings.outsideFiles; files/multipart/outside.ts asks it at every door from
 * outside). Nobody else opens or shuts it, and nothing opens it by itself. The same press the other way is the way back; each is written down.
 */

export const OUTSIDE_FILES_ACT = 'settings.outsideFiles'
const SELECT = { outsideFiles: true, outsideFilesAt: true } as const

export async function outsideFilesFacts(client: FactoryClient, context: OfficeContext, now: Date): Promise<SettingsFacts['outsideFiles']> {
  if (!outsideDoorsGuarded(readFactoryVariables().FACTORY_ENV) || !holds(actorOf(context), 'security.view')) return null
  const row = await client.securitySettings.findUnique({ where: { id: context.tenantId }, select: SELECT })
  return {
    allowed: row?.outsideFiles ?? false,
    since: row?.outsideFilesAt ? toUtcIso(row.outsideFilesAt) : null,
    scanner: outsideScanner(),
    room: (await storeSpace())?.state !== 'full',
    may: holds(actorOf(context), SECURITY_SETTINGS_MANAGE) && (await holdsOwnerRole(client, context.actorId, now)),
    record: context.tenantId,
  }
}

/** PUT /admin/settings/outside-files */
export async function setOutsideFiles(request: FastifyRequest, allowed: boolean, idempotencyKey?: string): Promise<{ outsideFiles: SettingsFacts['outsideFiles'] }> {
  const context = requireContext(request) as OfficeContext
  await command(request, { name: OUTSIDE_FILES_ACT, idempotencyKey, input: { allowed } }, async ({ tx, now, audit, emit }) => {
    if (!(await holdsOwnerRole(tx, context.actorId, now))) {
      throw new DomainError('forbidden', 'Only the Owner says whether customers and suppliers may send files.', [{ path: 'outsideFiles/onlyOwner', ...inWords('Only the Owner says whether customers and suppliers may send files.', 'Solo il titolare decide se clienti e fornitori possono mandare file.') }])
    }
    const before = await tx.securitySettings.findUnique({ where: { id: context.tenantId }, select: { ...SELECT, version: true } })
    const data = { outsideFiles: allowed, outsideFilesAt: now }
    const version = before ? before.version + 1 : 1
    if (before) {
      const { count } = await tx.securitySettings.updateMany({ where: { id: context.tenantId, version: before.version }, data: { ...data, version } })
      if (count !== 1) throw new ConflictError('The security settings changed meanwhile. Reload them, then try again.', 'Le impostazioni di sicurezza sono cambiate nel frattempo. Ricarica la pagina, poi riprova.')
    } else await tx.securitySettings.create({ data: { id: context.tenantId, ...data, createdById: context.actorId } })
    audit({ recordType: 'SecuritySettings', recordId: context.tenantId, companyId: null, before: { outsideFiles: before?.outsideFiles ?? false }, after: { outsideFiles: allowed } })
    emit({ type: 'security.settings_changed', subject: context.tenantId, payload: { part: 'OUTSIDE_FILES', version } })
    return { allowed }
  })
  return { outsideFiles: await request.withClient((client) => outsideFilesFacts(client, context, new Date())) }
}
