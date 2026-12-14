/**
 * Outbound v2 — Carriers, the list and the carrier window (ov2/carriers-list-window, ov2/carriers-accounts-services;
 * ov2/carriers-pickups-metrics; boards O31Carriers, O31dCarrierAccounts, O31bCarrierPickups, O31cCarrierMetrics). Real clicks on the local stack. Every test opens
 * the page by its address (the menu row is pinned in shell.spec.ts). The writing test reseeds the stack first (`stack.sh reseed`), so Sendcloud is connected and
 * the test never passes by skipping; it puts the seed's mock keys back at the end.
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/carriers.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Locator, Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/carriers')

/** The Outbound seed again (local test stack only): Sendcloud connected with mock keys. Fails loudly, never skips. */
function reseed() {
  const script = process.env.OV2_STACK_SH ?? resolve(process.cwd(), '../../scripts/ov2/stack.sh')
  if (!existsSync(script)) throw new Error(`${script} is missing: run from apps/web or set OV2_STACK_SH`)
  execFileSync(script, ['reseed'], { stdio: 'pipe', timeout: 120_000 })
}

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Carriers' }).first()).toBeVisible()
  // The list has answered: Sendcloud's card has its status (visual pass O31: a dot, its words for a screen reader).
  await expect(card(page, 'Sendcloud').locator('.nds-vh').first()).toHaveText(/Connected|Not connected|Check failed/)
}

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const cardButton = (page: Page, code: string) => page.locator(`[data-carrier-open="${code}"]`)
const carrierWindow = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
/** The window's New account card (a DS Card: found by its heading). */
const newAccountCard = (scope: Locator) => scope.locator('.nds-card').filter({ has: scope.page().getByRole('heading', { name: 'New account', exact: true }) })
/** A grid card in the window, by its toolbar's title. */
const gridCard = (scope: Locator, title: string) => scope.locator('.nds-gridcard').filter({ has: scope.page().locator('.nds-toolbar .cnt', { hasText: title }) })
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
/** The next POST to a path, with its Idempotency-Key. */
const nextPost = (page: Page, path: RegExp) =>
  page.waitForRequest((r: Request) => r.method() === 'POST' && path.test(new URL(r.url()).pathname))

test.describe('Carriers @outbound', () => {
  test('the list as drawn: three connections, all 11 Sendcloud carriers as chips with what each can do', async ({ page }) => {
    reseed()
    await open(page)
    await expect(page.getByRole('heading', { name: /^Connections/ })).toHaveText('Connections 3')
    for (const name of ['Sendcloud', 'Amazon Buy Shipping', 'Manual labels']) await expect(card(page, name)).toBeVisible()
    // Visual pass (O31): the status is a dot with its word for a screen reader.
    await expect(card(page, 'Sendcloud').locator('.nds-vh').first()).toHaveText(' · Connected')
    await expect(card(page, 'Manual labels').getByText('Always on', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Refresh carrier numbers' })).toBeVisible()

    const via = page.getByRole('heading', { name: /^Through Sendcloud/ })
    await expect(via).toHaveText(/^Through Sendcloud 11/)
    const chips = page.getByRole('list', { name: 'Carriers through Sendcloud' }).getByRole('listitem')
    await expect(chips).toHaveCount(11)
    await expect(chips.filter({ hasText: 'Chronopost' })).toBeVisible()
    await expect(chips.filter({ hasText: /^BRT/ })).toContainText('pickup')
  })

  test('a window opens by click, its tabs follow the address, Esc gives the focus back to the card', async ({ page }) => {
    await open(page)
    await cardButton(page, 'SENDCLOUD').click()
    const dialog = carrierWindow(page, 'Sendcloud')
    await expect(dialog).toBeVisible()
    await expect.poll(() => param(page, 'carrier')).toBe('SENDCLOUD')
    await expect(dialog.getByRole('tab')).toHaveText(['Connect', 'Accounts', 'Services', 'Sender', 'Preferences', 'Pickups', 'Metrics', 'Webhook'])
    await expect(dialog.getByText('Last label', { exact: true })).toBeVisible()

    await dialog.getByRole('tab', { name: 'Sender' }).click()
    await expect.poll(() => param(page, 'tab')).toBe('sender')
    await expect(dialog.getByRole('columnheader', { name: 'Sender address in Sendcloud' })).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: /^Sender for / }).first()).toBeVisible()

    await dialog.getByRole('tab', { name: 'Preferences' }).click()
    await expect(dialog.getByRole('switch', { name: 'Show in the rate list' })).toBeVisible()
    await expect(dialog.getByRole('switch', { name: 'Pick a service by destination' })).toBeVisible()
    await expect(dialog.getByRole('switch', { name: 'Ask for a signature' })).toBeVisible()
    await expect(dialog.getByText('Saved, not used yet')).toHaveCount(1)
    // #3170: nothing read them, so they are gone.
    await expect(dialog.getByText(/Prefer the (cheapest|fastest)/)).toHaveCount(0)

    await dialog.getByRole('tab', { name: 'Webhook' }).click()
    await expect(dialog.getByText('/api/webhooks/sendcloud')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Make a new secret/ })).toBeVisible()

    // A copied address opens the same tab.
    await page.reload()
    await expect(carrierWindow(page, 'Sendcloud').getByRole('tab', { name: 'Webhook' })).toHaveAttribute('aria-selected', 'true')

    await page.keyboard.press('Escape')
    await expect(carrierWindow(page, 'Sendcloud')).toBeHidden()
    await expect.poll(() => param(page, 'carrier')).toBeNull()
    await expect(cardButton(page, 'SENDCLOUD')).toBeFocused()
  })

  test('Enter opens a window, J / K walk the carriers, Done gives the focus to the carrier on show', async ({ page }) => {
    await open(page)
    await cardButton(page, 'AMAZON_BUY_SHIPPING').focus()
    await page.keyboard.press('Enter')
    const amazon = carrierWindow(page, 'Amazon Buy Shipping')
    await expect(amazon).toBeVisible()
    await expect(amazon.locator('.nds-detail-pos')).toHaveText('2 of 3')
    await amazon.focus()
    await page.keyboard.press('j')
    await expect(carrierWindow(page, 'Manual labels')).toBeVisible()
    await expect.poll(() => param(page, 'carrier')).toBe('MANUAL')
    await expect(carrierWindow(page, 'Manual labels').getByText('Nothing to connect').first()).toBeVisible()
    await page.keyboard.press('k')
    await expect(carrierWindow(page, 'Amazon Buy Shipping')).toBeVisible()
    await carrierWindow(page, 'Amazon Buy Shipping').getByRole('button', { name: 'Done' }).click()
    await expect(carrierWindow(page, 'Amazon Buy Shipping')).toBeHidden()
    await expect(cardButton(page, 'AMAZON_BUY_SHIPPING')).toBeFocused()
  })

  test('a held control is announced and does nothing', async ({ page }) => {
    reseed()
    await open(page, '?carrier=SENDCLOUD')
    const dialog = carrierWindow(page, 'Sendcloud')
    const held = dialog.getByRole('button', { name: /^Switch to test mode/ })
    await expect(held).toHaveAttribute('aria-disabled', 'true')
    await expect(held).toHaveAttribute('aria-description', /^Coming later: test or live labels is a server setting/)
    const before = page.url()
    // A real click on it (force: Playwright itself will not click an aria-disabled control).
    await held.click({ force: true })
    await expect(dialog).toBeVisible()
    expect(page.url()).toBe(before)
    await expect(page.getByRole('dialog', { name: /Disconnect/ })).toHaveCount(0)
  })

  test('Disconnect asks once and posts with an Idempotency-Key; Connect Sendcloud puts the keys back', async ({ page }) => {
    reseed()
    await open(page, '?carrier=SENDCLOUD')
    const dialog = carrierWindow(page, 'Sendcloud')
    await dialog.getByRole('button', { name: 'Disconnect…' }).click()
    const confirm = page.getByRole('dialog', { name: 'Disconnect Sendcloud?' })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByText('Labels already bought stay valid and keep their tracking.')).toBeVisible()
    // The stacked confirm's Keep closes only it.
    await confirm.getByRole('button', { name: 'Keep it connected' }).click()
    await expect(confirm).toBeHidden()
    await expect(dialog).toBeVisible()

    await dialog.getByRole('button', { name: 'Disconnect…' }).click()
    const posted = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/disconnect$/)
    await page.getByRole('dialog', { name: 'Disconnect Sendcloud?' }).getByRole('button', { name: 'Disconnect', exact: true }).click()
    const disconnect = await posted
    expect(disconnect.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Sendcloud disconnected', { exact: true })).toBeVisible()
    await expect(card(page, 'Sendcloud').getByText('Not connected', { exact: true })).toBeVisible()
    await expect(card(page, 'Sendcloud').getByRole('button', { name: 'Connect' })).toBeVisible()
    await expect(page.getByText('Via Sendcloud', { exact: true })).toHaveCount(0)

    // The warning's Connect Sendcloud opens the window on Connect; the button is held until both keys are typed.
    await page.getByRole('button', { name: 'Connect Sendcloud' }).first().click()
    const again = carrierWindow(page, 'Sendcloud')
    const connect = again.getByRole('button', { name: 'Connect Sendcloud' })
    await expect(connect).toHaveAttribute('aria-disabled', 'true')
    await again.getByLabel('Public key').fill('ov2-mock-public')
    await again.getByLabel('Secret key').fill('ov2-mock-private')
    await expect(connect).not.toHaveAttribute('aria-disabled', 'true')
    const connected = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/connect$/)
    await connect.click()
    expect((await connected).headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    await expect(again.getByText('Sendcloud connected', { exact: true })).toBeVisible()
    await expect(again.getByText('Connected', { exact: true }).first()).toBeVisible()
  })

  test('Make a new secret posts once, shows the new secret once, then only its last 4', async ({ page }) => {
    reseed()
    await open(page, '?carrier=SENDCLOUD&tab=webhook')
    const dialog = carrierWindow(page, 'Sendcloud')
    let posts = 0
    page.on('request', (r) => { if (r.method() === 'POST' && /\/webhook-secret\/rotate$/.test(new URL(r.url()).pathname)) posts += 1 })
    await dialog.getByRole('button', { name: /Make a new secret/ }).click()
    const confirm = page.getByRole('dialog', { name: 'Make a new webhook secret?' })
    const answered = page.waitForResponse((r) => r.request().method() === 'POST' && /\/webhook-secret\/rotate$/.test(new URL(r.url()).pathname))
    await confirm.getByRole('button', { name: 'Make a new secret', exact: true }).click()
    const answer = (await (await answered).json()) as { secret?: string }
    const secret = answer.secret ?? ''
    expect(secret.length).toBeGreaterThan(8)
    await expect(confirm).toBeHidden()
    // Shown this once, in the notice.
    await expect(dialog.getByText('New webhook secret made', { exact: true })).toBeVisible()
    await expect(dialog.getByText(secret, { exact: true })).toHaveCount(1)
    expect(posts).toBe(1)

    // Closed and opened again: the secret is gone; only the end stays.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    const listed = page.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/fulfillment\/carriers$/.test(new URL(r.url()).pathname))
    await page.goto(`${PAGE}?carrier=SENDCLOUD&tab=webhook`)
    const list = (await (await listed).json()) as { webhook?: { secretEnd: string | null } }
    const reopened = carrierWindow(page, 'Sendcloud')
    await expect(reopened).toBeVisible()
    expect(await page.content()).not.toContain(secret)
    // The list reads back the end only (an API without the O31 extras sends no webhook: the tab then reads "—").
    if (list.webhook) {
      expect(list.webhook.secretEnd).toBe(secret.slice(-4))
      await expect(reopened.getByText(`••••${secret.slice(-4)}`, { exact: true })).toBeVisible()
    }
    expect(JSON.stringify(list)).not.toContain(secret)
    expect(posts).toBe(1)
  })

  test('Accounts: the main account, Add account posts once with its key and never shows the keys back, Test checks it', async ({ page }) => {
    reseed()
    await open(page, '?carrier=SENDCLOUD&tab=accounts')
    const dialog = carrierWindow(page, 'Sendcloud')
    // Visual pass (O31d): a warehouse → account map; the intro is the toolbar's InfoTip.
    await expect(dialog.getByText('Warehouse → account', { exact: true })).toBeVisible()
    for (const name of ['Warehouse', 'Account', 'Mode', 'Last test', 'Action']) await expect(dialog.getByRole('columnheader', { name, exact: true })).toBeVisible()
    const main = dialog.getByRole('row').filter({ hasText: 'Main account' }).filter({ hasText: 'IT-MAIN' }).first()
    await expect(main.getByText('Main', { exact: true })).toBeVisible()
    await expect(main.getByText(/IT-MAIN/)).toBeVisible()

    // The main account's Test is the connection's own test.
    const mainTest = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/test$/)
    await main.getByRole('button', { name: 'Test Main account' }).click()
    await mainTest
    await expect(dialog.getByText('Main account: connection works', { exact: true })).toBeVisible()

    await dialog.getByRole('button', { name: 'Add account' }).click()
    const card = newAccountCard(dialog)
    await expect(card).toBeVisible()
    const save = card.getByRole('button', { name: 'Save account' })
    await expect(save).toHaveAttribute('aria-description', 'Type a name first.')
    const name = `OV2 shelf ${Date.now().toString(36)}`
    const publicKey = `ov2-pub-${Date.now().toString(36)}`
    const secretKey = `ov2-sec-${Date.now().toString(36)}`
    await card.getByLabel('Name').fill(name)
    await card.getByLabel('Mode').selectOption({ label: 'Live' })
    await card.getByLabel('Public key').fill(publicKey)
    await expect(save).toHaveAttribute('aria-description', 'Paste the public key and the secret key first.')
    const secret = card.getByLabel('Secret key')
    await expect(secret).toHaveAttribute('type', 'password')
    await expect(secret).toHaveAttribute('autocomplete', 'new-password')
    await secret.fill(secretKey)
    await expect(save).not.toHaveAttribute('aria-disabled', 'true')

    let posts = 0
    page.on('request', (r) => { if (r.method() === 'POST' && /\/carriers\/SENDCLOUD\/accounts$/.test(new URL(r.url()).pathname)) posts += 1 })
    const posted = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/accounts$/)
    await save.click()
    const request = await posted
    expect(request.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    expect(request.url()).not.toContain(secretKey)
    expect(request.postDataJSON()).toMatchObject({ accountLabel: name, mode: 'production' })
    await expect(dialog.getByText('Account added', { exact: true })).toBeVisible()
    await expect(card).toBeHidden()
    const added = dialog.getByRole('row').filter({ hasText: name })
    await expect(added).toBeVisible()
    await expect(added.getByText('Live', { exact: true })).toBeVisible()
    await expect(added.getByText('No warehouse', { exact: true })).toBeVisible()
    expect(posts).toBe(1)
    // The keys are nowhere on the page, nor in its address; the form opens empty again.
    const html = await page.content()
    expect(html).not.toContain(secretKey)
    expect(html).not.toContain(publicKey)
    expect(page.url()).not.toContain(secretKey)
    await dialog.getByRole('button', { name: 'Add account' }).click()
    await expect(newAccountCard(dialog).getByLabel('Secret key')).toHaveValue('')
    await newAccountCard(dialog).getByRole('button', { name: 'Cancel' }).click()

    // The new account's own Test, with its key.
    const tested = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/accounts\/[^/]+\/test$/)
    await added.getByRole('button', { name: `Test ${name}` }).click()
    expect((await tested).headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    await expect(dialog.getByText(`${name}: connection works`, { exact: true })).toBeVisible()
    // Last test read after the answer, from a fresh page (no race with the API's write of the outcome).
    await page.reload()
    const again = carrierWindow(page, 'Sendcloud').getByRole('row').filter({ hasText: name })
    await expect(again.getByText(/^Today \d\d:\d\d$/)).toBeVisible()
  })

  test('Services: the live list, Sync services with its key, Add mapping in a stacked modal', async ({ page }) => {
    reseed()
    await open(page, '?carrier=SENDCLOUD&tab=services')
    const dialog = carrierWindow(page, 'Sendcloud')
    await expect(dialog.getByText('Services for Italy · read live from Sendcloud', { exact: true })).toBeVisible()
    const servicesCard = gridCard(dialog, 'Services for Italy')
    for (const name of ['Carrier', 'Service', 'Price to IT']) await expect(servicesCard.getByRole('columnheader', { name, exact: true })).toBeVisible()
    const mappingsCard = gridCard(dialog, 'Default service per channel and warehouse')
    // The seed has no mapping: the card says so instead of an empty grid.
    await expect(mappingsCard.getByText('No mapping yet', { exact: true })).toBeVisible()
    const services = servicesCard.getByRole('row').filter({ has: page.getByRole('gridcell').filter({ hasText: /^€\d/ }) })
    await expect(services.first()).toBeVisible()
    expect(await services.count()).toBeGreaterThan(0)
    await expect(dialog.getByText('A shipping rule that names a service wins over these defaults.', { exact: true })).toBeVisible()
    // No synced time is made up: the list is read live.
    await expect(dialog.getByText(/synced (Today|just now)/)).toHaveCount(0)

    const synced = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/services\/sync$/)
    await dialog.getByRole('button', { name: 'Sync services' }).click()
    expect((await synced).headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    await expect(dialog.getByText('Services synced from Sendcloud', { exact: true })).toBeVisible()

    await dialog.getByRole('button', { name: 'Add mapping' }).click()
    const modal = page.getByRole('dialog', { name: 'Add mapping' })
    await expect(modal).toBeVisible()
    const save = modal.getByRole('button', { name: 'Save mapping' })
    await expect(save).toHaveAttribute('aria-description', 'Pick a service first.')
    await modal.getByLabel('Channel').selectOption({ label: 'eBay' })
    const service = modal.getByLabel('Service')
    // The services are read for the market's country: DE asks Sendcloud for DE, Any market for Italy (and says so).
    const de = page.waitForRequest((r) => r.method() === 'GET' && new URL(r.url()).searchParams.get('toCountry') === 'DE')
    await modal.getByLabel('Market').selectOption({ label: 'DE' })
    await de
    await expect(modal.getByText('Services Sendcloud offers for parcels to DE, read live.')).toBeVisible()
    await modal.getByLabel('Market').selectOption({ label: 'Any market' })
    await expect(modal.getByText(/^Any market: these are Sendcloud's services to Italy\./)).toBeVisible()
    await expect.poll(() => service.locator('option').count()).toBeGreaterThan(1)
    const picked = (await service.locator('option').nth(1).textContent()) ?? ''
    await service.selectOption({ index: 1 })
    const serviceName = picked.split(' · ')[1]!
    const posted = nextPost(page, /\/api\/fulfillment\/carriers\/SENDCLOUD\/mappings$/)
    await save.click()
    const request = await posted
    expect(request.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    expect(request.postDataJSON()).toMatchObject({ channel: 'EBAY', marketplace: 'GLOBAL', warehouseId: null, service: { name: serviceName } })
    await expect(modal).toBeHidden()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Mapping saved', { exact: true })).toBeVisible()
    for (const name of ['Orders from', 'Warehouse', 'Service']) await expect(mappingsCard.getByRole('columnheader', { name, exact: true })).toBeVisible()
    const row = mappingsCard.getByRole('row').filter({ hasText: 'eBay · any market' })
    await expect(row).toBeVisible()
    await expect(row.getByText('Any', { exact: true })).toBeVisible()
    await expect(row.getByText(serviceName, { exact: true })).toBeVisible()
  })

  test('Pickups: the table as drawn, Book a pickup validates (a weekly pickup needs a day), Cancel… asks and Keep it changes nothing', async ({ page }) => {
    reseed()
    await open(page, '?carrier=SENDCLOUD&tab=pickups')
    const dialog = carrierWindow(page, 'Sendcloud')
    await expect(dialog.getByRole('tab', { name: 'Pickups' })).toHaveAttribute('aria-selected', 'true')
    const pickups = gridCard(dialog, 'Pickups')
    await expect(pickups).toBeVisible()
    // The seed has no pickup: the card says so; with pickups, the board's columns.
    const empty = pickups.getByText('No pickups yet', { exact: true })
    await expect(empty.or(pickups.getByRole('columnheader', { name: 'When', exact: true }))).toBeVisible()
    if (!(await empty.count())) {
      for (const h of ['When', 'Time', 'Warehouse', 'Status', 'Last', 'Action']) await expect(pickups.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    await expect(dialog.getByText(/Today's pickups for every carrier are on/)).toBeVisible()

    // The form opens under the table; Book a pickup turns held while it is open.
    await dialog.getByRole('button', { name: /Book a pickup/ }).click()
    const form = dialog.locator('.nds-card').filter({ has: page.getByRole('heading', { name: 'Book a pickup', exact: true }) })
    await expect(form).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Book a pickup/ })).toHaveAttribute('aria-disabled', 'true')
    const book = form.getByRole('button', { name: 'Book pickup', exact: true })

    // Every week (the board's start) shows the seven days; without a day, Book pickup is held and says why.
    await expect(form.getByRole('radio', { name: 'Every week' })).toHaveAttribute('aria-checked', 'true')
    for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) {
      const box = form.getByRole('checkbox', { name: d, exact: true })
      await expect(box).toBeChecked()
      await box.click()
    }
    await expect(book).toHaveAttribute('aria-disabled', 'true')
    await expect(book).toHaveAttribute('aria-description', 'Pick at least one day.')
    let posts = 0
    page.on('request', (r) => { if (r.method() === 'POST' && /\/carriers\/SENDCLOUD\/pickups$/.test(new URL(r.url()).pathname)) posts += 1 })
    await book.click({ force: true })
    await form.getByRole('checkbox', { name: 'Wed', exact: true }).click()
    await expect(book).not.toHaveAttribute('aria-disabled', 'true')

    // From after To is held too.
    await form.getByLabel('From').fill('19:00')
    await expect(book).toHaveAttribute('aria-description', 'From must be before To.')
    await form.getByLabel('From').fill('16:00')

    // Once: the date instead of the days.
    await form.getByRole('radio', { name: 'Once' }).click()
    await expect(form.getByRole('checkbox', { name: 'Wed', exact: true })).toHaveCount(0)
    await expect(form.getByText('Date', { exact: true })).toBeVisible()

    // Cancel closes the form; nothing was sent.
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(form).toBeHidden()
    expect(posts).toBe(0)

    // Cancel… on an open row asks first; Keep it closes the confirm and sends nothing.
    const cancel = pickups.getByRole('button', { name: /^Cancel the pickup/ }).first()
    if (await cancel.count()) {
      let cancels = 0
      page.on('request', (r) => { if (r.method() === 'POST' && /\/pickups\/[^/]+\/cancel$/.test(new URL(r.url()).pathname)) cancels += 1 })
      await cancel.click()
      const confirm = page.getByRole('dialog', { name: 'Cancel this pickup?' })
      await expect(confirm).toBeVisible()
      await confirm.getByRole('button', { name: 'Keep it', exact: true }).click()
      await expect(confirm).toBeHidden()
      await expect(dialog).toBeVisible()
      expect(cancels).toBe(0)
    }
  })

  test('Metrics: 30 days first, the window switch reads that window, Refresh reads fresh and says so', async ({ page }) => {
    await open(page, '?carrier=MANUAL&tab=metrics')
    const dialog = carrierWindow(page, 'Manual labels')
    await expect(dialog.getByRole('tab')).toHaveText(['Connect', 'Metrics'])
    const win = dialog.getByRole('radiogroup', { name: 'Window' })
    await expect(win.getByRole('radio', { name: '30 days' })).toHaveAttribute('aria-checked', 'true')
    await expect(dialog.getByText(/^(Read just now|Saved .* · kept up to 25 h)$/)).toBeVisible()

    const read7 = page.waitForRequest((r) => r.method() === 'GET' && /\/carriers\/MANUAL\/metrics$/.test(new URL(r.url()).pathname) && new URL(r.url()).searchParams.get('windowDays') === '7')
    await win.getByRole('radio', { name: '7 days' }).click()
    expect(new URL((await read7).url()).searchParams.get('fresh')).toBeNull()
    await expect(win.getByRole('radio', { name: '7 days' })).toHaveAttribute('aria-checked', 'true')

    const fresh = page.waitForRequest((r) => r.method() === 'GET' && /\/carriers\/MANUAL\/metrics$/.test(new URL(r.url()).pathname) && new URL(r.url()).searchParams.get('fresh') === '1')
    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click()
    expect(new URL((await fresh).url()).searchParams.get('windowDays')).toBe('7')
    await expect(dialog.getByText('Numbers read again', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Read just now', { exact: true })).toBeVisible()
    // Either the six tiles with the cost note, or the empty state of a window without shipments.
    await expect(dialog.getByText(/Costs here are not converted to EUR yet|No shipments in the last 7 days\./).first()).toBeVisible()
  })

  test('Refresh carrier numbers posts once with its key and says what it rebuilt', async ({ page }) => {
    await open(page)
    const posted = nextPost(page, /\/api\/fulfillment\/carriers\/metrics\/refresh$/)
    await page.getByRole('button', { name: 'Refresh carrier numbers' }).click()
    expect((await posted).headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    await expect(page.getByText('Carrier numbers rebuilt', { exact: true })).toBeVisible()
  })
})

test.describe('Carriers on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('the cards stack and the window is a full-screen sheet', async ({ page }) => {
    await open(page)
    const widths = await page.locator('[role="region"].nds-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
    expect(widths).toHaveLength(3)
    expect(new Set(widths).size).toBe(1)
    // One column: no card sits beside another, and nothing scrolls sideways.
    const lefts = await page.locator('[role="region"].nds-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)))
    expect(new Set(lefts).size).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await cardButton(page, 'SENDCLOUD').click()
    const box = await carrierWindow(page, 'Sendcloud').boundingBox()
    expect(box?.width).toBe(PHONE.width)
  })
})

test.describe('Carriers in dark @outbound', () => {
  test('the window and its stacked confirm follow the dark theme', async ({ page }) => {
    reseed()
    await theme(page, 'dark')
    await open(page, '?carrier=SENDCLOUD&tab=webhook')
    await expectTheme(page, 'dark')
    const dialog = carrierWindow(page, 'Sendcloud')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: /Make a new secret/ }).click()
    const confirm = page.getByRole('dialog', { name: 'Make a new webhook secret?' })
    await expect(confirm).toBeVisible()
    // A light surface on a dark page is the defect this checks (portalled surfaces use opensDark()).
    const bg = await confirm.evaluate((e) => getComputedStyle(e).backgroundColor)
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number)
    expect((r! + g! + b!) / 3).toBeLessThan(100)
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    await expect(dialog).toBeVisible()
  })
})
