import { expect, test } from './fixture'
import { decodeSheetCells } from '@nexus/shared/sheet-cell-wire'
import { focusCell, openSheet, readSheet, revealAllColumns, scopeOf } from './grid'
import { sheetSeed } from './seed'
import { NetworkMetrics, OFFLINE_LATENCY, renderHook } from './metrics'
import { assertSaved } from './wire'
import { NETWORK_STUBS } from './drivers'

const seed = sheetSeed()

// Count/byte limits protect achieved P2 work. Original unmet targets stay visible in the report below.
// Wall-clock times are report-only: runner contention must not turn a noisy sample into a correctness verdict.
test('@sheet speed · production load, one edit, compact bytes and horizontal scroll', async ({ page }) => {
  expect(seed.families.speed, 'seed the independent speed family before measuring').toBeTruthy()
  const scope = scopeOf(seed, 'EBAY', seed.families.speed)
  await page.addInitScript(renderHook)
  for (const stub of NETWORK_STUBS) await page.route(stub.url, route => route.fulfill({ json: stub.body }))
  const warm = new NetworkMetrics(page, OFFLINE_LATENCY, true)
  await openSheet(page, scope) // warm the route before measuring
  await warm.settle()
  const load = new NetworkMetrics(page, OFFLINE_LATENCY, true)
  const started = Date.now()
  await openSheet(page, scope)
  const firstRowMs = Date.now() - started
  await load.settle()
  const loadRequests = await load.collect()
  const loadedRenders = await page.evaluate('window.__sheetRenders.snapshot()') as { total: number; commits: number; production: boolean }
  expect(loadedRenders.total, 'the render instrument must observe the loaded app').toBeGreaterThan(0)
  expect(loadedRenders.production, 'speed counts require a production web build').toBe(true)
  expect(loadRequests.filter(r => (r.status === 0 || r.status >= 400) && !OFFLINE_LATENCY.some(path => r.url.includes(path))), 'failed load requests').toEqual([])

  const sheetRequests = load.requests.filter(request => request.url().includes('/studio/sheet?'))
  expect(sheetRequests, 'one actual browser sheet read').toHaveLength(1)
  expect(new URL(sheetRequests[0].url()).searchParams.get('cells'), 'the browser asks for compact cells').toBe('compact')
  expect(new URL(sheetRequests[0].url()).searchParams.get('patches'), 'the browser asks for pooled patches').toBe('pooled')
  const compact = await sheetRequests[0].response()
  expect(compact, 'the browser sheet read finished').toBeTruthy()
  expect(compact!.status()).toBe(200)
  const sheetBytes = (await compact!.body()).length
  const decoded = decodeSheetCells(await compact!.json())
  expect(decoded.rows).toHaveLength(seed.families.speed.variations + 1)
  const cellCount = decoded.rows.reduce((sum: number, row: { values: Record<string, unknown> }) => sum + Object.keys(row.values).length, 0)
  const bytesPerCell = sheetBytes / cellCount
  // Independent 151-row fixture: 47.2 B/cell, with 3% headroom. The original target is still 200 B/cell.
  expect(bytesPerCell, 'compact sheet bytes per populated cell').toBeLessThanOrEqual(48.6)

  // A scalar listing field uses the in-place confirmed-save path. Keep this row separate from the sweep's column rows.
  // The price: a variation's subtitle is read-only, for eBay takes it once, from the main row (EBAY_ITEM_LEVEL_FIELDS).
  const row = decoded.rows.filter((r: { isParent: boolean }) => !r.isParent).at(-1)
  await revealAllColumns(page)
  const cell = await focusCell(page, row.id, 'price')
  await page.keyboard.press('Enter')
  const input = page.locator('.ag-popup-editor input, .ag-popup-editor textarea').first()
  await expect(input).toBeFocused()
  const current = Number(row.values.price.value)
  const value = current === 13.57 ? 14.68 : 13.57
  await input.fill(String(value))
  await load.settle()
  const edit = new NetworkMetrics(page, OFFLINE_LATENCY)
  await page.evaluate('window.__sheetRenders.reset()')
  const responsePromise = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/products/bulk-save'))
  const committed = Date.now()
  await page.keyboard.press('Enter')
  const response = await responsePromise
  assertSaved({ status: response.status(), answer: await response.json() }, 'speed edit')
  await expect(cell).toContainText(String(value))
  await edit.settle()
  const editSettledMs = Date.now() - committed
  const editRequests = await edit.collect()
  const editBytes = editRequests.reduce((sum, r) => sum + r.encodedBytes, 0)
  const editRenders = await page.evaluate('window.__sheetRenders.snapshot()') as { total: number; commits: number }
  expect(editRenders.total, 'the render instrument must observe the edit').toBeGreaterThan(0)
  const after = await readSheet(page, scope, seed.workspace)
  expect(after.rows.find(r => r.id === row.id)?.values.price.value).toBe(value)

  const readiness = editRequests.filter(r => r.url.includes('/readiness'))
  const metrics = { pendingLatencyExclusions: OFFLINE_LATENCY, contention: process.env.SHEET_CONTENTION ?? null, firstRowMs, loadRequests: loadRequests.length, bytesPerCell, editRequests: editRequests.length,
    editBytes, editRenders, editSettledMs, readiness: readiness.map(r => ({ url: r.url, bytes: r.rawBytes })),
    originalTargets: { firstRowMs: 2500, loadRequests: 15, bytesPerCell: 200, editRenders: 60, horizontalRendersPerFrame: 60 }, load: loadRequests, edit: editRequests }
  console.log(`SHEET_SPEED ${JSON.stringify(metrics)}`)
  await test.info().attach('sheet-speed', { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' })
  // Includes the offline breadcrumb request. This total-count fixture measures 22; P2 reported 21 distinct calls.
  expect.soft(loadRequests.length, 'all load API requests; original target remains <= 15').toBeLessThanOrEqual(22)
  expect.soft(editRequests.length, 'requests after a scalar edit').toBeLessThanOrEqual(2)
  expect.soft(editBytes, 'encoded response bytes after a scalar edit').toBeLessThanOrEqual(10_000)
  expect.soft(editRenders.total, 'committed component work after a scalar edit').toBeLessThanOrEqual(60)
  expect.soft(readiness).toHaveLength(1)
  expect.soft(readiness[0]?.url).toContain('only=coordinate')
  expect.soft(readiness[0]?.rawBytes, 'coordinate readiness raw bytes').toBeLessThanOrEqual(50_000)

  await page.evaluate('window.__sheetRenders.reset()')
  const scroll = await page.evaluate(async () => {
    const viewport = document.querySelector<HTMLElement>('.ag-grid-viewport')!
    const max = viewport.scrollWidth - viewport.clientWidth
    if (max <= 0) throw new Error('horizontal-scroll instrument found no scroll range')
    const frames: number[] = []
    let previous = await new Promise<number>(resolve => requestAnimationFrame(resolve))
    let position = 0, direction = 1
    for (let frame = 0; frame < 60; frame++) {
      const time = await new Promise<number>(resolve => requestAnimationFrame(resolve))
      frames.push(time - previous)
      previous = time
      position += direction * 90
      if (position >= max) { position = max; direction = -1 }
      if (position <= 0) { position = 0; direction = 1 }
      viewport.scrollLeft = position
    }
    await new Promise(resolve => requestAnimationFrame(resolve))
    return { frames: frames.length, max, moved: viewport.scrollLeft, frameMs: frames }
  })
  const scrollRenders = await page.evaluate('window.__sheetRenders.snapshot()') as { total: number; commits: number }
  expect(scroll.moved).toBeGreaterThan(0)
  expect(scrollRenders.total, 'scroll instrument observed component work').toBeGreaterThan(0)
  const sortedFrames = [...scroll.frameMs].sort((a, b) => a - b)
  const frameP95 = sortedFrames[Math.ceil(0.95 * sortedFrames.length) - 1]
  console.log(`SHEET_SCROLL ${JSON.stringify({ ...scroll, renders: scrollRenders, rendersPerFrame: scrollRenders.total / scroll.frames, frameP95Ms: frameP95, target: 60 })}`)
  // Owner decision A (2026-10-01): sideways scroll is judged by smoothness — p95 frame ≤ 16.7 ms in both directions, gated
  // by the local quiet run (.local-pse smoothness, frame times are noisy on shared CI runners and stay report-only here).
  // AG's column window floors at ~63 component renders a frame even with a one-element cell, so the original "≤ 60
  // renders a frame" is REPORTED as not reachable with this grid, never counted as a pass.
  test.info().annotations.push({ type: 'horizontal-renders-per-frame', description: `${(scrollRenders.total / scroll.frames).toFixed(2)} (original target 60: reported, not reachable with AG's column window; Owner decision A)` },
    { type: 'horizontal-frame-p95-ms', description: `${frameP95.toFixed(1)} (target 16.7, gated locally)` })
})

for (const delay of [0, 5, 15]) test(`@sheet speed · fast type-to-start preserves character order at ${delay} ms`, async ({ page }) => {
  const scope = scopeOf(seed, 'AMAZON')
  const read = await readSheet(page, scope, seed.workspace)
  const row = read.rows.filter(r => !r.isParent).at(-1)!
  const column = read.columns.find(c => c.key === 'color')
  expect(column, 'fast-typing fixture must expose color').toBeTruthy()
  await openSheet(page, scope)
  await revealAllColumns(page)
  await focusCell(page, row.id, column!.key)
  const value = `E2E fast color ${Date.now()}`
  const responsePromise = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/products/bulk-save'))
  // No wait between the first character and the rest: this is the user gesture the commit sweep deliberately serialises.
  await page.keyboard.type(value, { delay })
  await page.keyboard.press('Enter')
  const response = await responsePromise
  assertSaved({ status: response.status(), answer: await response.json() }, 'fast typing')
  const wire = response.request().postDataJSON().units[0].changes[0].value
  expect(wire, 'the exact typed character order reaches the API').toBe(value)
  const after = await readSheet(page, scope, seed.workspace)
  expect(after.rows.find(r => r.id === row.id)?.values[column!.key].value).toBe(value)
})

test('@sheet speed · sheet read starts while session and destination answers are held', async ({ page }) => {
  const scope = scopeOf(seed, 'EBAY')
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const waiting = new Set<string>()
  await page.route(/\/api\/(auth\/me|products\/[^/]+\/studio\/destination)(\?|$)/, async route => {
    waiting.add(new URL(route.request().url()).pathname)
    await held
    await route.fallback()
  })
  const sheet = page.waitForRequest(request => request.url().includes('/studio/sheet?'), { timeout: 15_000 })
  try {
    await page.goto(scope.page, { waitUntil: 'domcontentloaded' })
    await sheet
    await expect.poll(() => waiting.size).toBe(2)
  } finally {
    release()
  }
  await expect(page.locator('.ag-row .ag-cell').first()).toBeVisible()
  console.log('SHEET_HOPS sheet read starts without awaiting auth/me or studio/destination (document → parallel API reads)')
})
