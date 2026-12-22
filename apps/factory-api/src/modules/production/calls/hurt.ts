import { newId } from '@nexus/factory-domain/core/ids'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { nextTypeOrder, type CallKind } from '@nexus/factory-domain/production/calls/rules'
import { USUAL_CALLS } from '@nexus/factory-domain/production/calls/usual'
import { command, type CommandCaller } from '../../../core/command'
import { systemView } from '../scans/access'
import { lockType, readType, type TypeRow } from './store'

/**
 * The kind of a call for a person who is hurt. The red button names it by its code (SAFETY), never by an id: it is pressed on a phone that
 * has read nothing yet, and at a site that never had the kind or switched it off. Nothing of that stops the call: the site gets the kind
 * here (or it is switched on again), as the tenant's system, with its history row, before the call goes out. The office sees it in the
 * site's help calls and says there who answers it.
 */
export async function safetyTypeOf(caller: CommandCaller, site: { readonly id: string; readonly companyId: string }, press: string): Promise<TypeRow> {
  const now = () => caller.withClient((db) => db.helpCallType.findFirst({ where: { siteId: site.id, code: SAFETY_CODE }, select: { id: true } })).then((row) => (row ? caller.withClient((db) => readType(db, row.id)) : null))
  const known = await now()
  if (known?.active) return known
  const usual = USUAL_CALLS.find((call) => call.code === SAFETY_CODE)!
  try {
    await command(systemView(caller), { name: 'production.readySafetyCall', idempotencyKey: `safety-call:${press}`, input: { siteId: site.id } }, async (tools) => {
      const { tx } = tools
      const scope = { companyId: site.companyId, siteId: site.id }
      const found = await tx.helpCallType.findFirst({ where: { siteId: site.id, code: SAFETY_CODE }, select: { id: true } })
      const type = found ? await lockType(tx, found.id) : null
      if (type) {
        if (!type.active) {
          await tx.helpCallType.update({ where: { id: type.id }, data: { active: true, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
          tools.audit({ recordType: 'HelpCallType', recordId: type.id, ...scope, before: { active: false }, after: { active: true } })
          tools.emit({ type: 'help_call_type.changed', subject: type.id, ...scope, payload: { typeId: type.id, code: type.code, kind: type.kind as CallKind, change: 'SWITCHED_ON', fields: ['active'] } })
        }
        return { typeId: type.id }
      }
      const id = newId()
      const orders = await tx.helpCallType.findMany({ where: { siteId: site.id }, select: { sortOrder: true } })
      const routing = { responderTeamId: null, escalateAfterMinutes: usual.escalateAfterMinutes, offStandardCodeId: null, sortOrder: nextTypeOrder(orders.map((row) => row.sortOrder)) }
      await tx.helpCallType.create({ data: { id, ...scope, code: usual.code, kind: usual.kind, ...routing, createdAt: tools.now, updatedAt: tools.now, createdById: null }, select: { id: true } })
      tools.audit({ recordType: 'HelpCallType', recordId: id, ...scope, after: { code: usual.code, kind: usual.kind, ...routing } })
      tools.emit({ type: 'help_call_type.changed', subject: id, ...scope, payload: { typeId: id, code: usual.code, kind: usual.kind, change: 'ADDED', fields: [] } })
      return { typeId: id }
    })
  } catch (error) {
    // Two people pressed in the same moment: the other one made it.
    const made = await now()
    if (made?.active) return made
    throw error
  }
  return (await now())!
}
