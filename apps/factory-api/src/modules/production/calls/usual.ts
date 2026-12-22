import { newId } from '@nexus/factory-domain/core/ids'
import { usualCallsFor, type UsualCall } from '@nexus/factory-domain/production/calls/usual'
import type { CommandTools } from '../../../core/command'
import type { Reader } from './store'

/**
 * The help calls a site starts with (factory-domain calls/usual), made inside another command whose caller has asked the right there: a new
 * site (platform/admin/org createSite) and a site that has none ("Fill in the usual things", platform/admin/setup). Each is an ordinary type
 * of the site, with its history row and its event, as the office's own "Add a help call"; a site that has a button of its own is left alone.
 */

/** The usual calls each of these sites lacks (a site with help buttons of its own: none), and the codes it has. */
export async function usualCallsOf(db: Pick<Reader, 'reasonCode' | 'helpCallType'>, siteIds: readonly string[]): Promise<Map<string, { readonly codes: readonly string[]; readonly missing: readonly UsualCall[] }>> {
  const listed = new Set((await db.reasonCode.findMany({ where: { list: 'HELP_CALL', active: true }, select: { code: true } })).map((row) => row.code))
  const types = siteIds.length === 0 ? [] : await db.helpCallType.findMany({ where: { siteId: { in: [...siteIds] } }, select: { siteId: true, code: true } })
  return new Map(
    siteIds.map((siteId) => {
      const codes = types.filter((type) => type.siteId === siteId).map((type) => type.code)
      return [siteId, { codes, missing: usualCallsFor(listed, codes) }]
    }),
  )
}

/** How many were made: none when the site has help buttons already. */
export async function usualCallsInCommand(tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<number> {
  const { tx, now, context } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.usual-calls', ${site.id}::text), 0))`
  const calls = (await usualCallsOf(tx, [site.id])).get(site.id)?.missing ?? []
  for (const [index, call] of calls.entries()) {
    const id = newId()
    const sortOrder = (index + 1) * 10
    const routing = { responderTeamId: null, escalateAfterMinutes: call.escalateAfterMinutes, offStandardCodeId: null, sortOrder }
    await tx.helpCallType.create({
      data: { id, companyId: site.companyId, siteId: site.id, code: call.code, kind: call.kind, ...routing, createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null },
      select: { id: true },
    })
    tools.audit({ recordType: 'HelpCallType', recordId: id, companyId: site.companyId, siteId: site.id, after: { code: call.code, kind: call.kind, ...routing } })
    tools.emit({ type: 'help_call_type.changed', subject: id, companyId: site.companyId, siteId: site.id, payload: { typeId: id, code: call.code, kind: call.kind, change: 'ADDED', fields: [] } })
  }
  return calls.length
}
