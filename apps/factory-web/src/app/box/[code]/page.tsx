import type { ReactNode } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { BoxPage, BoxUnavailable } from '../../../box/BoxPage'
import { boxHref, officeBoxData, portalBoxData, qrPortal, scannedBoxHref, signInDoor, type BoxPageData } from '../../../box/model'
import { BoxNotFoundView, BoxSignInView } from '../../../box/view/BoxPageView'
import { brandingTokensOf } from '../../../lib/api/branding'
import { isApiError } from '../../../lib/api/errors'
import { serverApi } from '../../../lib/api/server'
import { fetchOfficeBox, fetchPortalBox } from '../../../lib/box-receipt/api'
import { BOX_NS, boxCodeOfSegment } from '../../../lib/box-receipt/model'
import { pickLocale, type Locale } from '../../../lib/i18n/locales'
import { messagesFor, type Reader } from '../../../lib/i18n/messages'
import { pageTitle } from '../../../lib/i18n/page-title'
import { I18nProvider, ReaderProvider } from '../../../lib/i18n/provider'
import { requestLocale } from '../../../lib/i18n/server'
import { landingCompany, SCOPE_COOKIE } from '../../../lib/session/scope-memory'
import { loadOfficeSession } from '../../../lib/session/server'
import { localeOfPerson, signInHref as portalSignInHref } from '../../../portal/shell/model'
import { loadPortalBranding, loadPortalSession, portalServerApi } from '../../../portal/shell/server'
import { addressFromCookie, PORTAL_ADDRESS_COOKIE } from '../../../portal/signin/model'
import { signInHref as officeSignInHref, TENANT_COOKIE } from '../../(auth)/_auth/auth-model'
import { knownTimeZone } from '../../../lib/i18n/clock'

export const generateMetadata = pageTitle('titles:box')

type Search = Promise<Record<string, string | string[] | undefined>>

/**
 * `/box/<shipment number>-<box number>` — what the QR on a box's label opens. The office session is asked first, then the portal's (a
 * person may hold both): each API answers only the boxes its person may see, and a wrong code and somebody else's box are the same
 * "Not found". Signed out: the sign-in this device knows (the portal's or the office's), else the portal the QR names (`?p=`), else the
 * choice of the two, and back here. Nothing of it depends on the box, so nobody learns whether it exists. Signed in to the portal and
 * come by the QR (`?p=`), the scan says "Received" by itself (box/BoxPage.tsx).
 */
export default async function BoxCodePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Search }) {
  // Next hands the address's part as it was sent (encoded): decoded once, here.
  const code = boxCodeOfSegment((await params).code)
  const { company, p } = await searchParams
  const jar = await cookies()
  if (code === null) return page(await requestLocale(), 'office', <BoxNotFoundView />)
  // The label's own mark (`?p=`): the person came by the QR on the box. It goes through the sign-in, and nowhere else.
  const named = qrPortal(p)
  const path = named ? scannedBoxHref(code, named) : boxHref(code)

  const office = await loadOfficeSession()
  if (office.kind === 'signed_in') {
    const { session } = office
    const locale = pickLocale({ person: session.user.locale })
    const scope = landingCompany(jar.get(SCOPE_COOKIE)?.value, { tenantId: session.tenant.id, userId: session.user.id }, session.company?.code ?? null, session.companies.map((entry) => entry.code))
    const found = await foundOr(async () => {
      const read = await fetchOfficeBox(await serverApi({ company: scope }), code, typeof company === 'string' ? company : null)
      return officeBoxData(code, read, zoneOf(session.companies.find((entry) => entry.code === read.company.code)))
    })
    if (found === 'unavailable') return page(locale, 'office', <BoxUnavailable />)
    if (found) return page(locale, 'office', <BoxPage data={found} />)
  }

  const portal = await loadPortalSession()
  if (portal.kind === 'signed_in') {
    const { me } = portal
    // The first visit's terms come first, on the portal's sign-in page.
    if (me.termsDue && office.kind !== 'signed_in') redirect(portalSignInHref(path))
    const locale = localeOfPerson(me.user.locale)
    const branding = await loadPortalBranding(me.company.id)
    const brandingTokens = branding ? brandingTokensOf(branding, 'portal') : { name: me.company.name }
    const found = me.termsDue ? null : await foundOr(async () => portalBoxData(code, await fetchPortalBox(await portalServerApi(), code), me.party.code, named !== null, brandingTokens, zoneOf(me.company)))
    if (found === 'unavailable') return page(locale, 'outside', <BoxUnavailable />)
    if (found) return page(locale, 'outside', <BoxPage data={found} />)
    return page(locale, 'outside', <BoxNotFoundView customer />)
  }
  if (office.kind === 'signed_in') return page(pickLocale({ person: office.session.user.locale }), 'office', <BoxNotFoundView />)

  const locale = await requestLocale()
  if (office.kind === 'unavailable' || portal.kind === 'unavailable') return page(locale, 'office', <BoxUnavailable />)
  // An office session that opens nothing here: a sign-in would only bring the person back.
  if (office.kind === 'forbidden') return page(locale, 'office', <BoxNotFoundView />)
  const known = addressFromCookie(jar.get(PORTAL_ADDRESS_COOKIE)?.value) !== null
  const portalHref = named || known ? portalSignInHref(path, null, named) : null
  const door = signInDoor({ portal: known, office: jar.has(TENANT_COOKIE), qr: named !== null })
  if (door === 'portal' && portalHref) redirect(portalHref)
  if (door === 'office') redirect(officeSignInHref(path))
  return page(locale, 'outside', <BoxSignInView portalHref={portalHref} officeHref={officeSignInHref(path)} />)
}

const page = (locale: Locale, reader: Reader, children: ReactNode): ReactNode => (
  <ReaderProvider reader={reader}>
    <I18nProvider locale={locale} messages={messagesFor(locale, ['shell', BOX_NS])}>
      {children}
    </I18nProvider>
  </ReaderProvider>
)

const zoneOf = (company: { readonly timeZone?: string | undefined } | null | undefined): string | undefined => (knownTimeZone(company?.timeZone) ? company.timeZone : undefined)

/** The box, null when this person has none with the code (404, no right to see shipments, a code of another shape), or that the API is away. */
async function foundOr(read: () => Promise<BoxPageData>): Promise<BoxPageData | 'unavailable' | null> {
  try {
    return await read()
  } catch (error) {
    if (!isApiError(error)) throw error
    return ['not_found', 'forbidden', 'step_up', 'invalid', 'signed_out'].includes(error.kind) ? null : 'unavailable'
  }
}
