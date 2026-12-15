/**
 * Outbound v2 — FNSKU labels (ov2/fnsku-labels-1 and -2, plan U9; board O26FnskuLabels). Real clicks on the local
 * stack. The seed's Ready-to-ship FBA plan "DE restock GALE 12-09" carries the SKUs; its id is read from the FBA
 * shipments page (Open → ?plan=).
 *
 * The page reads the plan, the catalogue and the templates, and looks FNSKUs up (a read that keeps Amazon's FNSKU on
 * the product; on this Mac SP-API is not set up, so a SKU without a cached FNSKU says why). The outputs (A4, ZPL, PDF,
 * Print) make a file on the local API and change nothing: each test checks the request sent and the notice, and never
 * prints (a new tab is a stub; a download is never saved). The one write is "Save as template" on the local test
 * database, under one fixed name (a second run saves over it). Every test fails on a console error and on any request
 * off this Mac (the fixtures' fences).
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/fnsku-labels.spec.ts
 */
import type { Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/fba/labels')
const READY = 'DE restock GALE 12-09'
const GALE = 'GALE-JKT-BLK-L'

/** The seeded plan's id, read off its card's name button on the FBA shipments lane board (desktop and phone). */
async function planId(page: Page): Promise<string> {
  // Today is the FBA home's landing view (FW-20): the lane board is Shipments.
  await page.goto(outbound('/fba?view=shipments'))
  const openButton = page.locator('[data-fba-card]').filter({ hasText: READY }).locator('[data-fba-open]').first()
  await expect(openButton).toBeVisible()
  return (await openButton.getAttribute('data-fba-open'))!
}

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'FNSKU labels' }).first()).toBeVisible()
}

const list = (page: Page) => page.getByRole('list', { name: 'SKUs on the labels' })
/** The old designer's list kept in this browser, with typed FNSKUs (no look-up replaces one) and listing titles. */
const TYPED_LIST = JSON.stringify({
  version: 2,
  items: [
    { sku: 'GALE-JKT-BLK-L', fnsku: 'X00GALE01L', quantity: 3, productName: 'GALE Touring Jacket', listingTitle: 'GALE Touring Jacket, Black, L', variationAttributes: { Color: 'Black', Size: 'L' }, imageUrl: null, manuallyEdited: true },
    // A seeded product with no FNSKU on file (the FBA seed caches one for every FBA SKU, XAVIA-HLM-WHT-L included).
    { sku: 'AIREON-HLM-BLK-56', fnsku: '', quantity: 4, productName: 'AIREON Jet Helmet', listingTitle: 'AIREON Jet Helmet, Black, 56', variationAttributes: {}, imageUrl: null },
  ],
})

/** A4 sheets and Print open a new tab: here a stub that keeps the address it is sent to (nothing opens, nothing prints). */
async function stubNewTab(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { open: () => unknown; __opened: { closed: boolean; opener: unknown; location: { href: string }; close: () => void }[] }
    w.__opened = []
    w.open = () => {
      const tab = { closed: false, opener: window as unknown, location: { href: '' }, close() { this.closed = true } }
      w.__opened.push(tab)
      return tab
    }
  })
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: { location: { href: string } }[] }).__opened.map((t) => t.location.href))

const fnskuRequest = (page: Page, path: 'pdf' | 'zpl') =>
  page.waitForRequest((r) => new URL(r.url()).pathname.endsWith(`/api/fulfillment/fnsku/${path}`) && r.method() === 'POST')

const qty = (page: Page, sku: string) => page.getByRole('textbox', { name: `Labels for ${sku}` }).or(page.getByRole('spinbutton', { name: `Labels for ${sku}` }))

test.describe('FNSKU labels @outbound', () => {
  test('from a plan: the banner, its SKUs and units, the exact label total, the preview of the first SKU, the outputs live or held with why', async ({ page }) => {
    const id = await planId(page)
    // The plan as the page reads it: one label per unit the seller labels (Amazon-labelled lines start at 0).
    const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/api/fba/inbound/plans/${id}`) && r.request().method() === 'GET')
    await open(page, `?plan=${id}`)
    const plan = await (await read).json() as { lines: Array<{ quantity: number; labelOwner: string | null }> }
    const expected = plan.lines.reduce((n, l) => n + (l.labelOwner === 'AMAZON' || l.labelOwner === 'NONE' ? 0 : l.quantity), 0)
    // The card's tag: the labels asked for and, when not all print, how many do (the same count as Download PDF).
    await expect(page.getByText(new RegExp(`^${expected} ${expected === 1 ? 'label' : 'labels'}( · \\d+ printable)?$`))).toBeVisible()
    // The button counts only the labels that will print (lines with an FNSKU; on this Mac SP-API is off, so maybe none).
    await expect(list(page).getByText('Reading the FNSKU…')).toHaveCount(0)
    const pdf = page.getByRole('button', { name: /^Download PDF · \d+ labels?$/ })
    await expect(pdf).toBeVisible()
    const printable = Number((await pdf.textContent())?.match(/· (\d+) label/)?.[1])
    await expect(page.getByText(new RegExp(`From the FBA plan “${READY}”`))).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to the plan' })).toHaveAttribute('href', new RegExp(`/fulfillment/outbound/fba\\?plan=${id}$`))
    await expect(list(page).getByText(GALE).first()).toBeVisible()
    await expect(page.getByText(`Preview · ${GALE}`)).toBeVisible()
    await expect(page.getByText(/· Amazon DE$/)).toBeVisible()
    await expect(page.getByRole('figure', { name: new RegExp(`Label preview for ${GALE}`) })).toBeVisible()
    // Live when something prints; held (with its reason) when nothing can.
    for (const name of ['A4 sheets', 'ZPL', /^Download PDF · /]) {
      if (printable > 0) await expect(page.getByRole('button', { name })).not.toHaveAttribute('aria-disabled', 'true')
      else await expect(page.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
    }
    await expect(page.getByText('Template', { exact: true })).toBeVisible()
  })

  test('FBA shipments\' FNSKU labels opens this page with the plan; the old address moves here with its query', async ({ page }) => {
    const id = await planId(page)
    await page.goto(outbound('/fba'))
    // The FBA home header's "Print labels" (board O25) opens the labels page.
    await expect(page.getByRole('link', { name: 'Print labels' })).toHaveAttribute('href', /\/fulfillment\/outbound\/fba\/labels$/)
    await page.goto(`${outbound().replace('/fulfillment/outbound', '/fulfillment/fnsku-labels')}?plan=${id}`)
    await expect(page).toHaveURL(new RegExp(`/fulfillment/outbound/fba/labels\\?plan=${id}$`))
    await expect(page.getByText(new RegExp(`From the FBA plan “${READY}”`))).toBeVisible()
  })

  test('Detach: the list stays as a list of its own, the address forgets the plan', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await expect(list(page).getByText(GALE).first()).toBeVisible()
    const count = await list(page).getByRole('listitem').count()
    await page.getByRole('button', { name: 'Detach' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('plan')).toBeNull()
    await expect(page.getByText(new RegExp(`From the FBA plan “${READY}”`))).toHaveCount(0)
    await expect(list(page).getByRole('listitem')).toHaveCount(count)
  })

  test('Download PDF: one item per label of the SKUs with an FNSKU, one label per page; the notice says where it went', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await open(page)
    const sent = fnskuRequest(page, 'pdf')
    const download = page.waitForEvent('download')
    await expect(page.getByRole('button', { name: 'Download PDF · 3 labels' })).toBeVisible()
    await expect(page.getByText('4 labels without an FNSKU will not print')).toBeVisible()
    await page.getByRole('button', { name: /^Download PDF · / }).click()
    const body = (await sent).postDataJSON() as { mode: string; items: Array<{ sku: string; fnsku: string }>; template: { labelSize: { widthMm: number } } }
    expect(body.mode).toBe('label')
    expect(body.items.map((i) => i.sku)).toEqual(['GALE-JKT-BLK-L', 'GALE-JKT-BLK-L', 'GALE-JKT-BLK-L'])
    expect(body.items[0].fnsku).toBe('X00GALE01L')
    expect((await download).suggestedFilename()).toMatch(/^fnsku-\d{4}-\d{2}-\d{2}-label\.pdf$/)
    await expect(page.getByText('PDF ready: 3 labels')).toBeVisible()
    await expect(page.getByText(/It is in your downloads\. Left out, no FNSKU yet: AIREON-HLM-BLK-56\./)).toBeVisible()
  })

  test('⌘⇧D makes the A4 sheets in a new tab; ⌘P the labels to print; ZPL by its button', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await stubNewTab(page)
    await open(page)
    await expect(list(page).getByRole('listitem')).toHaveCount(2)

    let sent = fnskuRequest(page, 'pdf')
    await page.keyboard.press('ControlOrMeta+Shift+D')
    expect(((await sent).postDataJSON() as { mode: string }).mode).toBe('a4')
    await expect(page.getByText('A4 sheets ready: 1 sheet')).toBeVisible()
    await expect(page.getByText(/to a sheet, for a regular printer\. It opens in a new tab\./)).toBeVisible()

    sent = fnskuRequest(page, 'pdf')
    await page.keyboard.press('ControlOrMeta+p')
    expect(((await sent).postDataJSON() as { mode: string }).mode).toBe('label')
    await expect(page.getByText('Ready to print: 3 labels')).toBeVisible()
    await expect.poll(async () => (await opened(page)).filter((href) => href.startsWith('blob:')).length).toBe(2)

    const zpl = fnskuRequest(page, 'zpl')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'ZPL' }).click()
    expect(((await zpl).postDataJSON() as { dpi: number; items: unknown[] })).toMatchObject({ dpi: 203 })
    expect((await download).suggestedFilename()).toMatch(/-203dpi\.zpl$/)
    await expect(page.getByText('ZPL file ready')).toBeVisible()
  })

  test('nothing to print: A4, ZPL and Download PDF are held with why; a click asks for no file, ⌘D says why', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('fnsku-label-items', JSON.stringify({
      version: 2, items: [{ sku: 'XAVIA-HLM-WHT-L', fnsku: '', quantity: 4, productName: 'XAVIA Carbon Helmet', listingTitle: 'XAVIA', variationAttributes: {}, imageUrl: null, manuallyEdited: true }],
    })))
    // Every non-GET this page could send is answered here (none should be sent): no file, no look-up leaves the test.
    let asked = 0
    await page.route(/\/api\/fulfillment\/fnsku\/(pdf|zpl|lookup)$/, (route) => {
      if (route.request().method() === 'GET') return route.continue()
      asked += 1
      return route.fulfill({ status: 500, json: { error: 'not in this test' } })
    })
    await open(page)
    const reason = 'No SKU on the list has an FNSKU yet (XAVIA-HLM-WHT-L).'
    const pdf = page.getByRole('button', { name: 'Download PDF · 0 labels' })
    await expect(pdf).toHaveAttribute('aria-disabled', 'true')
    await expect(pdf).toHaveAttribute('aria-description', reason)
    for (const name of ['A4 sheets', 'ZPL']) await expect(page.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
    // The card's tag and the button say the same thing.
    await expect(page.getByText('4 labels · 0 printable', { exact: true })).toBeVisible()
    await pdf.click({ force: true })
    await expect(page.getByText('The PDF could not be made')).toHaveCount(0)
    // The key still answers, with the same reason (it never asks for a file either).
    await page.keyboard.press('ControlOrMeta+d')
    await expect(page.getByText(new RegExp(`${reason.replace(/[().]/g, '\\$&')} Nothing was printed\\.`))).toBeVisible()
    expect(asked).toBe(0)
  })

  test('no SKUs: Download PDF is held, saying to add a SKU', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.removeItem('fnsku-label-items'))
    await open(page)
    await expect(page.getByText('No SKUs yet')).toBeVisible()
    const pdf = page.getByRole('button', { name: 'Download PDF · 0 labels' })
    await expect(pdf).toHaveAttribute('aria-disabled', 'true')
    await expect(pdf).toHaveAttribute('aria-description', 'No labels to print: add a SKU, or raise a quantity above 0.')
  })

  test('the Template card: size and a switch change the preview; the marketplace reads the FNSKUs again; Save as template', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await open(page)
    await page.getByLabel('Label size').selectOption({ label: '62 × 29 mm' })
    await expect(page.getByText(/^62 × 29 mm · Amazon [A-Z]{2}$/)).toBeVisible()
    // The options sit in collapsible sections (plan D3): Size & layout open, Text & fonts opened here.
    await page.locator('summary', { hasText: 'Text & fonts' }).click()
    const sizeBox = page.getByRole('switch', { name: 'Size box' })
    await sizeBox.click()
    await expect(sizeBox).toHaveAttribute('aria-checked', 'false')

    const looked = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith('/api/fulfillment/fnsku/lookup') && r.method() === 'POST')
    await page.getByLabel('Marketplace').selectOption('FR')
    expect(((await looked).postDataJSON() as { marketplace: string }).marketplace).toBe('FR')
    await expect(page.getByText(/^62 × 29 mm · Amazon FR$/)).toBeVisible()

    const NAME = 'E2E labels 62 × 29'
    await page.getByLabel('Template name').fill(NAME)
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname.includes('/api/fulfillment/fnsku/templates') && ['POST', 'PUT'].includes(r.request().method()))
    await page.getByRole('button', { name: 'Save as template' }).click()
    const response = await answer
    const created = (await response.json().catch(() => null)) as { id?: string } | null
    try {
      const request = response.request()
      const body = request.postDataJSON() as { name?: string; config: { labelSize: { widthMm: number; heightMm: number }; showSizeBox: boolean; marketplace: string } }
      expect(body.config).toMatchObject({ labelSize: { widthMm: 62, heightMm: 29 }, showSizeBox: false, marketplace: 'FR' })
      // A new template goes with its key (a second press after a lost answer never makes a twin); a save over one is a PUT.
      if (request.method() === 'POST') {
        expect(body.name).toBe(NAME)
        expect(request.headers()['idempotency-key']).toBeTruthy()
      }
      expect(response.ok()).toBe(true)
      await expect(page.getByText(/^Template (saved|updated)$/)).toBeVisible()
      await expect(page.getByLabel('Saved template').locator('option:checked')).toHaveText(new RegExp(`^${NAME}`))
    } finally {
      // Never leave data: the template this test saved is deleted again, through the same API the page used.
      if (created?.id) {
        const at = new URL(response.url())
        const url = `${at.origin}${at.pathname.replace(/\/templates(\/.*)?$/, '/templates')}/${encodeURIComponent(created.id)}`
        const status = await page.evaluate(async (u) => (await fetch(u, { method: 'DELETE', credentials: 'include' })).status, url)
        expect([200, 204]).toContain(status)
      }
    }
  })

  test('the barcode: bars drawn to scale on whole pixels, the readout names dots and dpi, a 300 dpi printer goes into the ZPL', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await open(page)
    await page.getByLabel('Label size').selectOption({ label: '50 × 25 mm' })
    // A small label starts Stacked (Owner D1): the bars run the full width.
    await expect(page.getByRole('radio', { name: 'Stacked' })).toHaveAttribute('aria-checked', 'true')
    const face = page.locator('figure[data-layout="stacked"]').first()
    await expect(face).toBeVisible()
    const bars = face.locator('.nds-code128.is-to-scale svg').first()
    await expect(bars).toBeVisible()
    // To scale: the svg is as wide as its modules (k px each), never stretched by a viewBox.
    expect(await bars.getAttribute('viewBox')).toBeNull()
    expect(Number(await bars.getAttribute('width'))).toBeGreaterThan(0)
    await expect(page.getByText(/^Bars 0\.\d+ mm \(\d+ dots? @203\) · \d+ mm wide$/).first()).toBeVisible()

    await page.getByLabel('Printer').selectOption('300')
    await expect(page.getByText(/^Bars 0\.\d+ mm \(\d+ dots? @300\) · \d+ mm wide$/).first()).toBeVisible()
    const zpl = fnskuRequest(page, 'zpl')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'ZPL' }).click()
    expect(((await zpl).postDataJSON() as { dpi: number })).toMatchObject({ dpi: 300 })
    expect((await download).suggestedFilename()).toMatch(/-300dpi\.zpl$/)

    // Two columns on 50 × 25 at 203 dpi cannot fit the bars: the warning says so and the outputs are held.
    await page.getByLabel('Printer').selectOption('203')
    await page.getByRole('radio', { name: 'Two columns' }).click()
    await expect(page.getByText('These bars may not scan').first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Download PDF · / })).toHaveAttribute('aria-disabled', 'true')
  })

  test('the SKU tools: Paste and Scan add SKUs, a typed FNSKU locks with its hint, Delete selected asks first, Clear all', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await open(page)
    await expect(list(page).getByRole('listitem')).toHaveCount(2)

    await page.getByRole('radio', { name: 'Paste' }).click()
    await page.getByLabel('SKUs, one per line or comma').fill('E2E-PASTE-1, E2E-PASTE-2\nGALE-JKT-BLK-L')
    await page.getByRole('button', { name: 'Add SKUs' }).click()
    await expect(page.getByText('Added 2, skipped 1 already on the list.')).toBeVisible()
    await expect(list(page).getByRole('listitem')).toHaveCount(4)

    await page.getByRole('radio', { name: 'Scan' }).click()
    const scan = page.getByLabel('Scan a SKU or an FNSKU')
    await scan.fill('X00GALE01L')
    await scan.press('Enter')
    await expect(page.getByText('X00GALE01L: one more label.')).toBeVisible()
    await expect(qty(page, 'GALE-JKT-BLK-L')).toHaveValue('4')

    // The selected line's FNSKU: an ASIN typed shows the old hint; the line says Typed.
    await list(page).locator('button[aria-pressed]', { hasText: 'E2E-PASTE-1' }).click()
    const field = page.getByLabel('FNSKU · E2E-PASTE-1')
    await field.fill('B07XYZ1234')
    await expect(page.getByText('Looks like an ASIN: an FNSKU starts with X.')).toBeVisible()
    await field.fill('X00E2E0001')
    await field.press('Enter')
    await expect(page.getByText('Typed: no look-up replaces it. Clear it to read it again.')).toBeVisible()

    // Delete selected asks first; Cancel keeps the SKUs.
    await page.getByRole('checkbox', { name: 'Select E2E-PASTE-1' }).check()
    await page.getByRole('checkbox', { name: 'Select E2E-PASTE-2' }).check()
    await page.getByRole('button', { name: 'Delete 2 selected' }).click()
    const ask = page.getByRole('dialog', { name: 'Delete 2 SKUs from the list?' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(list(page).getByRole('listitem')).toHaveCount(4)
    await page.getByRole('button', { name: 'Delete 2 selected' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete from the list' }).click()
    await expect(list(page).getByRole('listitem')).toHaveCount(2)

    await page.getByRole('button', { name: 'Clear all' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Clear all' }).click()
    await expect(page.getByText('No SKUs yet')).toBeVisible()
  })

  test('More: Print says Actual size, Preview PDF opens in a tab, SVG file downloads', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await stubNewTab(page)
    await open(page)
    await expect(list(page).getByRole('listitem')).toHaveCount(2)
    await page.getByRole('button', { name: 'More outputs' }).click()
    await expect(page.getByRole('menuitem', { name: /Print/ })).toBeVisible()
    let sent = fnskuRequest(page, 'pdf')
    await page.getByRole('menuitem', { name: /Preview PDF/ }).click()
    expect(((await sent).postDataJSON() as { mode: string }).mode).toBe('label')
    await expect(page.getByText('PDF preview: 3 labels')).toBeVisible()

    await page.getByRole('button', { name: 'More outputs' }).click()
    sent = fnskuRequest(page, 'pdf')
    await page.getByRole('menuitem', { name: /Print/ }).click()
    await sent
    await expect(page.getByText(/print it from there at 100 % \(Actual size\)/)).toBeVisible()

    await page.getByRole('button', { name: 'More outputs' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: /SVG file/ }).click()
    expect((await download).suggestedFilename()).toMatch(/\.svg$/)
    await expect(page.getByText('SVG file: 1 label')).toBeVisible()
  })

  test('Manage templates: Save as new, then Delete asks with Keep template, and deletes', async ({ page }) => {
    await page.addInitScript((v) => window.localStorage.setItem('fnsku-label-items', v), TYPED_LIST)
    await open(page)
    const NAME = `E2E manage ${Date.now()}`
    await page.locator('summary', { hasText: 'Manage templates' }).click()
    await page.getByLabel('Template name').fill(NAME)
    const made = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/api/fulfillment/fnsku/templates') && r.request().method() === 'POST')
    await page.getByRole('button', { name: 'Save as new' }).click()
    const created = (await (await made).json().catch(() => null)) as { id?: string } | null
    try {
      await expect(page.getByText('Template saved')).toBeVisible()
      await expect(page.getByLabel('Saved template').locator('option:checked')).toHaveText(NAME)
      await page.getByRole('button', { name: 'Delete', exact: true }).click()
      const ask = page.getByRole('dialog', { name: `Delete “${NAME}”?` })
      await expect(ask.getByRole('button', { name: 'Keep template' })).toBeVisible()
      await ask.getByRole('button', { name: 'Keep template' }).click()
      await expect(page.getByLabel('Saved template').locator('option:checked')).toHaveText(NAME)
      const gone = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname.includes('/api/fulfillment/fnsku/templates/'))
      await page.getByRole('button', { name: 'Delete', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Delete template' }).click()
      expect([200, 204]).toContain((await gone).status())
      await expect(page.getByText('Template deleted')).toBeVisible()
      if (created) created.id = undefined
    } finally {
      if (created?.id) {
        const url = `${(await made).url().replace(/\/$/, '')}/${encodeURIComponent(created.id)}`
        await page.evaluate(async (u) => { await fetch(u, { method: 'DELETE', credentials: 'include' }) }, url)
      }
    }
  })

  test('quantities by click and by typing; the total follows', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    const field = qty(page, GALE)
    const before = Number(await field.inputValue())
    await page.getByRole('button', { name: `One more ${GALE}` }).click()
    await expect(field).toHaveValue(String(before + 1))
    await page.getByRole('button', { name: `One fewer ${GALE}` }).click()
    await expect(field).toHaveValue(String(before))
    await field.fill('12')
    await field.press('Tab')
    await expect(field).toHaveValue('12')
    await expect(page.getByText(/^\d+ labels?( · \d+ printable)?$/).first()).toBeVisible()
  })

  test('back to the plan opens its window on FBA shipments', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await page.getByRole('link', { name: 'Back to the plan' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('plan')).toBe(id)
    await expect(page.getByRole('dialog', { name: READY, exact: true })).toBeVisible()
  })

  test('the catalogue answers honestly: a query nothing matches says so', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.removeItem('fnsku-label-items'))
    await open(page)
    await page.getByRole('searchbox', { name: 'Search variant SKU or name' }).fill('zz-no-such-variant')
    await expect(page.getByText('No variant in the catalogue matches.')).toBeVisible()
  })

  test('type then click: a catalogue variant, Add, the SKU is selected and looked up; Delete removes it', async ({ page }) => {
    // The seed's 49 products have no parent, and the catalogue search lists variants (child products) only: this one
    // answer is the server's shape with a real seeded SKU. Everything after the click (the FNSKU look-up) is real.
    await page.route('**/api/products/variant-search?**', (route) => route.fulfill({
      json: { variants: [{ sku: GALE, fnsku: null, asin: null, productName: 'GALE Touring Jacket', variationAttributes: { Color: 'Black', Size: 'L' }, imageUrl: null }] },
    }))
    await page.addInitScript(() => window.localStorage.removeItem('fnsku-label-items'))
    await open(page)
    await expect(page.getByText('No SKUs yet')).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search variant SKU or name' }).fill('GALE')
    const looked = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/api/fulfillment/fnsku/lookup'))
    await page.getByRole('button', { name: `Add ${GALE}` }).click()
    await looked
    await expect(list(page).getByText(GALE).first()).toBeVisible()
    await expect(page.getByText(`Preview · ${GALE}`)).toBeVisible()
    await expect(list(page).getByRole('button', { pressed: true })).toContainText(GALE)
    await expect(list(page).getByText('Reading the FNSKU…')).toHaveCount(0)
    // The key works from the page, not from a field: leave the search first.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Delete')
    await expect(page.getByText('No SKUs yet')).toBeVisible()
  })

  test('old saved state: the list the old designer kept in this browser comes back; / focuses the search, j / k walk', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('fnsku-label-items', JSON.stringify({
      version: 2,
      items: [
        { sku: 'GALE-JKT-BLK-L', fnsku: 'X00GALE01L', quantity: 3, productName: 'GALE Touring Jacket', listingTitle: null, variationAttributes: {}, imageUrl: null },
        { sku: 'XAVIA-HLM-WHT-L', fnsku: '', quantity: 4, productName: 'XAVIA Carbon Helmet', listingTitle: null, variationAttributes: {}, imageUrl: null },
      ],
    })))
    await open(page)
    await expect(list(page).getByRole('listitem')).toHaveCount(2)
    await expect(page.getByText('Preview · GALE-JKT-BLK-L')).toBeVisible()
    await page.keyboard.press('j')
    await expect(page.getByText('Preview · XAVIA-HLM-WHT-L')).toBeVisible()
    await page.keyboard.press('k')
    await expect(page.getByText('Preview · GALE-JKT-BLK-L')).toBeVisible()
    await page.keyboard.press('/')
    await expect(page.getByRole('searchbox', { name: 'Search variant SKU or name' })).toBeFocused()
    await page.keyboard.type('carbon')
    await expect(list(page).getByRole('listitem')).toHaveCount(1)
  })

  test('a plan that is not there: the read fails with Try again, nothing changed', async ({ page, fences }) => {
    fences.allowConsoleError(/404/)
    await open(page, '?plan=no-such-plan')
    await expect(page.getByText('The FBA plan could not be read')).toBeVisible()
    await expect(page.getByText(/Nothing was changed\./)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  test('no permission: the page is refused (the route guard, as on every Outbound page)', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('FNSKU labels on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('one column, nothing scrolls sideways; the − / + are 44 px touch targets', async ({ page }) => {
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await expect(list(page)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const name of [`One fewer ${GALE}`, `One more ${GALE}`]) {
      const box = await page.getByRole('button', { name }).boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(44)
      expect(box?.height).toBeGreaterThanOrEqual(44)
    }
  })
})

test.describe('FNSKU labels in dark @outbound', () => {
  test('the label stays white paper with black print', async ({ page }) => {
    await theme(page, 'dark')
    const id = await planId(page)
    await open(page, `?plan=${id}`)
    await expectTheme(page, 'dark')
    const figure = page.getByRole('figure', { name: /Label preview for / })
    await expect(figure).toBeVisible()
    const bg = await figure.evaluate((e) => getComputedStyle(e).backgroundColor)
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number)
    expect((r! + g! + b!) / 3).toBeGreaterThan(240)
  })
})
