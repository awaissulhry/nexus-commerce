import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { recallStart, SCOPE_COOKIE } from '../../lib/session/scope-memory'
import { loadOfficeSession, SIGN_IN_PATH } from '../../lib/session/server'
import { companyPrefix, permissionCheck } from '../../lib/session/session'
import { officeEntryHref, officeEntryOf, officeNavFor } from '../nav/office-nav'
import { areaDoorsOf } from '../nav/own-work'
import { startPageFor } from '../scope/start/start-page'

/**
 * An office entry address (`/w/<company>`, an area's own address such as `/w/<company>/home`; the brand link and a new
 * session go there): a server redirect to the first page this person may open, in the navigation's order, inside the
 * area first when it names one (the page of their own work there, else its first row) (`firstOfficePage`). While no area page is built (W0), that is My profile. B-W2b-05: the
 * company's own entry opens the person's start page first, when they chose one (a page or a saved view). No session:
 * sign-in; a company the person may not open: nothing here, the company layout says why.
 */
export async function openOfficeEntry(params: Promise<{ company: string }>, areaId?: string): Promise<null> {
  const { company } = await params
  const code = decodeURIComponent(company)
  const load = await loadOfficeSession(code)
  if (load.kind === 'signed_out') redirect(SIGN_IN_PATH)
  if (load.kind !== 'signed_in') return null
  const can = permissionCheck(load.session.permissions)
  const nav = officeNavFor(can)
  const prefix = companyPrefix(load.session.company?.code ?? code)
  // The company's own entry (after sign-in) opens the page the person begins with ("Start with this page", or a saved view picked on My
  // profile) while they may still open it; else Today.
  if (!areaId) {
    const person = { tenantId: load.session.tenant.id, userId: load.session.user.id }
    const start = startPageFor(load.session.startPage ?? recallStart((await cookies()).get(SCOPE_COOKIE)?.value, person), nav)
    if (start) redirect(`${prefix}${start}`)
  }
  // gh-b-23 (VS10): an area's own address that opens none of its pages lands with `?refused=<area>`: the page says why, not in silence.
  redirect(`${prefix}${officeEntryHref(officeEntryOf(nav, { areaId, doors: areaDoorsOf(can) }))}`)
}
