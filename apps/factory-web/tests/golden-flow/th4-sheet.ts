import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'
import { BRAND_ALPHA, BRAND_BETA, type BrandFixture } from '../../src/lib/testing/two-brands'
import { brandMarkersIn, expectNothingOf, pageWords } from './_harness/brand-scan'
import { COMPANY, gotoSettled, seen, type Desk, type Flow, type Person } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { answerOf, typeIntoCell } from './_harness/ui'
import { ensureBrand, signInToPortal, type PortalDesk } from './_harness/two-brands'
import { startsWith, words } from './_harness/words'
import { openOrdersSheet } from './_harness/portal-sheet'

/**
 * B-TH-247 — UI golden flow TH-4 (threads plan; SHEET.portal-sheet, SHEET.overall, SHEET.brand-fields; wall W10, W17, W39 — the
 * screens' twin of the API's golden flow B-TH-064, apps/factory-api/src/golden-flow/threads/th4.pg.vitest.test.ts). On the local
 * stack the browser golden flow starts (its own throwaway database, every outside service FAKE); it needs no W1 stage before it and
 * runs alone (`--stages th4-sheet`) or after th1b-request / th7-files in the same run (the two customers are made once: ensureBrand):
 *   S   the sales office makes the seeded P1 into Brand Alpha (customer A) and P3 into Brand Beta (customer B), each with its portal
 *       buyer; an order for each (A's from the seeded jacket, B's from a style the production manager makes for B's own label);
 *   C   the owner, on Admin › Fields "Add field to Order", makes a Text column FOR ONE CUSTOMER — Brand Alpha — shown in its portal
 *       (B-TH-242): the preview says it shows only on Brand Alpha's records;
 *   SW  (owb-of-f1e: Sales › Orders is the ONE orders sheet, owb-of3) each customer's OWN column (R62) on its order: on the sheet of
 *       every customer A's value shows in Details on A's row only and B's on B's; Brand Alpha's sheet (`?party=`) shows A's and
 *       nothing of B, Brand Beta's shows B's and nothing of A; Customise (owb-of-lm11) lists Details and never a customer's own
 *       column, on every customer's sheet and on A's (W17);
 *   CE  (owb-of-f1e) A's office draft: its subject typed in its row saves in place (L2: the API holds it); someone else changes the
 *       draft meanwhile (through the API) → the next typing is refused in words ("Someone changed this order meanwhile…"), nothing
 *       written; read again → the typing saves;
 *       (the old OV, the overall view grouped by customer, went with the old sheet: not in the prototype);
 *   T39 customer A's buyer reads its own sheet in its portal (Orders & requests): A's column with the value as edited, never B's
 *       column, never the office's note; "Download (Excel)" — the server's file holds A's column, its value and A's own order
 *       reference, nothing of B;
 *   T17 customer B's buyer reads its sheet (its own column and value) and downloads its file; every page B visits (its sheet, its
 *       order, the address of A's order: "Order not found") passes the DOM name scan, and its file and the file's name hold nothing
 *       of A (no name, code, contact, order number or id, column, value or note of A).
 * Writes outside the screens (set-up only, each said where it happens): the two customers' set-up (two-brands.ts), the two orders and
 * B's style (POST /sales/orders/manual, POST /product/styles), B's own column and the column for every customer (POST /fields) with
 * B's value and A's edited value (PUT /fields/values), A's order note (POST /views/bulk/apply), each customer's own column, its use
 * on the order and one value (POST /sales/own-columns, PUT …/own-columns, PUT /sales/own-values), A's office draft
 * (POST /sales/order-requests) and the "someone else" change of its subject (PATCH /sales/order-requests/:id). The xlsx files are read
 * with a small zip reader (node:zlib): the file's XML parts are scanned as text — every cell, header and sheet name.
 */

const S = words('orders-sheet')
const F = words('admin-fields')
const PO = words('portal-orders')
const SHEETP = words('portal-ordering') // owr-s2-15: the portal Sheet's own words (its toolbar's Export)

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A catalogue sentence as a regular expression: its placeholders match anything. */
const shaped = (text: string) => new RegExp(escape(text).replace(/\\\{[a-zA-Z]+\\\}/g, '.+'))

/** The columns of this flow (made-up words, codes apart from the API golden flow's: both may run on one database). */
const COLUMN = {
  alpha: { code: 'th4ui_alpha_lining', labelEn: 'Alpha lining UI (made up)', labelIt: 'Fodera Alpha UI (inventata)' },
  beta: { code: 'th4ui_beta_hanger', labelEn: 'Beta hanger UI (made up)', labelIt: 'Gruccia Beta UI (inventata)' },
  every: { code: 'th4ui_finish', labelEn: 'Finish UI (made up)', labelIt: 'Finitura UI (inventata)' },
} as const
const VALUE = { alpha: 'Made-up AL-31', alphaEdited: 'Made-up AL-32', beta: 'Made-up BH-41' } as const
const NOTE = 'Made-up: pack the Alpha jackets by size, UI flow.'
/** owb-of-f1e: each customer's OWN column (R62) on its order, and the words typed in A's office draft. */
const OWN = { alpha: { name: 'Alpha sleeve UI (made up)', value: 'Made-up AS-12' }, beta: { name: 'Beta crest UI (made up)', value: 'Made-up BC-77' } } as const
const DRAFT = {
  typed: 'Made-up Alpha draft UI-1',
  between: 'Made-up Alpha draft UI-2',
  other: 'Made-up Alpha draft, changed elsewhere',
  again: 'Made-up Alpha draft UI-3',
  later: 'Made-up Alpha draft, changed elsewhere once more',
  last: 'Made-up Alpha draft UI-4',
  half: 'Made-up Alpha draft, ha',
  piece: 'Made-up Alpha piece',
} as const

type Order = { id: string; number: string }
type Json = Record<string, any>

/** A day `days` after today (YYYY-MM-DD). */
const dayAhead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const columnOf = (code: string) => `cf:${code}`
/** owb-po-f4b: the portal's Sheet is S2's ONE part (owb-po7b); an office-ticked portal column is its `extraColumns` entry, colId
 * `extra:<columnId>` (lib/orders-sheet/view/OrdersSheet.tsx), the column id being `cf:<code>`. */
const portalColumnOf = (code: string) => `extra:${columnOf(code)}`

/** The page shows nothing of `brand` nor the run's own words of it; a screenshot for the record. */
async function scanned(flow: Flow, page: Page, brand: BrandFixture, extra: readonly string[], where: string): Promise<void> {
  await expectNothingOf(page, brand, extra, where)
  await flow.shot(page, where.replace(/[^a-z0-9]+/gi, '-').toLowerCase())
}

/**
 * The owner (every right: the fields' administration and the customers' read the "For: one customer" picker needs — the admin
 * template reads no customer) in a desktop context of its own, signed in through the sign-in screen like the flow's desks.
 */
async function ownerDesk(flow: Flow): Promise<Desk> {
  const person = await flow.control<Person>('POST', '/people', { key: 'th4Owner', role: 'owner', displayName: 'Olga Owner' })
  const context = await flow.browser.newContext({ baseURL: flow.web, viewport: { width: 1440, height: 900 }, locale: 'en-GB', timezoneId: 'Europe/Rome', colorScheme: 'light' })
  await context.addCookies([{ name: 'factory_locale', value: 'en', url: flow.web }])
  flow.onClose(() => context.close())
  const page = await context.newPage()
  page.on('pageerror', (error) => flow.problems.push(`${flow.stage} owner: page error: ${error.message}`))
  const desk: Desk = { person, context, page, go: async (path) => void (await gotoSettled(page, `/w/${COMPANY}${path}`)) }
  await flow.signIn(desk)
  return desk
}

/**
 * Scrolls the grid to its right end (the custom columns sit before the ⋯ column; the grid draws only the columns in view) until the
 * column's header is drawn — again while the grid is still drawing its columns.
 */
/**
 * owb-po-f4b: a row of the portal Sheet by its text — the grid draws only the rows near its view (the requests written like an e-mail and
 * the drafts come first now), so it scrolls the grid down until the row is drawn.
 */
async function revealText(page: Page, text: string): Promise<void> {
  const cell = page.getByText(text).first()
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await cell.isVisible().catch(() => false)) return
    await page.evaluate(() => {
      for (const element of Array.from(document.querySelectorAll('.ag-body-viewport, .ag-body-vertical-scroll-viewport'))) element.scrollTop += 300
    })
    await page.waitForTimeout(150)
  }
  await seen(cell)
}

async function reveal(page: Page, colId: string): Promise<void> {
  const header = page.locator(`.ag-header-cell[col-id="${colId}"]`)
  await seen(page.locator('.ag-header-cell'), 60_000)
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.evaluate(() => {
      for (const element of Array.from(document.querySelectorAll('.ag-body-horizontal-scroll-viewport, .ag-center-cols-viewport'))) element.scrollLeft = element.scrollWidth
    })
    const drawn = await header
      .first()
      .waitFor({ state: 'visible', timeout: 3_000 })
      .then(() => true)
      .catch(() => false)
    if (drawn) return
  }
  await seen(header)
}

/** owb-of-f1e: opens an address of the ONE orders sheet and waits for its read (GET /sales/orders/sheet); returns the answer. */
const sheetRead = (desk: Desk, path: string) => answerOf(desk.page, 'GET', /^\/sales\/orders\/sheet$/, () => desk.go(path))

/**
 * owb-of-f1e: the office sheet's Customise (owb-of-lm11, the DS's ONE Customise dialog): it lists Details (the own values' column)
 * and no customer's own column — neither customer's own column nor its Fields column is ever a column of the sheet (W17).
 */
async function expectCustomise(page: Page, where: string): Promise<void> {
  await page.getByRole('button', { name: S('office.customise.open'), exact: true }).click()
  const dialog = page.getByRole('dialog', { name: S('office.customise.title') })
  await dialog.waitFor({ state: 'visible' })
  await expect(dialog.getByRole('checkbox', { name: S('part.col.details'), exact: true }), `${where}: Customise lists Details`).toBeVisible()
  for (const name of [OWN.alpha.name, OWN.beta.name, COLUMN.alpha.labelEn, COLUMN.beta.labelEn]) await expect(dialog, `${where}: Customise offers no customer's own column`).not.toContainText(name)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}

/** The grid cell of a row and a column. */
const cellOf = (page: Page, rowId: string, colId: string) => page.locator(`.ag-row[row-id="${rowId}"] .ag-cell[col-id="${colId}"]`).first()

/** Types a value into a cell that edits (a double click opens its editor; Enter saves it through the list's bulk target). */
async function typeInCell(page: Page, rowId: string, colId: string, value: string): Promise<void> {
  const cell = cellOf(page, rowId, colId)
  await cell.waitFor({ state: 'visible' })
  const editor = page.locator('.ag-cell-inline-editing input').first()
  await typeIntoCell(cell, editor, value)
  await editor.press('Enter')
}

// ---- the xlsx file: a zip whose XML parts hold every cell, header and sheet name -------------------------------------------------

/** The entries of a zip file (stored or deflated; the central directory's sizes, so a data descriptor does not matter). */
function zipEntries(zip: Buffer): Map<string, Buffer> {
  let end = -1
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 65_535); at--) {
    if (zip.readUInt32LE(at) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) throw new Error('the download is not a zip (xlsx) file')
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const entries = new Map<string, Buffer>()
  for (let index = 0; index < count; index++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('the xlsx file has a broken zip directory')
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + size)
    entries.set(name, method === 0 ? Buffer.from(data) : inflateRawSync(data))
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** The text of an xlsx file: its XML parts with the tags taken out and the entities read. */
function xlsxText(bytes: Buffer): string {
  const parts = [...zipEntries(bytes)].filter(([name]) => name.endsWith('.xml')).map(([, data]) => data.toString('utf8'))
  return parts
    .join('\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * The portal Sheet's toolbar "Export" (pg-: the ONE export, the group shown): the file the server wrote in the customer's own scope, as
 * text, and its name. owr-s2-15 (look round 2 S2-3; prototype portalApp: "Orders" + "+ New order", no ⋯): the band holds no "Download
 * (Excel)" any more — the SAME file (downloadSheet, XLSX) is the toolbar's Export, last at its right (F1, browser run 46835636006: it
 * pressed the band's ⋯).
 */
async function downloadAll(desk: PortalDesk): Promise<{ text: string; name: string }> {
  const { page } = desk
  const exportDoor = page.getByRole('button', { name: SHEETP('ordersSheet.export'), exact: true }).first()
  await exportDoor.waitFor({ state: 'visible', timeout: 60_000 })
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), exportDoor.click()])
  const path = await download.path()
  expect(path, 'the file arrived').toBeTruthy()
  const name = download.suggestedFilename()
  expect(name).toMatch(/\.xlsx$/)
  return { text: xlsxText(readFileSync(path!)), name }
}

export default defineStage({
  proves:
    'a column for customer A only is made on Admin › Fields; each customer’s own values show on its own rows of the ONE orders sheet, A’s sheet holds nothing of B and B’s nothing of A; a draft’s typed cell saves in place and a stale one is refused in words; A reads its own portal sheet and Excel; every page and the file customer B gets hold nothing of A',
  async run(flow) {
    const sales = await flow.desk('sales')
    const alphaId = await flow.seedId('party:P1')
    const betaId = await flow.seedId('party:P3')

    await flow.step('the sales office makes P1 Brand Alpha and P3 Brand Beta, each with its portal and its buyer', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      await ensureBrand(flow, sales, BRAND_BETA, betaId)
      await flow.settle()
    })

    const orders = await flow.step('set-up: an order for each customer — A’s from the seeded jacket, B’s from a style for its own label', async () => {
      const made = await flow.write(
        sales.page,
        'POST',
        '/sales/orders/manual',
        {
          companyId: flow.companyId,
          partyId: alphaId,
          customerRef: BRAND_ALPHA.customerRef,
          promiseDate: dayAhead(40),
          depositPct: null,
          lines: [{ styleId: await flow.seedId('product:style:JKT-01'), colourwayId: await flow.seedId('product:colourway:JKT-01:BLK'), sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 3 }] }],
        },
        201,
      )
      // B's style, made by the production manager for B's own label (as the API golden flow does).
      const manager = await flow.desk('manager')
      const { style } = await flow.write(
        manager.page,
        'POST',
        '/product/styles',
        {
          code: 'TH4UI-BETA-01',
          name: 'Made-up Beta team mug (UI flow)',
          productType: 'OTHER',
          season: 'FW27',
          brandPartyId: betaId,
          sizeScaleId: await flow.seedId('product:size-scale:EU-JKT'),
          sizes: ['50', '52'],
          baseSize: '52',
          ppeCategory: 'NOT_PPE',
          colourways: [{ code: 'BLU', name: 'Blu', colourId: await flow.seedId('product:colour:RED') }],
          generateSkus: true,
        },
        201,
      )
      await flow.write(manager.page, 'POST', `/product/styles/${style.id}/revisions`, { changeNote: 'First revision of TH4UI-BETA-01' }, 201)
      // B-CP-011: (the money wall, Owner answer A) A's order above carries no price (the customer's price list prices it): Sales makes
      // it. B's carries a typed unit price, a price act for a price holder (Sales: 403): the Owner makes it, as the API twin's S02 does.
      const owner = await flow.desk('owner')
      const theirs = await flow.write(
        owner.page,
        'POST',
        '/sales/orders/manual',
        { companyId: flow.companyId, partyId: betaId, customerRef: BRAND_BETA.customerRef, promiseDate: dayAhead(50), depositPct: null, lines: [{ styleId: style.id, colourwayId: style.colourways[0].id, unitPrice: '80', sizes: [{ size: '52', quantity: 4 }] }] },
        201,
      )
      await flow.settle()
      return { alpha: { id: made.order.id as string, number: made.order.number as string }, beta: { id: theirs.order.id as string, number: theirs.order.number as string } } satisfies Record<'alpha' | 'beta', Order>
    })

    /** What of customer A customer B must never see (the brand fixture's markers come from the scan itself). */
    const ofAlpha = [orders.alpha.number, orders.alpha.id, COLUMN.alpha.code, COLUMN.alpha.labelEn, COLUMN.alpha.labelIt, VALUE.alpha, VALUE.alphaEdited, NOTE, OWN.alpha.name, OWN.alpha.value, ...Object.values(DRAFT)]
    /** And the other way round: what this flow made of B's is on none of A's pages. */
    const ofBeta = [orders.beta.number, orders.beta.id, COLUMN.beta.code, COLUMN.beta.labelEn, COLUMN.beta.labelIt, VALUE.beta, OWN.beta.name, OWN.beta.value]

    await flow.step('the owner makes a Text column for Brand Alpha only on Admin › Fields, shown in its portal; set-up: B’s own column and one for every customer', async () => {
      const owner = await ownerDesk(flow)
      const { page } = owner
      // A fresh step-up first, so neither the screen's save nor the set-up writes below stop for one.
      await flow.write(page, 'POST', '/auth/office/step-up', { code: await flow.code(owner.person) })
      const editorRead = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/fields/editor' && response.ok(), { timeout: 60_000 })
      await owner.go('/admin/fields?type=ORDER')
      await editorRead
      await page.getByRole('button', { name: F('band.add'), exact: true }).first().click()
      const dialog = page.getByRole('dialog', { name: shaped(F('fieldDialog.title')) })
      await dialog.waitFor({ state: 'visible', timeout: 60_000 })
      await dialog.getByRole('radio', { name: startsWith(F('type.TEXT')) }).click()
      // Required fields: the label's mark is not part of the accessible name.
      await dialog.getByRole('textbox', { name: F('fieldDialog.labelIt'), exact: true }).fill(COLUMN.alpha.labelIt)
      await dialog.getByRole('textbox', { name: F('fieldDialog.labelEn'), exact: true }).fill(COLUMN.alpha.labelEn)
      await dialog.getByRole('textbox', { name: F('fieldDialog.code'), exact: true }).fill(COLUMN.alpha.code)
      const portal = dialog.getByRole('switch', { name: F('fieldDialog.portal') })
      if ((await portal.getAttribute('aria-checked')) !== 'true') await portal.click()
      await expect(portal).toHaveAttribute('aria-checked', 'true')
      // For: one customer only → find Brand Alpha and pick it.
      await dialog.getByRole('radio', { name: startsWith(F('customer.one')) }).click()
      await dialog.getByRole('searchbox', { name: F('customer.search') }).fill(BRAND_ALPHA.tradeName)
      await dialog.getByRole('radio', { name: new RegExp(`^${escape(BRAND_ALPHA.legalName)}`) }).click()
      await seen(dialog.getByText(shaped(F('customer.previewOne', { customer: BRAND_ALPHA.legalName }))))
      await flow.shot(page, 'field-for-alpha')
      // On a slow line the page's new address comes after the list that is read again: a window that was closed must not come back, empty.
      const newAddress = (url: URL) => url.pathname.endsWith('/admin/fields') && url.searchParams.has('_rsc')
      await page.route(newAddress, async (route) => {
        await new Promise((done) => setTimeout(done, 2_500))
        await route.continue()
      })
      await dialog.getByRole('button', { name: F('fieldDialog.add'), exact: true }).click()
      // The save's step-up may open late on a slow runner: answer it whenever it opens, until the dialog closes.
      await flow.stepUpUntilHidden(page, owner.person, dialog, 60_000)
      await expect(page).not.toHaveURL(/[?&]field=/, { timeout: 30_000 })
      await expect(dialog).toBeHidden()
      await page.unroute(newAddress)
      const editor = (await flow.read(page, '/fields/editor?recordType=ORDER')).fields as Json[]
      expect(editor.find((field) => field.code === COLUMN.alpha.code)).toMatchObject({ partyId: alphaId, shownInPortal: true, type: 'TEXT' })
      // Set-up (no screen needed twice): B's own column, shown in its portal, and a column for every customer (the office only).
      // End check (fix-browser-1): a customer's own column is made while the customer is ACTIVE (B-TH-056); the seeded P3 is a
      // prospect, so the office activates it first, as it does a prospect that orders.
      const b = (await flow.read(page, `/parties/${betaId}`)).party as { status: string; version: number }
      if (b.status !== 'ACTIVE') await flow.write(page, 'POST', `/parties/${betaId}/activate`, { version: b.version })
      await flow.write(page, 'POST', '/fields', { recordType: 'ORDER', type: 'TEXT', shownInPortal: true, ...COLUMN.beta, partyId: betaId }, 201)
      await flow.write(page, 'POST', '/fields', { recordType: 'ORDER', type: 'TEXT', shownInPortal: false, ...COLUMN.every }, 201)
      const onB = await flow.write(sales.page, 'PUT', `/fields/values/ORDER/${orders.beta.id}`, { values: [{ code: COLUMN.beta.code, value: VALUE.beta, version: null }] })
      expect(onB.set).toEqual([COLUMN.beta.code])
      await flow.shot(page, 'fields-of-orders')
    })

    // ---- owb-of-f1e (lead 88, F1): Sales › Orders is the ONE orders sheet (owb-of3, lib/orders-sheet). It has no Customise of the
    // custom fields, no cell edit of a custom field on an order and no overall view; a customer's OWN columns (R62, S1's own-columns)
    // show on its orders as chips in Details, and a draft's cells are typed in place (L2). SW and CE below are the moved checks; the
    // overall view (OV) went with the old sheet (not in the prototype).
    const draft = await flow.step('set-up: an own column of each customer used on its order with one value; A’s Fields value and A’s office note (read by T39); an office draft for A', async () => {
      const { page } = sales
      for (const [who, partyId, order] of [['alpha', alphaId, orders.alpha], ['beta', betaId, orders.beta]] as const) {
        const column = await flow.write(page, 'POST', '/sales/own-columns', { partyId, name: OWN[who].name, kind: 'TEXT' }, 201)
        await flow.write(page, 'PUT', `/sales/orders/${order.id}/own-columns`, { columnIds: [column.id] })
        const lineId = ((await flow.read(page, `/sales/orders/${order.id}`)).order.lines as Json[])[0]!.id as string
        await flow.write(page, 'PUT', '/sales/own-values', { line: { kind: 'ORDER_LINE', id: lineId }, columnId: column.id, value: OWN[who].value })
      }
      // T39 reads A's Fields column as edited and never the office note: both written here (the sheet edits neither any more).
      const onA = await flow.write(page, 'PUT', `/fields/values/ORDER/${orders.alpha.id}`, { values: [{ code: COLUMN.alpha.code, value: VALUE.alphaEdited, version: null }] })
      expect(onA.set).toEqual([COLUMN.alpha.code])
      const rows = (await flow.read(page, `/sales/orders?partyId=${alphaId}&limit=200`)).orders as Json[]
      const now = rows.find((row) => row.id === orders.alpha.id)!
      const applied = (await flow.write(page, 'POST', '/views/bulk/apply', { listKey: 'sales.orders', rows: [{ id: orders.alpha.id, version: now.version, changes: { note: NOTE } }] })).results as Json[]
      expect(applied[0]).toMatchObject({ id: orders.alpha.id, ok: true })
      const started = await flow.write(page, 'POST', '/sales/order-requests', { companyId: flow.companyId, partyId: alphaId }, 201)
      await flow.settle()
      return { id: started.request.id as string }
    })

    await flow.step('SW: each order’s own values show in Details on its own row — A’s on A’s, B’s on B’s; Brand Alpha’s sheet holds nothing of B, Brand Beta’s nothing of A (W17)', async () => {
      const { page } = sales
      const chip = (who: 'alpha' | 'beta') => `${OWN[who].name}: ${OWN[who].value}`
      // Every customer: each value on its own order's row only.
      await sheetRead(sales, '/sales/orders')
      await reveal(page, 'details')
      await expect(cellOf(page, `ORDER:${orders.alpha.id}`, 'details')).toContainText(chip('alpha'), { timeout: 60_000 })
      await expect(cellOf(page, `ORDER:${orders.beta.id}`, 'details')).toContainText(chip('beta'))
      await expect(cellOf(page, `ORDER:${orders.alpha.id}`, 'details')).not.toContainText(OWN.beta.value)
      await expect(cellOf(page, `ORDER:${orders.beta.id}`, 'details')).not.toContainText(OWN.alpha.value)
      await flow.shot(page, 'sheet-every-own-values')
      // Customise (owb-of-lm11, the prototype's): it lists the sheet's columns — Details among them, where each order's own values
      // are — and never a customer's own column, A's or B's (W17: a customer's column is never a column of a list of every customer).
      await expectCustomise(page, 'the sheet of every customer')
      // Brand Alpha's sheet (`?party=`, the read's own filter): A's value, nothing of B.
      const onAlpha = await sheetRead(sales, `/sales/orders?party=${alphaId}`)
      expect((onAlpha.rows as Json[]).every((row) => row.party.id === alphaId)).toBe(true)
      await reveal(page, 'details')
      await expect(cellOf(page, `ORDER:${orders.alpha.id}`, 'details')).toContainText(chip('alpha'), { timeout: 60_000 })
      await scanned(flow, page, BRAND_BETA, ofBeta, 'Brand Alpha’s sheet')
      await expectCustomise(page, 'Brand Alpha’s sheet')
      // Brand Beta's sheet: B's value, nothing of A.
      const onBeta = await sheetRead(sales, `/sales/orders?party=${betaId}`)
      expect((onBeta.rows as Json[]).every((row) => row.party.id === betaId)).toBe(true)
      await reveal(page, 'details')
      await expect(cellOf(page, `ORDER:${orders.beta.id}`, 'details')).toContainText(chip('beta'), { timeout: 60_000 })
      await scanned(flow, page, BRAND_ALPHA, ofAlpha, 'Brand Beta’s sheet')
    })

    await flow.step('CE: a draft’s cell typed on the sheet saves in place (L2); a colleague’s change of another cell stops nobody; one of the very cell is never written over unseen: the page says so, the typed words stay, and they go only when the person presses again', async () => {
      const { page } = sales
      const key = `REQUEST:${draft.id}`
      const saveWords = (words: string) => page.getByRole('status').filter({ hasText: words })
      const read = async () => (await flow.read(page, `/sales/order-requests/${draft.id}/draft`)).request as Json
      const subject = async () => (await read()).subject ?? null
      const editor = page.locator('.ag-cell-inline-editing input').first()
      /** Someone else changes the draft (set-up, through the API, at the version it has now). */
      const meanwhile = async (change: Json) => flow.write(page, 'PATCH', `/sales/order-requests/${draft.id}`, { version: (await read()).version, ...change })
      const wanted = cellOf(page, key, 'wanted')
      // 1. The subject typed in the draft's row: saved through the draft's own command (PATCH /sales/order-requests/:id).
      await sheetRead(sales, `/sales/orders?life=drafts&party=${alphaId}`)
      await typeInCell(page, key, 'what', DRAFT.typed)
      await seen(saveWords(S('part.save.saved')), 60_000)
      await expect(cellOf(page, key, 'what')).toContainText(DRAFT.typed)
      expect(await subject()).toBe(DRAFT.typed)
      // 2. Right after one's own save the row is read again in place. The cell is open and typed in; a colleague changes the DAY; its cell shows it, so the
      //    row was read under the typing. Another cell: what was typed goes, and the colleague's day stays.
      await typeIntoCell(cellOf(page, key, 'what'), editor, DRAFT.between)
      await meanwhile({ requestedDate: '2027-03-17' })
      await expect(wanted, 'the row is read again while the cell is open').toContainText('17', { timeout: 30_000 })
      await editor.press('Enter')
      await expect(cellOf(page, key, 'what')).toContainText(DRAFT.between)
      await expect.poll(subject).toBe(DRAFT.between)
      expect(String((await read()).requestedDate)).toContain('2027-03-17')
      // 3. The same moment, but the colleague changes THIS cell (and the day, which shows that it was read): nothing is written, the page says what the cell
      //    says now, the typed words stay in the cell; Enter once more writes them, knowingly.
      await typeIntoCell(cellOf(page, key, 'what'), editor, DRAFT.again)
      await meanwhile({ subject: DRAFT.other, requestedDate: '2027-03-23' })
      await expect(wanted, 'the row is read again while the cell is open').toContainText('23', { timeout: 30_000 })
      await editor.press('Enter')
      await seen(saveWords(S('part.refused.changed', { now: DRAFT.other })), 60_000)
      await expect(editor, 'what was typed stays in the cell').toHaveValue(DRAFT.again)
      expect(await subject()).toBe(DRAFT.other)
      await flow.shot(page, 'cell-changed')
      await editor.press('Enter')
      await expect.poll(subject).toBe(DRAFT.again)
      // 4. Longer after one's own save (eight seconds) a colleague's change waits behind "1 update · Show": the screen still holds the version it read, so
      //    the server refuses the next typing, never written over the other change. Shown, it saves.
      await page.waitForTimeout(9_000)
      await meanwhile({ subject: DRAFT.later })
      const show = page.getByRole('button', { name: S('office.updates', { count: 1 }) })
      await seen(show, 60_000)
      await typeInCell(page, key, 'what', DRAFT.last)
      await seen(saveWords(S('office.refused.stale')), 60_000)
      await expect(editor, 'what was typed stays in the cell').toHaveValue(DRAFT.last)
      expect(await subject()).toBe(DRAFT.later)
      await flow.shot(page, 'cell-stale')
      await editor.press('Escape')
      // 5. The server's no comes late, while the person types in another order already: no cell opens under their hand, nothing half is sent, and both texts
      //    stay: the refused one waits in its cell, marked, until they open it.
      const other = (await page.locator('.ag-row[row-id^="REQUEST:"]').evaluateAll((rows) => rows.map((row) => row.getAttribute('row-id') ?? ''))).find((id) => id !== key && !id.includes('/'))
      expect(other, 'another draft stands on the sheet').toBeTruthy()
      const sent: string[] = []
      await page.route('**/api/sales/order-requests/*', async (route) => {
        if (route.request().method() !== 'PATCH') return route.continue()
        sent.push(route.request().url())
        await new Promise((after) => setTimeout(after, 2_500))
        await route.continue()
      })
      await typeInCell(page, key, 'what', DRAFT.last)
      await typeIntoCell(cellOf(page, other!, 'what'), editor, DRAFT.half)
      await seen(saveWords(S('office.refused.stale')), 60_000)
      await expect(cellOf(page, key, 'what'), 'the refused text waits in its cell').toHaveClass(/fw-osh-cell-waits/)
      await expect(editor, 'the cell that the person types in stays open').toHaveValue(DRAFT.half)
      expect(sent, 'nothing half is sent').toHaveLength(1)
      await flow.shot(page, 'cell-waits')
      await page.unroute('**/api/sales/order-requests/*')
      await editor.press('Escape')
      await cellOf(page, key, 'what').dblclick()
      await expect(editor, 'opened, the cell holds what was typed').toHaveValue(DRAFT.last)
      await editor.press('Escape')
      expect(await subject()).toBe(DRAFT.later)
      await show.click()
      await expect(cellOf(page, key, 'what')).toContainText(DRAFT.later)
      await typeInCell(page, key, 'what', DRAFT.last)
      await expect.poll(subject).toBe(DRAFT.last)
      await seen(saveWords(S('part.save.saved')), 60_000)
      await flow.shot(page, 'cell-saved')
    })

    await flow.step('a quick hand on a slow line: four numbers typed down one draft, each before the one above is answered; all four are saved, each in its own line, and nobody is refused by their own save', async () => {
      const { page } = sales
      const key = `REQUEST:${draft.id}`
      const read = async () => (await flow.read(page, `/sales/order-requests/${draft.id}/draft`)).request as Json
      for (let n = 1; n <= 4; n++) await flow.write(page, 'POST', `/sales/order-requests/${draft.id}/custom-lines`, { version: (await read()).version, line: { kind: 'DESCRIBED', description: `${DRAFT.piece} ${n}`, quantity: n } })
      const pieces = async () => ((await read()).customLines as Json[]).map((line) => line.quantity)
      const lines = ((await read()).customLines as Json[]).map((line) => String(line.id))
      expect(await pieces()).toEqual([1, 2, 3, 4])
      // Wide enough for the pieces to stand in sight.
      const window = page.viewportSize()!
      await page.setViewportSize({ width: 2_400, height: window.height })
      await sheetRead(sales, `/sales/orders?life=drafts&party=${alphaId}`)
      const answers: number[] = []
      /** "Did you do it?": what the page asks once by itself when an answer is lost on its way. The server only tells then; it writes nothing. */
      const asked: number[] = []
      let cut = false
      await page.route('**/api/sales/order-requests/*/custom-lines/*', async (route) => {
        if (route.request().headers()['x-asked-again'] !== undefined) {
          const told = await route.fetch()
          asked.push(told.status())
          return route.fulfill({ response: told })
        }
        const lost = cut
        cut = false
        await new Promise((after) => setTimeout(after, 1_200))
        if (lost) return void (answers.push(0), await route.abort('connectionfailed'))
        const response = await route.fetch()
        answers.push(response.status())
        await route.fulfill({ response })
      })
      for (const [n, line] of lines.entries()) await typeInCell(page, `${key}/${line}`, 'pieces', String(21 + n))
      await expect.poll(pieces, { timeout: 30_000 }).toEqual([21, 22, 23, 24])
      await expect(page.locator('.fw-osh-save')).toHaveText(S('part.save.saved'))
      await expect(page.locator('.fw-osh-cell-waits')).toHaveCount(0)
      expect(answers).toEqual([200, 200, 200, 200])
      // A wrong number, and at once the right one that stood there before: the wrong one is still on its way. It stands in its cell, so the person sees it,
      // and the number typed back goes after it.
      const first = `${key}/${lines[0]}`
      await typeInCell(page, first, 'pieces', '310')
      await expect(cellOf(page, first, 'pieces'), 'what is on its way stands in its cell').toContainText('310', { timeout: 1_000 })
      await typeInCell(page, first, 'pieces', '21')
      await expect.poll(() => answers.length, { timeout: 30_000 }).toBe(6)
      expect(answers).toEqual([200, 200, 200, 200, 200, 200])
      expect(await pieces()).toEqual([21, 22, 23, 24])
      await expect(cellOf(page, first, 'pieces')).toContainText('21')
      await expect(page.locator('.fw-osh-save')).toHaveText(S('part.save.saved'))
      // The same, but the wrong number is lost on its way: it does not come back into the cell; what was typed last stands.
      cut = true
      await typeInCell(page, first, 'pieces', '310')
      await typeInCell(page, first, 'pieces', '22')
      await expect.poll(() => answers.length, { timeout: 30_000 }).toBe(8)
      expect(answers.slice(6)).toEqual([0, 200])
      expect(asked, 'the page asked once whether the lost one was done: nobody knows of it, so it was not').toEqual([425])
      expect(await pieces()).toEqual([22, 22, 23, 24])
      await expect(cellOf(page, first, 'pieces')).toContainText('22')
      await expect(page.locator('.fw-osh-cell-waits')).toHaveCount(0)
      await expect(page.locator('.fw-osh-save')).toHaveText(S('part.save.saved'))
      await page.unroute('**/api/sales/order-requests/*/custom-lines/*')
      await flow.shot(page, 'quick-hand')
      await page.setViewportSize(window)
    })

    const alpha = await test.step('customer A’s buyer signs in through the portal’s screens', () => signInToPortal(flow, BRAND_ALPHA, alphaId))

    await flow.step('T39: customer A reads its own sheet in its portal — its column as edited, never B’s, never the office note — and downloads it', async () => {
      const { page } = alpha
      await alpha.go('/orders')
      await openOrdersSheet(page)
      // pg- (D8): the ticked portal columns join one at a time while the list's room holds them — at this flow's 1440 the room (a
      // 1138 px grid) holds two after the fixed cells, and each customer has ONE of its own: it is on screen, never in a sideways scroll.
      await reveal(page, portalColumnOf(COLUMN.alpha.code))
      await expect(page.getByRole('columnheader', { name: COLUMN.alpha.labelEn })).toBeVisible({ timeout: 60_000 })
      await revealText(page, VALUE.alphaEdited)
      await expect(page.getByRole('columnheader', { name: COLUMN.beta.labelEn })).toHaveCount(0)
      const shown = await pageWords(page)
      expect(shown).not.toContain(NOTE)
      expect(shown).not.toContain(orders.alpha.number)
      expect(brandMarkersIn(shown, BRAND_BETA, ofBeta)).toEqual([])
      await flow.shot(page, 'alpha-portal-sheet')
      const file = await downloadAll(alpha)
      expect(file.text).toContain(COLUMN.alpha.labelEn)
      expect(file.text).toContain(VALUE.alphaEdited)
      expect(file.text).toContain(BRAND_ALPHA.customerRef)
      expect(file.text).not.toContain(NOTE)
      expect(brandMarkersIn(`${file.name}\n${file.text}`, BRAND_BETA, ofBeta), 'A’s file holds only A’s rows').toEqual([])
    })

    const beta = await test.step('customer B’s buyer signs in through the portal’s screens', () => signInToPortal(flow, BRAND_BETA, betaId))

    await flow.step('T17 / T00: customer B’s sheet, its file, its order and the address of A’s order hold nothing of customer A', async () => {
      const { page } = beta
      await beta.go('/orders')
      await openOrdersSheet(page)
      await reveal(page, portalColumnOf(COLUMN.beta.code))
      await expect(page.getByRole('columnheader', { name: COLUMN.beta.labelEn })).toBeVisible({ timeout: 60_000 })
      await revealText(page, VALUE.beta)
      await expect(page.getByRole('columnheader', { name: COLUMN.alpha.labelEn })).toHaveCount(0)
      await scanned(flow, page, BRAND_ALPHA, ofAlpha, 'beta portal sheet')
      const file = await downloadAll(beta)
      expect(file.text).toContain(VALUE.beta)
      expect(brandMarkersIn(`${file.name}\n${file.text}`, BRAND_ALPHA, ofAlpha), 'B’s file and its name hold nothing of A').toEqual([])
      await beta.go(`/orders/${orders.beta.id}`)
      await seen(page.getByText(BRAND_BETA.customerRef).first(), 60_000)
      await scanned(flow, page, BRAND_ALPHA, ofAlpha, 'beta own order')
      // Customer A's order by its address: the neutral page, as for any id that is not theirs.
      await beta.go(`/orders/${orders.alpha.id}`)
      await seen(page.getByText(PO('record.missing')).first(), 60_000)
      await seen(page.getByText(PO('record.missingBody')).first())
      await scanned(flow, page, BRAND_ALPHA, ofAlpha, 'beta address of A order')
    })
  },
})
