/**
 * OX.15 — Smoke spec for /orders + /orders/[id]: the routes answer (a login redirect or 200), never a 500.
 *
 * The old auth-gated specs (fixme) were for the pre-Outbound-v2 list (FBM/FBA toggle with "Seller fulfilled" tab,
 * Date Range popover, five row buttons, the More dropdown) and are gone with it. The rebuilt list is covered by
 * smoke/outbound/orders-list.spec.ts.
 */

import { test, expect } from '@playwright/test'

test.describe('Orders workspace — smoke (unauth)', () => {
  test('/orders responds (login redirect or 200)', async ({ page }) => {
    const response = await page.goto('/orders', { waitUntil: 'domcontentloaded' })
    expect(response).toBeTruthy()
    // Either 200 (logged in) or 3xx → /login (logged out). Both prove
    // the route handler is alive and the OX.0–OX.14 rebuild didn't
    // throw at module-eval / SSR time.
    expect(response!.status()).toBeLessThan(500)
  })

  test('orders detail route responds (placeholder id)', async ({ page }) => {
    // Detail page should either redirect to login (unauth) or return
    // a 404/302 for the placeholder id, but must not 500 — that would
    // indicate one of the new card components crashed on render.
    const response = await page.goto('/orders/cmplaceholder', {
      waitUntil: 'domcontentloaded',
    })
    expect(response).toBeTruthy()
    expect(response!.status()).toBeLessThan(500)
  })
})
