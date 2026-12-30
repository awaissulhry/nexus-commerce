import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { BRAND_ALPHA, BRAND_BETA } from '../../src/lib/testing/two-brands'
import { expectNothingOf } from './_harness/brand-scan'
import { COMPANY, gotoSettled, seen, TENANT, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal, type PortalDesk } from './_harness/two-brands'
import { openBandChat, portalBox } from './_harness/portal-chat' // owb-po-f4b: the draft's own page → its band's Chat → the top bar's Chat panel
import { expectNoMoney, gridCell, linesGrid, wholeGrid } from './_harness/lines-grid' // session 2: THE lines grid in the window
import { words } from './_harness/words'

/**
 * F-CP-158 — UI golden flow CP-PORTAL-DRAFT: THE BRAND'S ONE DRAFT ORDER (customer page plan C5, C7; design customer-page 12 §2–§3, §5;
 * picture 22; money wall M-CP-2; brand wall W-CP-1). Runs right after th9-order-page (stages.ts AFTER_STAGES '16-close') or alone on a
 * fresh stack (`--stages cp-portal-draft`): it makes the world it needs — the seeded P1 as Brand Alpha with its portal buyer
 * (two-brands.ts), the brand's Designer invited by the office, Sara Sales named the brand's factory designer (Who looks after). Then,
 * KEYBOARD ONLY (focus and Enter / Space / Tab; no pointer on the screens the stage proves; a row's product is picked in its cell's list
 * by the keys):
 *   1  the Designer starts a new draft — owb-po3 / lm2 (owb-po-f4b; session 2: THE lines grid, lib/lines-grid): THE NEW ORDER WINDOW over
 *      Orders, ONE window like a mail (the Subject, the lines grid, Send to the factory), "Drafts n" in its head (the brand's drafts to
 *      continue, the seed's own among them). The grid's "Add lines", reached by Tab, draws more empty rows (its foot counts them) and starts
 *      NOTHING (no draft on a press); the Subject in the Designer's own words is the first input that makes the draft (the address keeps
 *      it, `?draft=`); a product on an empty row (its Product cell: Enter opens the list, Enter takes the first product) makes the draft's
 *      line (the server reads one line of that product; the row shows it). It reads no price anywhere (no price column in the whole grid,
 *      no amount, no currency), and presses Send: the window says in words that a colleague who may order sends it, and nothing is sent
 *      (owr-s2-6 P6: never the greyed held button);
 *   2  the Designer asks the factory designer in the draft's own conversation — its own page `/orders/requests/<id>`, the band's Chat,
 *      the top bar's Chat panel (owb-po6.4), the box "Ask <name>, factory designer": "We asked <name>." — the office's thread of the
 *      draft carries the office-only note that mentions the designer (never shown in the portal);
 *   3  the Buyer opens the same draft in the window (the address keeps it), reads the grid's Your price column, and sends it to the factory:
 *      the office reads the request SENT;
 *   4  every page of the stage shows nothing of Brand Beta (the DOM name scan, brand-scan.ts).
 * Every name and word is made up.
 */

const OR = words('portal-ordering')
const DW = words('order-draft') // owb-po3: the New order window's words (the Subject, Send to the factory, Drafts n, the sent line)
const LG = words('lines-grid') // session 2: THE lines grid's words (Add lines, its foot, the Product list, the Your price column)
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
/** What the office's note of the ask says (factory-domain threads/designer: never the customer's own words). */
const ASKED_NOTE = 'asks for help with the graphics'

/** The keyboard: focus a control and press a key (Enter: a button or a row; Space: a checkbox). */
async function keyOn(control: Locator, key: 'Enter' | 'Space' = 'Enter'): Promise<void> {
  await control.waitFor({ state: 'visible', timeout: 60_000 })
  await control.focus()
  await control.page().keyboard.press(key)
}
/**
 * F-CP-158 follow-up (cp-fx10): Tab from where the page left the focus until `control` holds it — the keyboard's own way to a control
 * (fails when Tab never reaches it). `key`: Shift+Tab goes back.
 */
async function tabTo(control: Locator, most = 80, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  await control.waitFor({ state: 'visible', timeout: 60_000 })
  for (let press = 0; press < most; press++) {
    await control.page().keyboard.press(key)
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

/** How many rows the lines grid's foot counts while every row is empty ("6 empty rows · one size per row …"); null: it says another thing. */
async function emptyRowsSaid(grid: Locator): Promise<number | null> {
  const said = (await grid.locator('.fw-lg-foot').first().innerText()).trim()
  const one = escape(LG('foot.draftEmpty', { count: 1 })).replace('1', '(\\d+)')
  const other = escape(LG('foot.draftEmpty', { count: '§' })).replace('§', '(\\d+)')
  const found = new RegExp(`^(?:${one}|${other})$`).exec(said)
  return found ? Number(found[1] ?? found[2]) : null
}

/** The New order window (the DS Modal of the window shell) that holds the Subject. */
const windowOf = (page: Page): Locator => page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: DW('mail.subject'), exact: true }) })
/** The window's ONE act: "Send to the factory". */
const sendOf = (page: Page): Locator => windowOf(page).getByRole('button', { name: DW('window.send'), exact: true })

export default defineStage({
  proves:
    'the brand’s one draft order, keyboard only: its Designer starts it in its own words and reads no price, asks by name who may send it, asks the factory designer in the draft’s conversation (the office-only note mentions the designer); its Buyer opens the same draft and sends it; nothing of Brand Beta on any page',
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
      // owb-po-f4b (owb-po3 / lm2; session 2: THE lines grid): the New order WINDOW over Orders — the Subject, the lines grid, Send. Nothing
      // is saved until the first input (NewOrderPage od-w1.2 R1): a keyboard user Tabs to the grid's "Add lines", Enter draws more empty
      // rows (the grid's foot counts them) and starts NO draft; the Subject's words make a NEW draft (they save after a short pause: the
      // address keeps it).
      const before = await draftsOfAlpha()
      await designer.go('/orders/new')
      const subject = page.getByRole('textbox', { name: DW('mail.subject'), exact: true })
      await seen(subject, 60_000)
      const win = windowOf(page)
      const grid = linesGrid(win)
      // The brand's drafts to continue: "Drafts n" in the window's head (the seed's own among them, never deleted).
      if (before.length > 0) await seen(win.getByRole('button', { name: new RegExp(`^${escape(DW('window.drafts', { n: '§' })).replace('§', '\\d+')}$`) }), 60_000)
      const add = grid.getByRole('button', { name: LG('bar.addLines'), exact: true })
      await seen(add, 60_000)
      await expect.poll(async () => emptyRowsSaid(grid), { timeout: 60_000, message: 'the grid’s foot counts its empty rows' }).not.toBeNull()
      const emptyBefore = (await emptyRowsSaid(grid))!
      // The window opens inside the first row's product list. Who only passes with Tab chooses nothing: its one press is a few Tabs away, and forty of
      // them make no draft and no line. From the first moment that press says what it does for a Designer: they ask, by name, who may send.
      await tabTo(win.getByRole('button', { name: OR('draftPage.askSend', { names: BRAND_ALPHA.portalPerson.name }), exact: true }), 12)
      await expect(sendOf(page), 'never "Send to the factory" for who may not send').toHaveCount(0)
      for (let press = 0; press < 40; press += 1) await page.keyboard.press('Tab')
      await page.waitForTimeout(1_500) // a draft made on a press would be there by now
      expect(await emptyRowsSaid(grid), 'Tab alone takes no product: every row is still empty').toBe(emptyBefore)
      expect(page.url(), 'Tab alone starts no draft').not.toMatch(/[?&]draft=/)
      expect(await draftsOfAlpha(), 'Tab alone starts no draft').toEqual(before)
      await tabTo(add)
      await page.keyboard.press('Enter')
      await expect.poll(async () => emptyRowsSaid(grid), { timeout: 60_000, message: '"Add lines" draws more empty rows' }).toBeGreaterThan(emptyBefore)
      await page.waitForTimeout(1_500) // a draft made on the press would be there by now
      expect(page.url(), '"Add lines" alone starts no draft').not.toMatch(/[?&]draft=/)
      expect(await draftsOfAlpha(), '"Add lines" alone starts no draft').toEqual(before)
      await tabTo(subject, 80, 'Shift+Tab') // back from the grid's bar to the mail part
      await page.keyboard.type(DRAFT_WORDS) // the first input: it makes the draft
      await expect(page).toHaveURL(/[?&]draft=[0-9a-f-]{36}/, { timeout: 60_000 })
      const id = new URL(page.url()).searchParams.get('draft')!
      await expect(subject).toHaveValue(DRAFT_WORDS)
      // F-CP-158 follow-up (cp-fx10): a new draft beside the ones there were; those stay.
      expect(before, 'the first input starts a new draft').not.toContain(id)
      await expect.poll(draftsOfAlpha, { timeout: 60_000 }).toEqual(expect.arrayContaining([...before, id]))
      // The draft's line: a product on an empty row, by the keys — the row's Product cell holds the focus, Enter opens its list (a search on
      // top), ↓ marks the first product and Enter takes it. That is the row's first write: it makes the row the draft's line.
      const emptyCell = grid.locator('.ag-row.is-empty .ag-cell[col-id="product"]').first()
      await seen(emptyCell, 60_000)
      const rowKey = await emptyCell.evaluate((cell) => cell.closest('.ag-row')?.getAttribute('row-id') ?? '')
      expect(rowKey, 'an empty row of the grid (its own key)').not.toBe('')
      await gridCell(grid, rowKey, 'product').focus()
      await page.keyboard.press('Enter')
      const list = page.getByRole('listbox', { name: LG('col.product'), exact: true })
      await seen(list, 30_000)
      await expect(list.getByRole('option').first(), 'the list offers a product first (never New… or Other)').not.toHaveText(new RegExp(`^(?:${escape(LG('list.new'))}|${escape(LG('list.other'))})`), { timeout: 30_000 })
      // Nothing is typed and no row is marked: Enter picks for nobody. The arrow marks the first one, and that is the one Enter takes.
      await page.keyboard.press('Enter')
      await expect(list).toHaveCount(0, { timeout: 30_000 })
      expect(((await flow.read(sales.page, `/sales/order-requests/${id}/draft`)).request as { lines: unknown[] }).lines, 'Enter alone took no product').toEqual([])
      await gridCell(grid, rowKey, 'product').focus()
      await page.keyboard.press('Enter')
      await seen(list, 30_000)
      await page.keyboard.press('ArrowDown')
      await expect(list.getByRole('option').first(), 'the arrow marks the first product').toHaveClass(/(^| )active( |$)/)
      await page.keyboard.press('Enter')
      await expect(list, 'Enter took the product and closed the list').toHaveCount(0, { timeout: 30_000 })
      // The row became the draft's line: the server reads ONE line, of a product, and ONE row of the grid shows that product (the row's
      // `is-empty` class is AG Grid's mark from when the row was first drawn, so the product in the cell is what is read).
      type DraftLine = { id: string; key?: string | null; style?: { name?: string; code?: string } | null }
      const linesOfDraft = async (): Promise<DraftLine[]> => {
        const request = (await flow.read(sales.page, `/sales/order-requests/${id}/draft`)).request as { lines: DraftLine[]; customLines?: DraftLine[] }
        return [...request.lines, ...(request.customLines ?? [])]
      }
      await expect.poll(async () => (await linesOfDraft()).length, { timeout: 60_000, message: 'the row became the draft’s ONE line' }).toBe(1)
      const [line] = await linesOfDraft()
      const product = String(line!.style?.name ?? '').trim() || String(line!.style?.code ?? '')
      expect(product, 'the draft’s line holds the product picked').not.toBe('')
      const rowsOfProduct = async (): Promise<string[]> => [...new Set(await grid.locator('.ag-row[row-id]').filter({ has: grid.page().locator('.ag-cell[col-id="product"]', { hasText: product }) }).evaluateAll((rows) => rows.map((row) => row.getAttribute('row-id') ?? '')))]
      await expect.poll(rowsOfProduct, { timeout: 60_000, message: 'ONE row of the grid shows the draft’s line' }).toHaveLength(1)
      // M-CP-2: no price anywhere — no price column in the whole grid (to its right edge), no Your price header, no amount, no currency in
      // the window.
      // Who fills an order and may not send it asks who may, by name: "Send to the factory" is not there for them.
      const ask = win.getByRole('button', { name: OR('draftPage.askSend', { names: BRAND_ALPHA.portalPerson.name }), exact: true })
      await seen(ask, 60_000)
      await expect(sendOf(page)).toHaveCount(0)
      await expectNoMoney(grid, 'Brand Alpha’s Designer')
      await expect(grid.getByRole('columnheader', { name: LG('col.yourPrice') })).toHaveCount(0)
      expect(await win.innerText(), 'no money on the Designer’s draft').not.toMatch(/€|\bEUR\b/)
      // The press tells her, and nothing goes to the factory; pressed again, it says that she has it already, and she is told once.
      await expect(ask).not.toHaveAttribute('aria-disabled', 'true', { timeout: 60_000 })
      await keyOn(ask)
      await seen(win.getByText(OR('draftPage.asked', { names: BRAND_ALPHA.portalPerson.name }), { exact: true }).first(), 60_000)
      await keyOn(ask)
      await seen(win.getByText(OR('draftPage.askedAlready', { names: BRAND_ALPHA.portalPerson.name }), { exact: true }).first(), 60_000)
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
      // The office reads the office-only note that mentions its designer (never the customer's words in it); the portal never shows it.
      const office = await flow.read(sales.page, `/threads/PortalOrderRequest/${draftId}`)
      const note = (office.messages as Array<Record<string, any>>).find((message) => String(message.body).includes(ASKED_NOTE))
      expect(note, 'the note of the ask').toBeDefined()
      expect(JSON.stringify(note)).not.toContain(ASK_WORDS)
      expect(note!.mentions, 'the designer is told').toContain(designerOfOffice.id)
      expect(await page.locator('body').innerText()).not.toContain(ASKED_NOTE)
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s Designer: the draft’s conversation')
      await flow.shot(page, 'cp-draft-designer-asked')
    })

    await flow.step('3 · the Buyer opens the same draft (keyboard only), reads its Your price column, and sends it to the factory', async () => {
      const buyer = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      const { page } = buyer
      // (That she reads the ask in her bell is proven on the API, sales/portal-ordering/draft-files: no program writes bells on this stack.)
      await buyer.go(`/orders/new?draft=${draftId}`)
      // owb-po-f4b: the same window on the same draft — its Subject holds the Designer's words whole.
      const subject = page.getByRole('textbox', { name: DW('mail.subject'), exact: true })
      await expect(subject).toHaveValue(DRAFT_WORDS, { timeout: 60_000 })
      const win = windowOf(page)
      // The Buyer's own "Your price" (a price holder's): the lines grid's price column `price:brand`, under its words.
      // Read across the whole grid: AG Grid draws only the columns in view, and the price band stands to the right.
      const buyerGrid = linesGrid(win)
      await seen(buyerGrid.locator('.ag-row').first(), 60_000)
      const whole = await wholeGrid(buyerGrid)
      expect(whole.columns, 'the Buyer reads its price column').toContain('price:brand')
      expect(whole.text, 'under the words "Your price"').toContain(LG('col.yourPrice'))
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
