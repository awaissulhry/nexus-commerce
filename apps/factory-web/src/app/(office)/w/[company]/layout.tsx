import type { ReactNode } from 'react'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { serverApi } from '../../../../lib/api/server'
import { recallScope, SCOPE_COOKIE } from '../../../../lib/session/scope-memory'
import { companyPrefix, REQUEST_PATH_HEADER } from '../../../../lib/session/session'
import { loadOfficeSession } from '../../../../lib/session/server'
import { firstShellNotices } from '../../../../shell/office/notices'
import { OfficeShell } from '../../../../shell/office/OfficeShell'
import { restsNow, TEST_MODE_COOKIE, whatIsSaid } from '../../../../shell/office/test-mode-rest'
import { OfficeUnavailable } from '../../../../shell/office/OfficeUnavailable'
import { signInHref } from '../../../(auth)/_auth/auth-model'

/**
 * One company's Office (`/w/<company code>/…`; PLT-003, PLT-161 stable deep links). The company is in the address, so
 * a link from an email opens the right company. The API is asked with `x-factory-company` = the address's company: it
 * answers 403 when that is not an active company of the tenant, or when no live role of the person reaches it (owr-b-42,
 * factory-api authenticator.ts; any role counts, two-factor not yet proved too), and the shell then offers their own. Each
 * route's own check still holds under it: a list keeps only the rows the grants reach (scopeWhere), a record is checked on
 * its own company (can()) — factory-api sessions/owr-b-33-header.pg.vitest.test.ts. Every API call below this layout sends
 * the same header (lib/api).
 */
export default async function CompanyLayout({ children, params }: { children: ReactNode; params: Promise<{ company: string }> }) {
  const { company } = await params
  const code = decodeURIComponent(company)
  const load = await loadOfficeSession(code)
  // Glitch hunt B25: the sign-in returns to the page asked for (`?next=`; src/proxy.ts names it).
  if (load.kind === 'signed_out') redirect(signInHref((await headers()).get(REQUEST_PATH_HEADER)))
  if (load.kind === 'forbidden') {
    const own = await loadOfficeSession()
    const ownCode = own.kind === 'signed_in' ? (own.session.company?.code ?? own.session.companies[0]?.code) : null
    return <OfficeUnavailable code="forbidden" ownCompanyHref={ownCode && ownCode !== code ? `${companyPrefix(ownCode)}/home` : null} />
  }
  if (load.kind !== 'signed_in') return <OfficeUnavailable code={load.code} />
  // The address may name the company by id or in another case: the API's answer is the company's own code.
  const current = load.session.company?.code ?? code
  // B-W2b-05: the site this person last chose here (among the sites their roles reach), so the first paint shows it.
  const person = { tenantId: load.session.tenant.id, userId: load.session.user.id }
  const jar = await cookies()
  const site = recallScope(jar.get(SCOPE_COOKIE)?.value, person, { companies: [current], sites: load.session.sites.map((s) => s.id) })?.site ?? null
  // The strip above every page stands there from the first moment, so nothing under it moves.
  const notices = await firstShellNotices(await serverApi({ company: current }), load.session.company?.id ?? null)
  // It was read in the last week on this device: the page comes without it.
  const testModeRests = notices !== null && restsNow(jar.get(TEST_MODE_COOKIE)?.value, whatIsSaid(person, load.session.company?.id ?? null, notices.testModes), Date.now())
  return (
    <OfficeShell session={load.session} company={current} site={site} notices={notices} testModeRests={testModeRests}>
      {children}
    </OfficeShell>
  )
}
