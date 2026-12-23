import { expect, type BrowserContext, type Page } from '@playwright/test'
import type { BrandFixture } from '../../../src/lib/testing/two-brands'
import { COMPANY, gotoSettled, TENANT, type Desk, type Flow } from './flow'
import { words } from './words'

/**
 * B-TH-227 — TWO CUSTOMERS IN THEIR PORTALS for the browser golden flows of the threads plan (TH-1b and after; the screens' twin
 * of the API's golden-flow/portal/testing/two-brands.ts setUpBrand). An office person makes a seeded customer into one of the two
 * made-up brands of src/lib/testing/two-brands.ts THROUGH THE ROUTES (its names, code and the customer and brand roles, the
 * fixture's contact and address, its portal opened, its portal person invited as the customer's buyer — who sends requests —
 * with the comment capability), then that person signs in THROUGH THE PORTAL'S SCREENS in a browser context of their own: the
 * work e-mail on Sign in, the sign-in link the FAKE mailbox holds, Continue, and the first visit (name, the portal terms ticked,
 * "Go to my portal"). Every name and address is made up (`example.com`-style addresses of the fixture).
 */

const SIGN_IN = words('portal-signin')

/** The portal roles the customer's portal offers (the API golden flow's list). */
const OFFERED = ['customer-buyer', 'customer-viewer', 'customer-finance', 'customer-quality', 'customer-designer', 'customer-admin']

export interface PortalDesk {
  readonly brand: BrandFixture
  readonly partyId: string
  /** The party's code: its portal lives at `/p/<code>`. */
  readonly code: string
  readonly context: BrowserContext
  readonly page: Page
  /** Opens a page of the customer's portal: `/p/<code><path>`. */
  go(path: string): Promise<void>
}

/** A fresh office step-up (the next authenticator code) before a signing act of the set-up. */
async function steppedUp(flow: Flow, office: Desk): Promise<void> {
  await flow.write(office.page, 'POST', '/auth/office/step-up', { code: await flow.code(office.person) })
}

/** The office makes the seeded party into `brand` with its portal open and its buyer invited (writes outside the screens). */
export async function setUpBrand(flow: Flow, office: Desk, brand: BrandFixture, partyId: string): Promise<void> {
  const { page } = office
  const party = (await flow.read(page, `/parties/${partyId}`)).party
  await flow.write(page, 'PATCH', `/parties/${partyId}`, { version: party.version, legalName: brand.legalName, tradeName: brand.tradeName, code: brand.code, roles: ['CUSTOMER', 'BRAND'] })
  await flow.write(page, 'POST', `/parties/${partyId}/contacts`, { name: brand.contact.name, email: brand.contact.email, roles: ['ORDERS', 'INVOICES'] }, 201)
  await flow.write(page, 'POST', `/parties/${partyId}/addresses`, { kinds: ['BILL_TO', 'SHIP_TO'], name: brand.legalName, ...brand.address }, 201)
  const tab = await flow.read(page, `/partners/${partyId}`)
  await steppedUp(flow, office)
  await flow.write(page, 'POST', `/partners/${partyId}/settings`, { portalOn: true, version: tab.settings?.version ?? 0, allowedRoleKeys: OFFERED })
  await steppedUp(flow, office)
  await flow.write(page, 'POST', `/partners/${partyId}/people`, { email: brand.portalPerson.email, displayName: brand.portalPerson.name, locale: 'en', roleKey: 'customer-buyer', capabilities: ['comment'], companyId: flow.companyId })
}

// ---- B-TH-284 / B-TH-247 / B-TH-254 (UI golden flows TH-7, TH-4, TH-5): each stage runs alone on a fresh stack (`--stages th7-files`)
// or after another stage of the same run (th1b-request made the two brands already): the set-up runs once per party.
/** setUpBrand unless the party is that brand already (its code): a later stage of the run, or a kept stack, reuses it. */
export async function ensureBrand(flow: Flow, office: Desk, brand: BrandFixture, partyId: string): Promise<void> {
  const party = (await flow.read(office.page, `/parties/${partyId}`)).party as { code?: string }
  if (party.code === brand.code) return
  await setUpBrand(flow, office, brand, partyId)
}
// ---- end B-TH-284 / B-TH-247 / B-TH-254

/** A desktop browser context of the portal (English, the company's time zone), traced, closed at the end of the run. */
async function portalContext(flow: Flow, name: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await flow.browser.newContext({ baseURL: flow.web, viewport: { width: 1440, height: 900 }, locale: 'en-GB', timezoneId: 'Europe/Rome', colorScheme: 'light' })
  await context.addCookies([{ name: 'factory_locale', value: 'en', url: flow.web }])
  await context.tracing.start({ screenshots: true, snapshots: true, title: name })
  flow.onClose(async () => {
    await context.tracing.stop({ path: `${flow.out}/traces/${name}.zip` }).catch(() => {})
    await context.close().catch(() => {})
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => flow.problems.push(`${flow.stage} ${name}: page error: ${error.message}`))
  // A word list read before it came (lib/i18n/word-lists.browser.ts): a person would see a key.
  page.on('console', (message) => message.text().startsWith('words: ') && flow.problems.push(`${flow.stage} ${name}: ${message.text()}`))
  return { context, page }
}

// ---- End check (fix-browser-1): ONE portal sign-in per person per run. The server sends one new code a minute per address and
// answers three sign-in requests per address in ten minutes (the abuse guard), and the first visit comes once per version of the
// terms — so TH-1b, TH-7, TH-4, TH-5 and TH-6 cannot each sign the same buyer in again in one run. The first stage of the run that
// needs the person signs in through the screens; a later stage goes on in that browser (the session: 30 minutes idle, 12 hours),
// and signs in again only when the session ended.
const signedIn = new WeakMap<Flow, Map<string, PortalDesk>>()

/** The brand's portal person signs in through the portal's screens: e-mail → the mailed link → Continue → the first visit. */
export async function signInToPortal(flow: Flow, brand: BrandFixture, partyId: string): Promise<PortalDesk> {
  const key = `${brand.portalPerson.email}|${partyId}`
  const known = signedIn.get(flow)?.get(key)
  if (known) {
    await known.go('')
    if (new URL(known.page.url()).pathname.startsWith(`/p/${brand.code}`)) return known
  }
  const desk = await signInThroughScreens(flow, brand, partyId, known ? '-again' : '')
  if (!signedIn.has(flow)) signedIn.set(flow, new Map())
  signedIn.get(flow)!.set(key, desk)
  return desk
}
// ---- end fix-browser-1

async function signInThroughScreens(flow: Flow, brand: BrandFixture, partyId: string, suffix: string): Promise<PortalDesk> {
  const { context, page } = await portalContext(flow, `portal-${brand.key}${suffix}`)
  const email = brand.portalPerson.email
  const before = await flow.mailsTo(email)
  await gotoSettled(page, `/p/signin?tenant=${TENANT}&company=${COMPANY}&next=${encodeURIComponent(`/p/${brand.code}`)}`)
  await page.getByLabel(SIGN_IN('email.label'), { exact: true }).fill(email)
  await page.getByRole('button', { name: SIGN_IN('email.submit'), exact: true }).click()
  await expect(page.getByRole('heading', { name: SIGN_IN('code.title') })).toBeVisible({ timeout: 60_000 })
  // The mail holds a link and a code; the link opens the page that signs in only on Continue.
  const link = await flow.linkSentTo(email, before)
  await gotoSettled(page, link.url.replace(/^https?:\/\/[^/]+/, flow.web))
  await page.getByRole('button', { name: SIGN_IN('link.continue'), exact: true }).click({ timeout: 60_000 })
  // The first visit: the name (prefilled from the invitation), the summaries, the portal terms ticked. It comes once per version of
  // the terms: a person who made it already (a run attached to a kept stack, a session that ended) lands in the portal at once.
  const accept = page.getByRole('checkbox', { name: new RegExp(`^${SIGN_IN('first.accept', { company: '__' }).split('__')[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })
  const home = new RegExp(`/p/${brand.code}(/|$|\\?)`)
  let due = false
  await expect(async () => {
    due = await accept.isVisible()
    expect(due || home.test(page.url()), 'the first visit or the portal').toBe(true)
  }).toPass({ timeout: 60_000 })
  if (due) {
    const name = page.getByLabel(SIGN_IN('first.name'), { exact: true })
    if ((await name.inputValue()).trim() === '') await name.fill(brand.portalPerson.name)
    await accept.check()
    await page.getByRole('button', { name: SIGN_IN('first.submit'), exact: true }).click()
  }
  await page.waitForURL(home, { timeout: 120_000 })
  return { brand, partyId, code: brand.code, context, page, go: async (path) => void (await gotoSettled(page, `/p/${brand.code}${path}`)) }
}
