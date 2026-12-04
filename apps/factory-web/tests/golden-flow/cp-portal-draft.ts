import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { BRAND_ALPHA, BRAND_BETA } from '../../src/lib/testing/two-brands'
import { expectNothingOf } from './_harness/brand-scan'
import { COMPANY, gotoSettled, seen, TENANT, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal, type PortalDesk } from './_harness/two-brands'
import { openBandChat, portalBox } from './_harness/portal-chat' // owb-po-f4b: the draft's own page → its band's Chat → the top bar's Chat panel
import { words } from './_harness/words'

/**
 * F-CP-158 — UI golden flow CP-PORTAL-DRAFT: THE BRAND'S ONE DRAFT ORDER (customer page plan C5, C7; design customer-page 12 §2–§3, §5;
 * picture 22; money wall M-CP-2; brand wall W-CP-1). Runs right after th9-order-page (stages.ts AFTER_STAGES '16-close') or alone on a
 * fresh stack (`--stages cp-portal-draft`): it makes the world it needs — the seeded P1 as Brand Alpha with its portal buyer
 * (two-brands.ts), the brand's Designer invited by the office, Sara Sales named the brand's factory designer (Who looks after). Then,
 * KEYBOARD ONLY (focus and Enter / Space; no pointer on the screens the stage proves; a line's model is the native select's own choice):
 *   1  the Designer starts a new draft — owb-po3 / lm2 (owb-po-f4b): THE NEW ORDER WINDOW over Orders, ONE window like a mail (the
 *      Subject, the ONE lines table, Send to the factory), "Drafts n" in its head (the brand's drafts to continue, the seed's own among
 *      them). "Add a line", reached by Tab, draws an empty row ("Choose the model…") and starts NOTHING (no draft on a click); the
 *      Subject in the Designer's own words is the first input that makes the draft (the address keeps it, `?draft=`); a model on the
 *      row adds the draft's line. It reads no price anywhere (no Your price column, no amount, no currency), and presses Send: the
 *      window says in words that a colleague who may order sends it, and nothing is sent (owr-s2-6 P6: never the greyed held button);
 *   2  the Designer asks the factory designer in the draft's own conversation — its own page `/orders/requests/<id>`, the band's Chat,
 *      the top bar's Chat panel (owb-po6.4), the box "Ask <name>, factory designer": "We asked <name>." — the office's thread of the
 *      draft carries the office-only note that mentions the designer (never shown in the portal);
 *   3  the Buyer opens the same draft in the window (the address keeps it), reads its Your price column, and sends it to the factory:
 *      the office reads the request SENT;
 *   4  every page of the stage shows nothing of Brand Beta (the DOM name scan, brand-scan.ts).
 * Every name and word is made up.
 */

const OR = words('portal-ordering')
const DW = words('order-draft') // owb-po3: the New order window's words (the Subject, Send to the factory, Drafts n, the sent line)
const OL = words('order-lines') // owb-po-f4b: the ONE lines table's words (Add a line, the Model cell, the Your price column)
const PT = words('portal')
const RTP = words('record-thread-partner') // pt-w2 W2.4: the portal box's own words (the partner face's)
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SIGN_IN = words('portal-signin')
const CP = words('chat-panel') // owr-s1-27: "Your order {n}" — the customer's own number of an order, as the portal names it

/** Brand Alpha's Designer (made up): starts and fills drafts, sees no price, never sends. */
const DESIGNER = { name: 'Dora Alfieri', email: 'dora.alfieri.cp158@brand-alpha.example' }
/** The draft's own words (none of them a fixture marker of either brand). */
const DRAFT_START = 'Made-up: team jackets CP-158 with the yellow piping'
const DRAFT_WORDS = `${DRAFT_START} on the collar`
const ASK_WORDS = 'Made-up: can our factory designer check the yellow of the piping?'

/** The keyboard: focus a control and press a key (Enter: a button or a row; Space: a checkbox). */
async function keyOn(control: Locator, key: 'Enter' | 'Space' = 'Enter'): Promise<void> {
  await control.waitFor({ state: 'visible', timeout: 60_000 })
  await control.focus()
  await control.page().keyboard.press(key)
}
/**
 * F-CP-158 follow-up (cp-fx10): Tab from where the page left the focus until `control` holds it — the keyboard's own way to a control
 * (fails when Tab never reaches it).
 */
async function tabTo(control: Locator, most = 80): Promise<void> {
  await control.waitFor({ state: 'visible', timeout: 60_000 })
  for (let press = 0; press < most; press++) {
    await control.page().keyboard.press('Tab')
    if (await control.evaluate((element) => element === document.activeElement)) return
  }
  throw new Error(`Tab never reached ${String(control)} in ${most} presses`)
}
/** Types into a field from the keyboard (focus, then the characters). */
async function typeInto(field: Locator, text: string): Promise<void> {
  await field.waitFor({ state: 'visible', timeout: 60_000 })
  await field.focus()
  await field.page().keyboard.type(text)
}

/** A desktop portal context of its own (English, the company's time zone), traced, closed at the end of the run. */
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
  return { context, page }
}

/** A brand person other than its buyer signs in through the portal's screens (the e-mail, the mailed link, Continue, the first visit). */
async function signInAs(flow: Flow, partyId: string, member: { name: string; email: string }): Promise<PortalDesk> {
  const { context, page } = await portalContext(flow, 'portal-alpha-designer')
  const before = await flow.mailsTo(member.email)
  await gotoSettled(page, `/p/signin?tenant=${TENANT}&company=${COMPANY}&next=${encodeURIComponent(`/p/${BRAND_ALPHA.code}`)}`)
  await page.getByLabel(SIGN_IN('email.label'), { exact: true }).fill(member.email)
  await page.getByRole('button', { name: SIGN_IN('email.submit'), exact: true }).click()
  await expect(page.getByRole('heading', { name: SIGN_IN('code.title') })).toBeVisible({ timeout: 60_000 })
  const link = await flow.linkSentTo(member.email, before)
  await gotoSettled(page, link.url.replace(/^https?:\/\/[^/]+/, flow.web))
  await page.getByRole('button', { name: SIGN_IN('link.continue'), exact: true }).click({ timeout: 60_000 })
  const accept = page.getByRole('checkbox', { name: new RegExp(`^${SIGN_IN('first.accept', { company: '__' }).split('__')[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })
  const home = new RegExp(`/p/${BRAND_ALPHA.code}(/|$|\\?)`)
  let due = false
  await expect(async () => {
    due = await accept.isVisible()
    expect(due || home.test(page.url()), 'the first visit or the portal').toBe(true)
  }).toPass({ timeout: 60_000 })
  if (due) {
    const name = page.getByLabel(SIGN_IN('first.name'), { exact: true })
    if ((await name.inputValue()).trim() === '') await name.fill(member.name)
    await accept.check()
    await page.getByRole('button', { name: SIGN_IN('first.submit'), exact: true }).click()
  }
  await page.waitForURL(home, { timeout: 120_000 })
  return { brand: BRAND_ALPHA, partyId, code: BRAND_ALPHA.code, context, page, go: async (path) => void (await gotoSettled(page, `/p/${BRAND_ALPHA.code}${path}`)) }
}

/** The New order window (the DS Modal of the window shell) that holds the Subject. */
const windowOf = (page: Page): Locator => page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: DW('mail.subject'), exact: true }) })
/** The window's ONE act: "Send to the factory". */
const sendOf = (page: Page): Locator => windowOf(page).getByRole('button', { name: DW('window.send'), exact: true })

export default defineStage({
  proves:
    'the brand’s one draft order, keyboard only: its Designer starts it in its own words and reads no price, presses Send and reads who sends it, asks the factory designer in the draft’s conversation (the office-only note mentions the designer); its Buyer opens the same draft and sends it; nothing of Brand Beta on any page',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const alphaId = await flow.seedId('party:P1')
    const designerOfOffice = await flow.person('sales')

    const set = await flow.step('set-up: P1 as Brand Alpha with its buyer; its Designer invited; Sara Sales named the brand’s factory designer', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      const tab = await flow.read(sales.page, `/partners/${alphaId}`)
      const known = JSON.stringify(tab).toLowerCase().includes(DESIGNER.email)
      if (!known) {
        await flow.write(sales.page, 'POST', '/auth/office/step-up', { code: await flow.code(sales.person) })
        await flow.write(sales.page, 'POST', `/partners/${alphaId}/people`, { email: DESIGNER.email, displayName: DESIGNER.name, locale: 'en', roleKey: 'customer-designer', capabilities: ['comment', 'upload'], companyId: flow.companyId })
      }
      const slot = (await flow.read(sales.page, `/partners/${alphaId}/factory-designer`)).factoryDesigner
      const named = (await flow.write(sales.page, 'PUT', `/partners/${alphaId}/factory-designer`, { designerId: designerOfOffice.id, backupId: null, version: slot.version })).factoryDesigner
      return { designerName: named.designer.name as string }
    })

    const designer = await signInAs(flow, alphaId, DESIGNER)
    // F-CP-158 follow-up (cp-fx10): the brand's drafts as the office lists them (design 12 §3: per customer).
    const draftsOfAlpha = async () => ((await flow.read(sales.page, `/sales/order-requests?status=DRAFT&partyId=${alphaId}`)).requests as { id: string }[]).map((row) => row.id)
    const draftId = await flow.step('1 · the Designer starts the draft in its own words (keyboard only) and reads no price; Send says who sends it', async () => {
      const { page } = designer
      // owb-po-f4b (owb-po3 / lm2): the New order WINDOW over Orders — the Subject, the ONE lines table, Send. Nothing is saved until the
      // first input (NewOrderPage od-w1.2 R1): a keyboard user Tabs to "Add a line", Enter draws an empty row ("Choose the model…") and
      // starts NO draft; the Subject's words make a NEW draft (they save after a short pause: the address keeps it).
      const before = await draftsOfAlpha()
      await designer.go('/orders/new')
      const subject = page.getByRole('textbox', { name: DW('mail.subject'), exact: true })
      await seen(subject, 60_000)
      const win = windowOf(page)
      // The brand's drafts to continue: "Drafts n" in the window's head (the seed's own among them, never deleted).
      if (before.length > 0) await seen(win.getByRole('button', { name: new RegExp(`^${escape(DW('window.drafts', { n: '§' })).replace('§', '\\d+')}$`) }), 60_000)
      const add = win.getByRole('button', { name: OL('add'), exact: true })
      await tabTo(add)
      await page.keyboard.press('Enter')
      const model = win.getByLabel(OL('model.aria', { seq: 1 }), { exact: true })
      await expect(model, '"Add a line" draws one empty row').toHaveCount(1, { timeout: 60_000 })
      await page.waitForTimeout(1_500) // a draft made on the click would be there by now
      expect(page.url(), '"Add a line" alone starts no draft').not.toMatch(/[?&]draft=/)
      expect(await draftsOfAlpha(), '"Add a line" alone starts no draft').toEqual(before)
      await tabTo(subject)
      await page.keyboard.type(DRAFT_WORDS) // the first input: it makes the draft
      await expect(page).toHaveURL(/[?&]draft=[0-9a-f-]{36}/, { timeout: 60_000 })
      const id = new URL(page.url()).searchParams.get('draft')!
      await expect(subject).toHaveValue(DRAFT_WORDS)
      // F-CP-158 follow-up (cp-fx10): a new draft beside the ones there were; those stay.
      expect(before, 'the first input starts a new draft').not.toContain(id)
      await expect.poll(draftsOfAlpha, { timeout: 60_000 }).toEqual(expect.arrayContaining([...before, id]))
      // The draft's line: a model on the empty row (the native select's own choice, no pointer) writes it.
      await model.selectOption({ index: 1 })
      await expect(win.locator('.fw-ol-row[id^="line-"]:not(#line-new)'), 'the row became the draft’s line').toHaveCount(1, { timeout: 60_000 })
      // M-CP-2: no price anywhere — no Your price column, no amount, no currency in the window.
      const send = sendOf(page)
      await seen(send, 60_000)
      await expect(win.getByRole('columnheader', { name: OL('col.price'), exact: true })).toHaveCount(0)
      expect(await win.innerText(), 'no money on the Designer’s draft').not.toMatch(/€|\bEUR\b/)
      // owr-s2-6 (P6; plan.md wins over R5 — moved on purpose, was "Send held, aria-disabled"): Send is PRESSABLE for one who may not
      // order; the press says who sends it in the window's line ("Only a colleague who may order sends it: …", or "ask your admin"),
      // and nothing is sent — never the greyed held button, never by a cell.
      await expect(send).not.toHaveAttribute('aria-disabled', 'true', { timeout: 60_000 })
      await keyOn(send)
      const saidPrefix = OR('draftPage.sendHeldNone').split(':')[0]!
      await seen(win.getByText(new RegExp(`^${escape(saidPrefix)}`)).first(), 60_000)
      expect(((await flow.read(sales.page, `/sales/order-requests/${id}`)).request as { status: string }).status, 'the Designer’s press sends nothing').toBe('DRAFT')
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s Designer: the draft')
      await flow.shot(page, 'cp-draft-designer')
      return id
    })

    await flow.step('2 · the Designer asks the factory designer in the draft’s conversation: "We asked <name>." — the office-only note mentions the designer', async () => {
      const { page } = designer
      // owb-po-f4b: the draft's own page; its band's Chat opens the draft's conversation in the top bar's Chat panel (owb-po6.4).
      await designer.go(`/orders/requests/${draftId}`)
      const thread = await openBandChat(page, 'keyboard')
      await typeInto(portalBox(thread), ASK_WORDS) // owr-s1-26: its role settled by openBandChat
      const ask = thread.getByRole('checkbox', { name: PT('thread.designer.ask', { name: set.designerName }) })
      await keyOn(ask, 'Space')
      await expect(ask).toBeChecked()
      await keyOn(thread.getByRole('button', { name: RTP('send'), exact: true }))
      await seen(page.getByText(PT('thread.designer.asked', { name: set.designerName })).first(), 60_000)
      await seen(thread.getByText(ASK_WORDS).first(), 60_000)
      await flow.settle()
      // The office reads the office-only note that mentions its designer; the portal never shows it.
      const office = JSON.stringify(await flow.read(sales.page, `/threads/PortalOrderRequest/${draftId}`))
      expect(office).toContain('asks the factory designer')
      expect(await page.locator('body').innerText()).not.toContain('asks the factory designer')
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s Designer: the draft’s conversation')
      await flow.shot(page, 'cp-draft-designer-asked')
    })

    await flow.step('3 · the Buyer opens the same draft (keyboard only), reads its Your price column, and sends it to the factory', async () => {
      const buyer = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      const { page } = buyer
      await buyer.go(`/orders/new?draft=${draftId}`)
      // owb-po-f4b: the same window on the same draft — its Subject holds the Designer's words whole.
      const subject = page.getByRole('textbox', { name: DW('mail.subject'), exact: true })
      await expect(subject).toHaveValue(DRAFT_WORDS, { timeout: 60_000 })
      const win = windowOf(page)
      // The Buyer's own "Your price" (a price holder's): the lines table's column.
      await seen(win.getByRole('columnheader', { name: OL('col.price'), exact: true }), 60_000)
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s Buyer: the draft')
      const send = sendOf(page)
      await expect(send, 'the Buyer may send it').not.toHaveAttribute('aria-disabled', 'true', { timeout: 60_000 })
      await keyOn(send)
      await expect.poll(async () => ((await flow.read(sales.page, `/sales/order-requests/${draftId}`)).request as { status: string }).status, { timeout: 60_000 }).toBe('SENT')
      // The window stays and says so. owr-s1-27: a SENT request has its own "Your order n" (owr-s2-22, given at Send), and the window's
      // heading names it — "Your order 12 is with the factory." (window.sentLineNumbered), never the office's number.
      const yourOrder = escape(CP('order.portalTitle', { n: '§' })).replace('§', '\\d+')
      await seen(page.getByRole('heading', { name: new RegExp(`^${escape(DW('window.sentLineNumbered', { number: '§' })).replace('§', yourOrder)}$`) }).first(), 60_000)
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s Buyer: the sent draft')
      await flow.shot(page, 'cp-draft-sent')
      await flow.settle()
    })
  },
})
