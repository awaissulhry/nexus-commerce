/**
 * Outbound v2 ov2/order-customs-activity (U3; boards O09Customs, O09Activity) — the order popup's Customs and Activity
 * tabs by real clicks on the seeded local stack. The file reseeds first and runs in order (it adds notes and ships a
 * parcel).
 *
 *   Customs, blocked (ov2_order_22, eBay, to GB): the hero "Customs: MOSS-KEY-OLV has no HS code" + Add HS code (the
 *     product), the tab flag, Print customs form held with its reason, the line tags, the weight line.
 *   Customs, inside the EU (ov2_order_21, Amazon IT, 2 parcels): "No customs form · IT to IT stays inside the EU" per parcel.
 *   Notes (ov2_order_21, 1 seeded note): typed then clicked Add note (real) → the note shows, the count goes 1 → 2.
 *   Notes, unknown answer (ov2_order_23): a stubbed 503 on the POST → "Not sure if the note was saved", the text kept,
 *     Add note held "Reload to check first" until the notes read (held back here) is back; one POST only.
 *   Activity (ov2_order_21): Mark shipped on the labelled parcel (real) → "Marked shipped · parcel n", "· A teammate" or "· Nexus",
 *     "Label printed → Shipped" under "Today"; the "Tracking to Amazon" card.
 *   Keyboard (ov2_order_24): Tab to the note box, type, Tab to Add note, Enter → the note is added.
 *   Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/order-customs-activity/).
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'order-customs-activity')

const dialog = (page: Page) => page.getByRole('dialog').first()
const card = (page: Page, heading: string) => dialog(page).locator('.nds-card').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })

async function openTab(page: Page, orderId: string, section: 'customs' | 'activity' | 'parcels') {
  await page.goto(outbound(`?order=${orderId}&section=${section}`))
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByText('Reading the order…')).toBeHidden()
  await expect(dialog(page).getByRole('tab', { name: new RegExp(`^${section}`, 'i') })).toHaveAttribute('aria-selected', 'true')
}

async function customsRead(page: Page) {
  await expect(dialog(page).getByText('Reading the customs lines…')).toHaveCount(0)
}

async function notesRead(page: Page) {
  await expect(dialog(page).getByText('Reading the notes…')).toBeHidden()
}

test.describe.serial('Order popup · Customs and Activity @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('O09 Customs, blocked: an HS code missing outside the EU; Print held with its reason; the product link; the weight check', async ({ page }) => {
    await openTab(page, 'ov2_order_22', 'customs')
    await customsRead(page)
    // Layout B: the blocker is said once, in the hero, with its ONE button; the Customs tab carries the flag.
    const hero = dialog(page).getByRole('region', { name: 'Next step' })
    await expect(hero).toContainText('Customs: MOSS-KEY-OLV has no HS code')
    await expect(hero).toContainText('GB is outside the EU: the carrier refuses the parcel without it.')
    const product = hero.getByRole('link', { name: 'Add HS code' })
    await expect(product).toHaveAttribute('href', /\/products\/ov2_product_30$/)
    await expect(product).toHaveAttribute('title', 'Opens Product in Nexus')
    await expect(dialog(page).getByRole('tab', { name: /^Customs.*1 HS code missing/ })).toBeVisible()
    const lines = card(page, 'Customs lines')
    await expect(lines).toContainText("IT to GB, outside the EU · values in EUR, the order's currency")
    const print = lines.getByRole('button', { name: 'Print customs form' })
    await expect(print).toHaveAttribute('aria-disabled', 'true')
    await expect(print).toHaveAttribute('aria-description', 'Set the missing HS code on the product first')
    const key = lines.getByRole('row').filter({ hasText: 'MOSS-KEY-OLV' })
    await expect(key).toContainText('Missing')
    await expect(key).toContainText('CN')
    await expect(lines.getByRole('row').filter({ hasText: 'MOSS-BOOT-BRN-43' })).toContainText('6403.91')
    await expect(lines.getByRole('row').filter({ hasText: 'Declared value' })).toContainText('€241.00')
    // The weight check is one line under the lines (board O09Customs).
    await expect(lines).toContainText('OK')
    await expect(lines).toContainText('From product weights 1.95 kg · weighed at pack 2.0 kg · 2.6 % apart, up to 10 % is fine')
  })

  test('O09 Customs, inside the EU: "No customs form" per parcel, no lines', async ({ page }) => {
    await openTab(page, 'ov2_order_21', 'customs')
    await customsRead(page)
    const none = dialog(page).getByText('No customs form', { exact: true })
    await expect(none).toHaveCount(2)
    await expect(dialog(page)).toContainText('IT to IT stays inside the EU.')
    await expect(card(page, 'Customs lines')).toHaveCount(0)
  })

  test('O09 Notes: typed then clicked Add note saves it; the note shows and the count goes up', async ({ page }) => {
    await openTab(page, 'ov2_order_21', 'activity')
    await notesRead(page)
    const notes = card(page, 'Notes')
    await expect(notes.locator('.nds-card-head .nds-tag')).toHaveText('1')
    await expect(notes).toContainText('Buyer asked for one box per item: split into 2 parcels.')
    const add = notes.getByRole('button', { name: 'Add note' })
    await expect(add).toHaveAttribute('aria-description', 'Type a note first')
    const box = notes.getByLabel('Add a note')
    await box.click()
    await box.pressSequentially('Called the buyer: parcel goes out today.')
    const posted = page.waitForResponse((r) => /\/api\/orders\/ov2_order_21\/notes$/.test(r.url()) && r.request().method() === 'POST')
    await add.click()
    expect((await posted).ok()).toBe(true)
    await expect(notes).toContainText('Called the buyer: parcel goes out today.')
    await expect(notes.locator('.nds-card-head .nds-tag')).toHaveText('2')
    await expect(box).toHaveValue('')
    await expect(dialog(page).getByText('Note added', { exact: true })).toBeVisible()
  })

  test('O09 Notes, unknown answer: "Not sure", the text kept, Add held until the notes are read again; one POST', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/)
    let gate: Promise<void> | null = null
    let open = () => {}
    let posts = 0
    await page.route(/\/api\/orders\/ov2_order_23\/notes$/, async (route) => {
      if (route.request().method() === 'POST') {
        posts += 1
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"upstream"}' })
      }
      if (gate) await gate
      return route.continue()
    })
    await openTab(page, 'ov2_order_23', 'activity')
    await notesRead(page)
    const notes = card(page, 'Notes')
    const box = notes.getByLabel('Add a note')
    const add = notes.getByRole('button', { name: 'Add note' })
    await box.click()
    await box.pressSequentially('Buyer will collect at the depot.')
    gate = new Promise<void>((r) => { open = () => { gate = null; r() } })
    await add.click()
    await expect(dialog(page).getByText('Not sure if the note was saved', { exact: true })).toBeVisible()
    await expect(box).toHaveValue('Buyer will collect at the depot.')
    await expect(add).toHaveAttribute('aria-disabled', 'true')
    await expect(add).toHaveAttribute('aria-description', 'Reload to check first')
    await add.click({ force: true })
    expect(posts).toBe(1)
    open()
    await expect(add).not.toHaveAttribute('aria-disabled', 'true')
    await expect(box).toHaveValue('Buyer will collect at the depot.')
    expect(posts).toBe(1)
  })

  test('O09 Activity: a real Mark shipped shows under "Today" as "Marked shipped · <who>"; no whole-order feed card', async ({ page }) => {
    await openTab(page, 'ov2_order_21', 'parcels')
    const shipped = page.waitForResponse((r) => /\/shipments\/[^/]+\/mark-shipped$/.test(r.url()) && r.request().method() === 'POST')
    await dialog(page).getByRole('button', { name: 'Mark shipped', exact: true }).click()
    expect((await shipped).ok()).toBe(true)
    // The audit row is written just after the answer: read the order again until it is there.
    const feed = () => card(page, 'What happened')
    await expect(async () => {
      await openTab(page, 'ov2_order_21', 'activity')
      await expect(feed()).toContainText('Marked shipped', { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    const step = feed().locator('.nds-timeline-step').filter({ hasText: 'Marked shipped' }).first()
    await expect(step).toContainText(/Marked shipped · parcel [12]/)
    await expect(feed().getByRole('heading', { name: 'Today', exact: true })).toBeVisible()
    await expect(step).toContainText(/\d\d:\d\d · (A teammate|Nexus)/)
    await expect(step).toContainText('Label printed → Shipped')
    await expect(feed()).toContainText('Newest first, by day')
    await expect(card(page, 'Whole-order feed')).toHaveCount(0)
    await expect(card(page, 'Tracking to Amazon')).toBeVisible()
  })

  test('keyboard: Tab to the note box, type, Tab to Add note, Enter adds it', async ({ page }) => {
    await openTab(page, 'ov2_order_24', 'activity')
    await notesRead(page)
    await dialog(page).getByRole('tab', { name: /^Activity/ }).focus()
    let tabs = 0
    while (!(await page.evaluate(() => document.activeElement?.id === 'ac-new')) && tabs < 40) { await page.keyboard.press('Tab'); tabs += 1 }
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('ac-new')
    await page.keyboard.type('Packed with extra padding.')
    await page.keyboard.press('Tab')
    await expect(card(page, 'Notes').getByRole('button', { name: 'Add note' })).toBeFocused()
    const posted = page.waitForResponse((r) => /\/api\/orders\/ov2_order_24\/notes$/.test(r.url()) && r.request().method() === 'POST')
    await page.keyboard.press('Enter')
    expect((await posted).ok()).toBe(true)
    await expect(card(page, 'Notes')).toContainText('Packed with extra padding.')
  })

  test('looks: 1440 and 390, light and dark', async ({ page }) => {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      for (const mode of ['light', 'dark'] as const) {
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await openTab(page, 'ov2_order_22', 'customs')
        await expectTheme(page, mode)
        await customsRead(page)
        await expect(card(page, 'Customs lines')).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `customs-${size}-${mode}.png`) })
        await openTab(page, 'ov2_order_21', 'activity')
        await notesRead(page)
        await page.screenshot({ path: join(SHOTS, `activity-${size}-${mode}.png`) })
      }
    }
  })
})
