/**
 * Outbound v2 — R11, the app shell (lead ruling 2026-12-11; audit/pick-pack.md findings 4, 5, the Ask AI button, the
 * Keyboard walk). Real keys and real layout on the local stack, reads only (it never reseeds and never writes):
 *   - one blue: a page's primary button is the DS primary (#134da3 light), not the shell's old blue-600;
 *   - dark: the page ground is the board's navy (#14223a) and primary text and links on cards read at ≥ 4.5:1;
 *   - Ask AI never covers a page control (1440: the pick list, the queue, /orders at the top, middle and end of the
 *     scroll; 390: the pick list's floor action bar);
 *   - Tab across the rail: one stop per rail control, every stop a real control with a visible ring;
 *   - the shell's phone controls are 44 px.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts shell-r11.spec.ts --workers=1
 */
import type { Page } from '@playwright/test'
import { WORKSPACE } from './_fixtures/env'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const WORKSPACE_PATH = `/w/${WORKSPACE}`

/** Every write is refused and counted (the count must stay 0). */
async function readOnly(page: Page): Promise<string[]> {
  const writes: string[] = []
  await page.route(/\/api\//, async (route) => {
    const req = route.request()
    if (req.method() === 'GET') return route.fallback()
    if (/\/shipments\/bulk-rates$/.test(req.url())) {
      const ids = (req.postDataJSON() as { ids: string[] }).ids
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: ids.map((id) => ({ id, error: 'No carrier offers a rate for this parcel.' })) }) })
    }
    writes.push(`${req.method()} ${new URL(req.url()).pathname}`)
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Read-only test' }) })
  })
  return writes
}

/** The page controls the Ask AI button overlaps, measured on the part of each control that is really on screen. */
function controlsUnderAskAi(page: Page) {
  return page.evaluate(() => {
    const fab = document.querySelector('[data-nds-fab]')?.getBoundingClientRect()
    if (!fab) return ['(no Ask AI button)']
    const main = document.getElementById('main-content')!.getBoundingClientRect()
    const hits: string[] = []
    for (const el of document.querySelectorAll('#main-content button, #main-content a[href], #main-content input, #main-content select, #main-content [role="tab"]')) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue
      // The visible part: clipped by the page's scroll area and the window.
      const top = Math.max(r.top, main.top, 0), bottom = Math.min(r.bottom, main.bottom, window.innerHeight)
      const left = Math.max(r.left, main.left, 0), right = Math.min(r.right, main.right, window.innerWidth)
      if (bottom <= top || right <= left) continue
      if (right > fab.left && left < fab.right && bottom > fab.top && top < fab.bottom) hits.push((el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40))
    }
    return hits
  })
}

async function scrollMain(page: Page, where: 'top' | 'middle' | 'end') {
  await page.evaluate((w) => {
    for (const el of [document.getElementById('main-content'), ...document.querySelectorAll('#main-content .ag-body-viewport')] as HTMLElement[]) {
      if (!el) continue
      el.scrollTop = w === 'top' ? 0 : w === 'end' ? el.scrollHeight : (el.scrollHeight - el.clientHeight) / 2
    }
  }, where)
  await page.waitForTimeout(250)
}

/**
 * A primary button of the page: the page's own when the data draws one, else a DS probe button placed in the page's
 * content (it reads the same cascade: the tokens the shell hands the page). Returns its locator.
 */
async function pagePrimary(page: Page) {
  await page.waitForTimeout(1500)
  const own = page.locator('#main-content .nds-btn.primary:visible').first()
  if (await own.count()) return own
  await page.evaluate(() => {
    const b = document.createElement('button')
    b.className = 'nds-btn primary'
    b.id = 'r11-probe'
    b.textContent = 'Probe'
    document.querySelector('#main-content h1')!.after(b)
  })
  return page.locator('#r11-probe')
}

/** The To pick read: the real answer, or — when the seed has nothing to pick — one stub parcel, so the floor bar draws. */
async function somethingToPick(page: Page) {
  await page.route(/\/api\/fulfillment\/pick-list\?status=DRAFT/, async (route) => {
    const res = await route.fetch()
    const body = await res.json() as { warehouses: { shipments: unknown[] }[] }
    if (body.warehouses?.some((w) => w.shipments.length > 0)) return route.fulfill({ response: res, json: body })
    const shipment = {
      shipmentId: 'r11-stub', status: 'READY_TO_PICK', orderId: null, orderRef: '402-0000000-0000001', orderChannel: 'AMAZON',
      customerName: 'Stub Buyer', marketplace: 'IT', pickBatch: null, createdAt: new Date().toISOString(), carrierCode: 'SENDCLOUD',
      itemCount: 1, totalUnits: 1,
      items: [{ shipmentItemId: 'r11-i1', productId: null, sku: 'R11-STUB-SKU', productName: 'Stub item', quantity: 1, location: { locationCode: 'IT-MAIN', binCode: 'A-01-1', onHand: 3, available: 3 } }],
    }
    await route.fulfill({ response: res, json: { warehouses: [{ warehouseId: null, code: 'IT-MAIN', name: 'IT-MAIN', shipmentCount: 1, shipments: [shipment] }], totals: { warehouses: 1, shipments: 1, items: 1, units: 1 } } })
  })
}

const CONTRAST = `
  (() => {
    const rgb = (c) => (c.match(/[\\d.]+/g) || []).slice(0, 3).map(Number)
    const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100 }
    const ground = (el) => { for (let n = el; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (bg && !/rgba\\(.*, 0\\)$/.test(bg) && bg !== 'transparent') return bg } return 'rgb(255, 255, 255)' }
    return { ratio, ground }
  })()`

test.describe('R11 shell @outbound', () => {
  test('light: a page primary button is the DS primary #134da3 (one blue with the tabs)', async ({ page }) => {
    const writes = await readOnly(page)
    await theme(page, 'light')
    await page.goto(outbound('/pick-list'))
    await expectTheme(page, 'light')
    await expect(page.locator('h1').first()).toBeVisible()
    const primary = await pagePrimary(page)
    expect(await primary.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(19, 77, 163)')
    expect(await page.locator('#main-content').evaluate((el) => getComputedStyle(el).getPropertyValue('--nds-primary').trim().toLowerCase())).toBe('#134da3')
    // The rail's current item takes the same blue.
    expect(await page.locator('.h10-rail .h10-item.on').first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(19, 77, 163)')
    expect(writes).toEqual([])
  })

  test('dark: the navy ground; primary button text, links on a card and the rail item read at ≥ 4.5:1', async ({ page }) => {
    const writes = await readOnly(page)
    await theme(page, 'dark')
    await page.goto(outbound(''))
    await expectTheme(page, 'dark')
    await expect(page.locator('#main-content .ag-row a').first()).toBeVisible()
    await pagePrimary(page)
    const m = await page.evaluate((code) => {
      const { ratio, ground } = eval(code) as { ratio: (a: string, b: string) => number; ground: (el: Element) => string }
      const host = document.querySelector('.app-rail-host')!
      const btn = [...document.querySelectorAll('#main-content .nds-btn.primary')].find((b) => b.getBoundingClientRect().width > 0)!
      const link = document.querySelector('#main-content .ag-row a')!
      const on = document.querySelector('.h10-rail .h10-item.on')!
      const cs = (el: Element) => getComputedStyle(el)
      return {
        ground: cs(host).backgroundColor,
        button: { fg: cs(btn).color, bg: cs(btn).backgroundColor, ratio: ratio(cs(btn).color, cs(btn).backgroundColor) },
        link: { fg: cs(link).color, bg: ground(link), ratio: ratio(cs(link).color, ground(link)) },
        rail: { fg: cs(on).color, bg: cs(on).backgroundColor, ratio: ratio(cs(on).color, cs(on).backgroundColor) },
      }
    }, CONTRAST)
    console.log(`R11 dark measures: ${JSON.stringify(m)}`)
    expect(m.ground).toBe('rgb(20, 34, 58)')
    expect(m.button.ratio).toBeGreaterThanOrEqual(4.5)
    expect(m.link.ratio).toBeGreaterThanOrEqual(4.5)
    expect(m.rail.ratio).toBeGreaterThanOrEqual(4.5)
    expect(writes).toEqual([])
  })

  for (const path of [outbound('/pick-list'), outbound(''), `${WORKSPACE_PATH}/orders`]) {
    test(`1440: Ask AI covers no page control on ${path.replace(WORKSPACE_PATH, '') || '/'} (top, middle, end of the scroll)`, async ({ page }) => {
      const writes = await readOnly(page)
      await page.setViewportSize(DESKTOP)
      await page.goto(path)
      await expect(page.locator('[data-nds-fab]')).toBeVisible()
      await expect(page.locator('h1').first()).toBeVisible()
      await page.waitForTimeout(800)
      for (const where of ['top', 'middle', 'end'] as const) {
        await scrollMain(page, where)
        expect(await controlsUnderAskAi(page), where).toEqual([])
      }
      // The button sits in the strip under the page, not over it.
      const gap = await page.evaluate(() => document.querySelector('[data-nds-fab]')!.getBoundingClientRect().top - document.getElementById('main-content')!.getBoundingClientRect().bottom)
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(writes).toEqual([])
    })
  }

  test('390: Ask AI sits under the pick list\'s floor action bar, never on "Mark all … picked"', async ({ page }) => {
    const writes = await readOnly(page)
    await somethingToPick(page)
    await page.setViewportSize(PHONE)
    await page.goto(outbound('/pick-list'))
    await expect(page.locator('[data-nds-fab]')).toBeVisible()
    const bar = page.locator('.nds-floor-frame-actions').first()
    await expect(bar).toBeVisible()
    for (const where of ['top', 'end'] as const) {
      await scrollMain(page, where)
      expect(await controlsUnderAskAi(page), where).toEqual([])
      const [b, f] = await Promise.all([bar.boundingBox(), page.locator('[data-nds-fab]').boundingBox()])
      expect(b!.y + b!.height, 'the bar ends above the button').toBeLessThanOrEqual(f!.y + 0.5)
    }
    expect(writes).toEqual([])
  })

  test('Tab across the rail: one stop per rail control, each a real control with a visible ring', async ({ page }) => {
    const writes = await readOnly(page)
    await page.goto(outbound('/pick-list'))
    await expect(page.locator('h1').first()).toBeVisible()
    const controls = await page.locator('.h10-rail a[href], .h10-rail button').evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).display !== 'none').length)
    // Start just before the rail: focus the last control of the top bar, then walk.
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
    const stops: { tag: string; inRail: boolean; name: string; ring: boolean }[] = []
    let enteredRail = false
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab')
      const s = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        const cs = getComputedStyle(el)
        const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== 'none' && cs.boxShadow !== '')
        if (el.tagName === 'NEXTJS-PORTAL') return null
        return { tag: el.tagName.toLowerCase(), inRail: !!el.closest('.h10-rail'), name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30), ring }
      })
      if (!s) continue // Next's dev overlay (dev server only; not in a built app)
      if (s.inRail) enteredRail = true
      if (enteredRail && !s.inRail) break
      if (enteredRail) stops.push(s)
      if (!enteredRail && s.tag !== 'a' && s.tag !== 'button' && s.tag !== 'input') stops.push(s) // a non-control stop before the rail counts too
    }
    console.log(`R11 rail Tab stops: ${stops.length} (rail controls ${controls}) ${JSON.stringify(stops.map((x) => x.name))}`)
    const strays = stops.filter((x) => !['a', 'button', 'input'].includes(x.tag))
    expect(strays, 'no Tab stop on a container').toEqual([])
    expect(stops.filter((x) => !x.ring).map((x) => x.name), 'every stop shows a ring').toEqual([])
    expect(stops.length).toBe(controls)
    expect(writes).toEqual([])
  })

  test('390: the shell\'s phone controls are 44 px (area menu toggle, its rows, the top bar buttons)', async ({ page }) => {
    const writes = await readOnly(page)
    await page.setViewportSize(PHONE)
    await page.goto(outbound('/pick-list'))
    const toggle = page.getByRole('button', { name: /^Expand .*navigation$/i })
    await expect(toggle).toBeVisible()
    const size = (sel: import('@playwright/test').Locator) => sel.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })
    expect(await size(toggle)).toEqual({ w: 44, h: 44 })
    const bar = await page.locator('.nds-topbar button, .nds-topbar a[href]').evaluateAll((els) => els
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
      .map((el) => { const r = el.getBoundingClientRect(); return { name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), h: Math.round(r.height), w: Math.round(r.width) } }))
    console.log(`R11 top bar at 390: ${JSON.stringify(bar)}`)
    expect(bar.filter((c) => c.h < 44 || c.w < 44), 'top bar controls under 44 px').toEqual([])
    await toggle.click()
    const menu = page.getByRole('navigation', { name: 'Outbound navigation' })
    await expect(menu).toBeVisible()
    const rows = await menu.getByRole('link').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(44)
    expect(writes).toEqual([])
  })
})
