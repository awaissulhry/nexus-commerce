/**
 * Outbound v2 ov2/ds-parts — the new DS grid parts on the catalog page (/design-system, "Outbound grid parts"), with real
 * clicks and keys: Select all matching, the sheet `?` key hint (click pins, Esc closes), the pager glyph (focus shows
 * the keys), both bulk results (Esc closes and returns focus). Runs on the local Outbound v2 stack only (the harness
 * config signs in and checks the stack's nonce).
 */
import { expect, test, type Page } from '@playwright/test'

const WS = process.env.OUTBOUND_WORKSPACE ?? 'nexus_legacy_workspace'

async function openExample(page: Page) {
  const errors: string[] = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(`/w/${WS}/design-system`)
  const box = page.locator('#outbound-grid-parts-example')
  await box.scrollIntoViewIfNeeded()
  await expect(box).toBeVisible()
  return { box, errors }
}

test.describe('@outbound DS parts', () => {
  test('Select all matching takes every matching row', async ({ page }) => {
    const { box, errors } = await openExample(page)
    await expect(box.getByText('Selected 50 of 50 on this page')).toBeVisible()
    await box.getByRole('button', { name: 'Select all 64 matching' }).click()
    await expect(box.getByText('All 64 matching orders are selected')).toBeVisible()
    await expect(box.getByRole('button', { name: 'Select all 64 matching' })).toHaveCount(0)
    // Fewer than the page ticked: no offer.
    await box.getByRole('button', { name: 'Tick 3' }).click()
    await expect(box.getByText('Selected 3 of 50 on this page')).toBeVisible()
    await expect(box.getByRole('button', { name: /Select all/ })).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('the sheet ? pins the keys on a click and Esc closes them; the pager glyph shows them on focus', async ({ page }) => {
    const { box, errors } = await openExample(page)
    const help = box.locator('button.nds-grid-sheet-help')
    await help.click()
    await expect(help).toHaveAttribute('aria-expanded', 'true')
    await expect(help).toHaveAttribute('aria-label', 'Hide the keyboard shortcuts')
    await expect(page.locator('.h10-tip[role=tooltip]')).toContainText('Keys: / Search · j Next row')
    const tip = page.locator('.h10-tip[role=tooltip]')
    // Esc closes the tip, though the button keeps focus.
    await page.keyboard.press('Escape')
    await expect(tip).toHaveCount(0)
    await expect(help).toHaveAttribute('aria-expanded', 'false')
    await expect(help).toBeFocused()
    // A click pins it again; a second click closes it, with the pointer still on the button.
    await help.click()
    await expect(tip).toContainText('Keys: / Search')
    await help.click()
    await expect(tip).toHaveCount(0)
    // Leave and come back: hover shows it again.
    await page.mouse.move(0, 0)
    await help.hover()
    await expect(tip).toContainText('Keys: / Search')
    await page.mouse.move(0, 0)
    const glyph = box.locator('.nds-grid-pager .info')
    await glyph.focus()
    await expect(tip).toContainText('Keys: / Search')
    // Esc hides the pager tip while the glyph keeps focus; the next focus shows it again (B's note, 2026-12-10).
    await page.keyboard.press('Escape')
    await expect(tip).toHaveCount(0)
    await expect(glyph).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(glyph).toBeFocused()
    await expect(tip).toContainText('Keys: / Search')
    expect(errors).toEqual([])
  })

  test('bulk results: failed list with Retry, every row with tags; Esc returns focus to the opener', async ({ page }) => {
    const { box, errors } = await openExample(page)
    const opener = box.getByRole('button', { name: 'Show a failed list' })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: '3 orders got no shipment' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('402-6630112-7781045 — Shipment already exists')
    await expect(dialog.getByRole('button', { name: 'Retry 3 failed' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()

    await box.getByRole('button', { name: 'Show every row' }).click()
    const all = page.getByRole('dialog', { name: '1 of 2 labels bought · €6.20' })
    await expect(all.getByText('Bought', { exact: true })).toBeVisible()
    await expect(all.getByText('Failed', { exact: true })).toBeVisible()
    await expect(all.locator('.nds-modal-f').getByRole('button', { name: 'Close' })).toHaveCount(0)
    await all.getByRole('button', { name: 'Retry failed (1) · €6.20' }).click()
    await expect(all).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
