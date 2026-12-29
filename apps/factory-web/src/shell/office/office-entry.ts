import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SCOPE_COOKIE } from '../../lib/session/scope-memory'
import { loadOfficeSession, SIGN_IN_PATH } from '../../lib/session/server'
import { officeStart } from './office-start'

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
  redirect(officeStart(load.session, (await cookies()).get(SCOPE_COOKIE)?.value, code, areaId))
}
