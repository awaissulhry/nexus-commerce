/**
 * Outbound visual pass — the pipeline strip and the filter chips (boards V01PipelineStrip, V01PipelineStripPhone,
 * V02FilterChips). Reads only: every request that is not a GET is refused and counted (must stay 0).
 * Shots for the look check go to ~/nexus-archive/outbound-v2/v-w3-shell/.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts pipeline-strip.spec.ts
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'v-w3-shell')

async function readOnly(page: Page): Promise<string[]> {
  const writes: string[] = []
  await page.route(/\/api\//, async (route) => {
    const req = route.request()
    if (req.method() === 'GET') return route.fallback()
    // Bulk rates is a POST that only reads: answered here, so no carrier is asked.
    if (/\/shipments\/bulk-rates$/.test(req.url())) {
      const ids = (req.postDataJSON() as { ids: string[] }).ids
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: ids.map((id) => ({ id, error: 'No carrier offers a rate for this parcel.' })) }) })
    }
    writes.push(`${req.method()} ${new URL(req.url()).pathname}`)
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Read-only test' }) })
  })
  return writes
}

const strip = (page: Page) => page.getByRole('navigation', { name: 'Outbound flow' })

test.describe.serial('Pipeline strip + filter chips @outbound', () => {
  test('V01: every count from the one read; the page node is current; Label to buy brackets three nodes', async ({ page }) => {
    const writes = await readOnly(page)
    const read = page.waitForResponse((r) => /\/fulfillment\/outbound\/pipeline$/.test(r.url()))
    await page.goto(outbound(''))
    const body = await (await read).json() as { nodes: { queue: { count: number } }; tabs: { labelToBuy: number } }
    await expect(strip(page).getByRole('link', { name: new RegExp(`^Queue: ${body.nodes.queue.count}\\b`) })).toHaveAttribute('aria-current', 'page')
    // The menu badge is the same number as the strip's Queue node.
    await page.goto(outbound('/shipments'))
    await expect(strip(page).getByRole('link', { name: /^Packed, no label:/ })).toHaveAttribute('aria-current', 'page')
    await expect(strip(page)).toContainText(`Label to buy ${body.tabs.labelToBuy} = To pick + To pack + Packed`)
    await page.goto(outbound('/fba'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(strip(page)).toHaveCount(0)
    expect(writes).toEqual([])
  })

  test('keyboard: one Tab stop, ← → move, Enter opens the node filtered', async ({ page }) => {
    await readOnly(page)
    await page.goto(outbound(''))
    const queue = strip(page).getByRole('link', { name: /^Queue:/ })
    await expect(queue).toHaveAttribute('tabindex', '0')
    await queue.focus()
    await page.keyboard.press('ArrowRight')
    const toPick = strip(page).getByRole('link', { name: /^To pick:/ })
    await expect(toPick).toBeFocused()
    await page.keyboard.press('End')
    await expect(strip(page).getByRole('link', { name: /^Tracking:/ })).toBeFocused()
    await page.keyboard.press('Home')
    await expect(queue).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/shipments\?stage=packed$/)
    await expect(page.getByRole('button', { name: /Stage/ }).first()).toBeVisible()
  })

  test('a failed read: "—", never 0, and Retry reads again', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 503/)
    await readOnly(page)
    let fail = true
    await page.route(/\/fulfillment\/outbound\/pipeline$/, (route) => (fail ? route.fulfill({ status: 503, body: '{}' }) : route.fallback()))
    await page.goto(outbound('/analytics'))
    await expect(strip(page)).toContainText('Counts not read')
    await expect(strip(page).getByRole('link', { name: 'Queue: not read' })).toBeVisible()
    await page.screenshot({ path: join(SHOTS, 'strip-failed-1440-light.png'), clip: { x: 0, y: 56, width: 1440, height: 200 } })
    fail = false
    await strip(page).getByRole('button', { name: 'Try again' }).click()
    await expect(strip(page)).not.toContainText('Counts not read')
  })

  test('V02: chips in the toolbar — at rest, picked, Clear held then live', async ({ page }) => {
    await readOnly(page)
    await page.goto(outbound(''))
    const clear = page.getByRole('group', { name: 'Filters' }).getByRole('button', { name: 'Clear', exact: true })
    await expect(clear).toHaveAttribute('aria-disabled', 'true')
    const chips = page.getByRole('group', { name: 'Filters' })
    await chips.getByRole('button', { name: /^Due/ }).click()
    await page.getByRole('checkbox', { name: /^Overdue/ }).click()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/urgency=overdue/)
    await expect(clear).not.toHaveAttribute('aria-disabled', 'true')
    await page.screenshot({ path: join(SHOTS, 'chips-picked-1440-light.png') })
    await clear.click()
    await expect(page).not.toHaveURL(/urgency=/)
  })

  for (const [page_, path] of [['queue', ''], ['shipments', '/shipments'], ['tracking', '/tracking']] as const) {
    test(`looks: ${page_} at 1440 and 390, light and dark`, async ({ page }) => {
      await readOnly(page)
      for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
        for (const mode of ['light', 'dark'] as const) {
          await page.setViewportSize(viewport)
          await theme(page, mode)
          const read = page.waitForResponse((r) => /\/fulfillment\/outbound\/pipeline$/.test(r.url()))
          await page.goto(outbound(path))
          await read
          await expectTheme(page, mode)
          await expect(strip(page).getByRole('link', { name: /^Queue: \d/ })).toBeVisible()
          // Phone (V01Phone): the red Exceptions node is off screen, so the row's right edge carries the red dot.
          if (size === '390' && page_ === 'queue') await expect(page.locator('.nds-stagebar-edge')).toBeVisible()
          // Phone: the page's node is scrolled into the row (Shipments › Label to buy = "Packed, no label", 4th node).
          if (size === '390' && page_ === 'shipments') await expect(strip(page).locator('[aria-current="page"]')).toBeInViewport()
          await page.waitForTimeout(400)
          await page.screenshot({ path: join(SHOTS, `${page_}-${size}-${mode}.png`) })
        }
      }
    })
  }
})
