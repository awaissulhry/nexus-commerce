/**
 * Bring back in the SKU window: a press again after no answer sends the SAME Idempotency-Key, the next intent a new one.
 * The list read and the restore call are answered in the browser: nothing is written.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page replenishment \
 *     -c smoke/supply/supply.config.ts smoke/supply/window-bring-back.spec.ts
 */
import { expect, replenishment, test } from '../_area/test'

const SKU = 'GALE-JKT-GRY-L'

test('the SKU window brings back with one key per intent @supply', async ({ page, fences }) => {
  fences.allowConsoleError(/ERR_CONNECTION_RESET/) // the first press gets no answer, on purpose
  await page.route(url => url.pathname.endsWith('/api/fulfillment/replenishment'), async (route) => {
    const headers = Object.fromEntries(Object.entries(route.request().headers()).filter(([k]) => k.toLowerCase() !== 'if-none-match'))
    const answer = await route.fetch({ headers })
    const body = await answer.json() as { suggestions: { sku: string; dismissed: unknown }[] }
    for (const r of body.suggestions) if (r.sku === SKU) r.dismissed = { at: new Date().toISOString(), until: new Date(Date.now() + 14 * 86_400_000).toISOString() }
    await route.fulfill({ response: answer, json: body })
  })
  const keys: (string | undefined)[] = []
  await page.route(url => url.pathname.endsWith('/recommendations/restore'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    keys.push(route.request().headers()['idempotency-key'])
    if (keys.length === 1) return route.abort('connectionreset')
    const origin = route.request().headers().origin ?? '*'
    return route.fulfill({ json: { restored: 1, alreadyOpen: 0, failed: [] }, headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } })
  })

  await page.goto(replenishment(`?filter=DISMISSED&sku=${SKU}`))
  const window = page.getByRole('dialog').first()
  const button = window.getByRole('button', { name: 'Bring back', exact: true })
  await button.click()
  await expect(window.getByText('Nexus did not answer.')).toBeVisible()
  await button.click()
  await expect(window.getByText('Suggestion brought back')).toBeVisible()
  await button.click()
  await expect.poll(() => keys.length).toBe(3)

  expect(keys[0]).toBeTruthy()
  expect(keys[1], 'the same intent keeps its key').toBe(keys[0])
  expect(keys[2], 'a settled intent gives its key up').not.toBe(keys[1])
})
