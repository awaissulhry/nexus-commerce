import { recallStart } from '../../lib/session/scope-memory'
import { companyPrefix, permissionCheck, type OfficeSession } from '../../lib/session/session'
import { officeEntryHref, officeEntryOf, officeNavFor } from '../nav/office-nav'
import { areaDoorsOf } from '../nav/own-work'
import { startPageFor } from '../scope/start/start-page'

/**
 * Where this person begins in the company `code`: the page they chose ("Start with this page", or a saved view picked on My profile) while they may still
 * open it; else Today, or their first page. With `areaId`: that area's first page for them. `scope`: this device's memory of places (its cookie).
 * The entry's redirect (office-entry.ts) and the sign-in, which goes there without the redirect, ask the same.
 */
export function officeStart(session: Pick<OfficeSession, 'tenant' | 'user' | 'company' | 'permissions' | 'startPage'>, scope: string | null | undefined, code: string, areaId?: string): string {
  const can = permissionCheck(session.permissions)
  const nav = officeNavFor(can)
  const prefix = companyPrefix(session.company?.code ?? code)
  const start = areaId ? null : startPageFor(session.startPage ?? recallStart(scope, { tenantId: session.tenant.id, userId: session.user.id }), nav)
  // gh-b-23 (VS10): an area's own address that opens none of its pages lands with `?refused=<area>`: the page says why, not in silence.
  return start ? `${prefix}${start}` : `${prefix}${officeEntryHref(officeEntryOf(nav, { areaId, doors: areaDoorsOf(can) }))}`
}
