import { newId } from '@nexus/factory-domain/core/ids'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import type { CallKind } from '@nexus/factory-domain/production/calls/rules'
import { safetyOf, usualCallsFor, usualOrders, type SafetyState, type SiteCall, type UsualCall } from '@nexus/factory-domain/production/calls/usual'
import { standardReasonsOf } from '@nexus/factory-domain/reasons/standard'
import type { CommandTools } from '../../../core/command'
import { addStandardInCommand } from '../../../platform/reasons/reasons'
import type { Reader } from './store'

/**
 * The help calls every site has (factory-domain calls/usual), made inside another command whose caller has asked the right there: a new
 * site (platform/admin/org createSite) and a site that lacks some ("Fill in the usual things", platform/admin/setup), with or without calls
 * of its own. Each is an ordinary type of the site, with its history row and its event, as the office's own "Add a help call". What the site
 * has stays as it is: nothing is changed, made twice or switched on again, except SAFETY, which a site is never without.
 */

/** A usual call by its code, with the words the factory's list gives it (the ready ones while the list lacks it). */
export interface NamedCall {
  readonly code: string
  readonly labelIt: string
  readonly labelEn: string
}

export interface UsualOfSite {
  readonly calls: readonly SiteCall[]
  readonly safety: SafetyState
  readonly missing: readonly (UsualCall & NamedCall)[]
}

const READY_WORDS = new Map(standardReasonsOf('HELP_CALL').map((reason) => [reason.code, reason]))

/** The factory's own list of help reasons, by code: its words, and whether each is in use. */
const listOf = async (db: Pick<Reader, 'reasonCode'>) =>
  new Map((await db.reasonCode.findMany({ where: { list: 'HELP_CALL' }, select: { code: true, labelIt: true, labelEn: true, active: true } })).map((row) => [row.code, row]))

/** What each of these sites has of the usual calls, and which it lacks. */
export async function usualCallsOf(db: Pick<Reader, 'reasonCode' | 'helpCallType'>, siteIds: readonly string[]): Promise<Map<string, UsualOfSite>> {
  if (siteIds.length === 0) return new Map()
  const list = await listOf(db)
  const inUse = new Map([...list].map(([code, row]) => [code, row.active]))
  const types = await db.helpCallType.findMany({ where: { siteId: { in: [...siteIds] } }, select: { siteId: true, code: true, active: true } })
  return new Map(
    siteIds.map((siteId) => {
      const calls = types.filter((type) => type.siteId === siteId).map(({ code, active }) => ({ code, active }))
      const missing = usualCallsFor(inUse, calls.map((call) => call.code)).map((call) => {
        const words = list.get(call.code) ?? READY_WORDS.get(call.code)
        return { ...call, labelIt: words?.labelIt ?? call.code, labelEn: words?.labelEn ?? call.code }
      })
      return [siteId, { calls, safety: safetyOf(calls), missing }]
    }),
  )
}

/** What a site got: the calls made, in their order, and whether its SAFETY was switched on again. */
export interface UsualCallsMade {
  readonly added: readonly NamedCall[]
  readonly safetyOn: boolean
}

export async function usualCallsInCommand(tools: CommandTools, site: { readonly id: string; readonly companyId: string }): Promise<UsualCallsMade> {
  const { tx, now, context } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.usual-calls', ${site.id}::text), 0))`
  const { missing, safety } = (await usualCallsOf(tx, [site.id])).get(site.id)!
  const scope = { companyId: site.companyId, siteId: site.id }
  const changed = (typeId: string, call: { readonly code: string; readonly kind: CallKind }, change: 'ADDED' | 'SWITCHED_ON', fields: string[]) =>
    tools.emit({ type: 'help_call_type.changed', subject: typeId, ...scope, payload: { typeId, code: call.code, kind: call.kind, change, fields } })

  if (safety === 'OFF') {
    const type = (await tx.helpCallType.findFirst({ where: { siteId: site.id, code: SAFETY_CODE }, select: { id: true, code: true, kind: true } }))!
    await tx.helpCallType.update({ where: { id: type.id }, data: { active: true, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'HelpCallType', recordId: type.id, ...scope, before: { active: false }, after: { active: true } })
    changed(type.id, { code: type.code, kind: type.kind as CallKind }, 'SWITCHED_ON', ['active'])
  }

  if (missing.length > 0) {
    // A list from before a call existed gets its ready words now, or the floor would read a bare code. One it has, on or off, is not touched.
    const listed = await listOf(tx)
    if (missing.some((call) => !listed.has(call.code))) await addStandardInCommand(tools, 'HELP_CALL')
  }
  const orders = missing.length === 0 ? [] : usualOrders(missing, (await tx.helpCallType.findMany({ where: { siteId: site.id }, select: { sortOrder: true } })).map((row) => row.sortOrder))
  for (const [index, call] of missing.entries()) {
    const id = newId()
    const routing = { responderTeamId: null, escalateAfterMinutes: call.escalateAfterMinutes, offStandardCodeId: null, sortOrder: orders[index]! }
    await tx.helpCallType.create({
      data: { id, ...scope, code: call.code, kind: call.kind, ...routing, createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null },
      select: { id: true },
    })
    tools.audit({ recordType: 'HelpCallType', recordId: id, ...scope, after: { code: call.code, kind: call.kind, ...routing } })
    changed(id, call, 'ADDED', [])
  }
  return { added: missing.map(({ code, labelIt, labelEn }) => ({ code, labelIt, labelEn })), safetyOn: safety === 'OFF' }
}
