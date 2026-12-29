/**
 * Outbound v2 ov2/order-modal-frame (U3; boards O07, O10) — the order popup frame by real keys and clicks: a queue row
 * opens it with focus inside, the first Esc closes it and gives focus back to the row (C's NEED); J / K walk the tab's
 * list ("n of m · Ready to ship"); ←/→ move between the tabs (`&section=`); O10a "Reading the order…" while it is read;
 * O10b "Could not read this order" with the row's words in the header, Try again reads again (both in the hero,
 * Layout B); the hero's ONE button (Release) runs (Buy label / Enter tracking: order-parcels.spec.ts). The file reseeds first. Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/order-modal-frame/).
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

// The local stack's script (the release test changes a held order: the file starts from a fresh seed).
const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')

const dialog = (page: Page) => page.getByRole('dialog').first()
const firstRow = (page: Page) => page.getByRole('grid').locator('.ag-row:has([col-id="order"])').first()

async function openFirst(page: Page, tab = 'ready') {
  await page.goto(outbound(`?tab=${tab}`))
  if ((page.viewportSize()?.width ?? 1440) <= 760) {
    // A phone shows the card list, not the grid: the card's order number opens the popup.
    const card = page.getByRole('list', { name: 'Ship queue' }).getByRole('listitem').first()
    await expect(card).toBeVisible()
    await card.getByRole('link').first().click()
    await expect(page).toHaveURL(/[?&]order=ov2_order_\d+/)
    await expect(dialog(page)).toBeVisible()
    return card
  }
  const row = firstRow(page)
  await expect(row).toBeVisible()
  await row.getByRole('gridcell').nth(2).click()
  await expect(page).toHaveURL(/[?&]order=ov2_order_\d+/)
  await expect(dialog(page)).toBeVisible()
  return row
}

test.describe('Order popup frame @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })

  test('opens with focus inside; the first Esc closes it and focus goes back to the row', async ({ page }) => {
    const row = await openFirst(page)
    const ref = (await row.getByRole('gridcell').nth(1).innerText()).split('\n')[0].trim()
    await expect(dialog(page).getByText('Reading the order…')).toBeHidden()
    await expect(dialog(page)).toContainText(/1 of \d+ · Ready to ship/)
    if (ref) await expect(dialog(page)).toContainText(ref)
    expect(await dialog(page).evaluate((d) => d.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/order=/)
    await expect(dialog(page)).toBeHidden()
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="row"], [role="gridcell"], .ag-row'))).toBe(true)
  })

  test('J and K walk the tab list; ←/→ move between the tabs', async ({ page }) => {
    await openFirst(page)
    const first = new URL(page.url()).searchParams.get('order')
    await page.keyboard.press('j')
    await expect(dialog(page)).toContainText(/2 of \d+ · Ready to ship/)
    await expect(page).not.toHaveURL(new RegExp(`order=${first}(&|$)`))
    await page.keyboard.press('k')
    await expect(page).toHaveURL(new RegExp(`order=${first}(&|$)`))
    await dialog(page).getByRole('tab', { name: 'Overview' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page).toHaveURL(/section=parcels/)
    await expect(dialog(page).getByRole('tab', { name: /Parcels/ })).toHaveAttribute('aria-selected', 'true')
  })

  test('O10a: "Reading the order…" while read; O10b: the read fails, the header keeps the row, Try again reads again', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    let fail = true
    await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_\d+$/, async (route) => {
      await new Promise((r) => setTimeout(r, 600))
      if (fail) await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' })
      else await route.continue()
    })
    await openFirst(page)
    await expect(dialog(page).getByText('Reading the order…')).toBeVisible()
    await expect(dialog(page).getByText('Could not read this order')).toBeVisible()
    await expect(dialog(page)).toContainText('From the Ship queue row:')
    // R-V1: the server's own words ("boom"), in the hero, with Try again.
    await expect(dialog(page)).toContainText('boom')
    fail = false
    await dialog(page).getByRole('button', { name: 'Try again' }).click()
    await expect(dialog(page).getByText('Reading the order again…')).toBeVisible()
    await expect(dialog(page).getByText('Could not read this order')).toBeHidden()
    await expect(dialog(page).getByRole('tab', { name: 'Overview' })).toBeVisible()
  })

  test('the hero\'s ONE button of a held order releases it; the Parcels tab carries the "On hold" flag', async ({ page }) => {
    await openFirst(page, 'held')
    await expect(dialog(page).getByRole('tab', { name: /Parcels.*On hold/ })).toBeVisible()
    const release = dialog(page).getByRole('region', { name: 'Next step' }).getByRole('button', { name: 'Release', exact: true })
    await expect(release).toBeVisible()
    await release.click()
    await expect(dialog(page).getByText('Order released')).toBeVisible()
  })

  test('looks: 1440 and 390, light and dark', async ({ page }) => {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      for (const mode of ['light', 'dark'] as const) {
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await openFirst(page)
        await expectTheme(page, mode)
        await expect(dialog(page).getByRole('tab', { name: 'Overview' })).toBeVisible()
        await expect(dialog(page).getByText('Reading the order…')).toBeHidden()
        await page.screenshot({ path: join(homedir(), 'nexus-archive', 'outbound-v2', 'order-modal-frame', `frame-${size}-${mode}.png`) })
        await dialog(page).getByRole('button', { name: 'More actions for this order' }).click()
        await page.screenshot({ path: join(homedir(), 'nexus-archive', 'outbound-v2', 'order-modal-frame', `menu-${size}-${mode}.png`) })
        await page.keyboard.press('Escape')
      }
    }
  })
})
