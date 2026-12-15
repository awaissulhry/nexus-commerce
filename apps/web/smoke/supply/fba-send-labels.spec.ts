/**
 * FBA v3 FW-33 (lane G) — the send window's Labels step (boards F55 FbaSendLabels + F55 phone). Real clicks on the local
 * ISR stack with seed-fba's plans. The one write (POST …/labels) is answered here, so no file is kept and nothing is
 * asked of Amazon.
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page fba \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-send-labels.spec.ts
 */
import type { Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba`
const SHOTS = process.env.FW33_SHOTS ?? join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-33')
const TO_PRINT = 'isr2_fba_plan_void_near_end'
const PRINTED = 'isr2_fba_plan_void_passed_labels'
const PDF = 'data:application/pdf;base64,JVBERi0xLjQKJSVFT0YK'

/** A fresh seed leaves TO_PRINT's void window open for 10 minutes (it is Transport's then): the read says it ended. */
async function voidEnded(page: Page) {
  await page.route(/\/api\/fba\/inbound\/plans/, async (route) => {
    if (route.request().method() !== 'GET' || /\/labels$/.test(new URL(route.request().url()).pathname)) return route.fallback()
    const response = await route.fetch()
    return route.fulfill({ response, body: (await response.text()).replace(/"voidableUntil":"[^"]+"/g, '"voidableUntil":"2026-01-01T00:00:00.000Z"') })
  })
}

async function openPlan(page: Page, plan: string) {
  await voidEnded(page)
  const response = await page.goto(`${HOME}?plan=${plan}`)
  expect(response?.status()).toBe(200)
  const win = page.getByRole('dialog').first()
  await expect(win.getByRole('tablist', { name: 'Parts of this send' })).toBeVisible()
  return win
}
const step = (page: Page, name: string) => page.getByRole('dialog').first().getByRole('list', { name: 'Where it is' }).getByRole('listitem').filter({ hasText: name })

/** POST …/labels answered as the server does, from its own GET view. Returns the bodies sent and their keys. */
async function answerPrint(page: Page, status = 200) {
  const sent: Array<{ body: unknown; key: string | null }> = []
  await page.route('**/api/fba/inbound/plans/*/labels', async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') return route.fallback()
    sent.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] ?? null })
    if (status !== 200) return route.fulfill({ status, json: { ok: false, code: 'STORAGE_OFF', error: 'The file store is not set up on this server' } })
    // The server's own GET view, with the page's headers (its workspace and sign-in).
    const { 'content-type': _type, 'content-length': _length, ...headers } = request.headers()
    const view = await (await route.fetch({ method: 'GET', headers, postData: '' })).json()
    const partial = !!request.postDataJSON().boxIds
    const run = { proofId: 'e2e', url: PDF, at: new Date().toISOString(), by: 'e2e', labels: view.totals.labels, partial }
    return route.fulfill({ json: { ...view, printed: run, printedFull: partial ? view.printedFull ?? view.printed : run, built: { pages: {}, totalPages: 1, duplicate: false } } })
  })
  return sent
}

/** Tab from the window's first control; the names the keyboard reaches, in order. */
async function tabbed(page: Page, presses: number) {
  const names: string[] = []
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab')
    names.push(await page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return (el?.getAttribute('aria-label') || el?.textContent || '').trim() }))
  }
  return names
}

test.describe('FBA send window · Labels @supply', () => {
  test('to print: the run, Print all once, printed, then Ship & track and back', async ({ page }) => {
    const sent = await answerPrint(page)
    const win = await openPlan(page, TO_PRINT)
    await expect(win.getByText('Now · print everything once')).toBeVisible()
    await expect(step(page, 'Labels')).toHaveAttribute('aria-current', 'step')
    const table = win.getByRole('table', { name: 'Labels to print' })
    for (const row of ['FNSKU item labels', 'Box labels', 'Box content', 'Heavy labels', 'Pallet labels + bill of lading']) await expect(table.getByText(row, { exact: true })).toBeVisible()
    expect(sent).toEqual([])
    const tab = page.waitForEvent('popup')
    await win.getByRole('button', { name: /^Print all · \d+ labels?$/ }).click()
    await tab
    await expect(win.getByText('Now · printed')).toBeVisible()
    await expect(win.getByText(/^Printed \d\d:\d\d · \d+ labels?$/)).toBeVisible()
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual({})
    expect(sent[0].key).toBeTruthy()
    await win.getByRole('button', { name: 'Next: ship & track' }).click()
    await expect(win.getByText('Now · ready to ship')).toBeVisible()
    await expect(step(page, 'Labels')).toContainText(/\d+ labels/)
    await win.getByRole('button', { name: 'Labels', exact: true }).click()
    await expect(win.getByText('Now · printed')).toBeVisible()
    expect(sent).toHaveLength(1)
  })

  test('reprint one box sends that box only', async ({ page }) => {
    const sent = await answerPrint(page)
    const win = await openPlan(page, PRINTED)
    // Printed before: it opens on Ship & track.
    await expect(win.getByText('Now · ready to ship')).toBeVisible()
    await win.getByRole('button', { name: 'Labels', exact: true }).click()
    await win.getByRole('button', { name: 'Reprint one box' }).click()
    const ask = page.getByRole('dialog', { name: 'Reprint' })
    await ask.getByRole('button', { name: 'Reprint box 1' }).click()
    await expect(ask).toBeHidden()
    expect(sent).toHaveLength(1)
    expect((sent[0].body as { boxIds: string[] }).boxIds).toHaveLength(1)
    await expect(win.getByText('Reprint box 1: done.')).toBeVisible()
  })

  test('refused: the server\'s sentence, still to print, and the step can be passed', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 503/)
    await answerPrint(page, 503)
    const win = await openPlan(page, TO_PRINT)
    await win.getByRole('button', { name: /^Print all/ }).click()
    await expect(win.getByText('The labels were not printed')).toBeVisible()
    await expect(win.getByText('The file store is not set up on this server')).toBeVisible()
    await expect(win.getByText('Now · print everything once')).toBeVisible()
    await win.getByRole('button', { name: 'Next: ship & track' }).click()
    await expect(win.getByText('Now · ready to ship')).toBeVisible()
  })

  test('keyboard: Tab reaches the prints, Enter opens Reprint, Escape closes it', async ({ page }) => {
    const win = await openPlan(page, TO_PRINT)
    const names = await tabbed(page, 60)
    for (const want of [/^Download PDF/, /^Next: ship & track/, /^Print all/]) expect(names.some((n) => want.test(n)), `${want} by Tab`).toBe(true)
    await expect(win).toBeVisible()
    const printed = await openPlan(page, PRINTED)
    await printed.getByRole('button', { name: 'Labels', exact: true }).focus()
    await page.keyboard.press('Enter')
    await printed.getByRole('button', { name: 'Reprint one box' }).focus()
    await page.keyboard.press('Enter')
    const ask = page.getByRole('dialog', { name: 'Reprint' })
    await expect(ask).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(ask).toBeHidden()
    await expect(printed.getByRole('button', { name: 'Reprint one box' })).toBeFocused()
  })

  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`look ${mode}: 1440 and 390`, async ({ page }) => {
      await theme(page, mode)
      for (const [w, size] of [['1440', { width: 1440, height: 900 }], ['390', PHONE]] as const) {
        await page.setViewportSize(size)
        const win = await openPlan(page, TO_PRINT)
        await expectTheme(page, mode)
        await expect(win.getByText(/^Box labels$/).first()).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `print-${w}-${mode}.png`) })
        await openPlan(page, PRINTED)
        await win.getByRole('button', { name: 'Labels', exact: true }).click()
        await expect(win.getByText('Now · printed')).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `printed-${w}-${mode}.png`) })
      }
    })
  }
})
