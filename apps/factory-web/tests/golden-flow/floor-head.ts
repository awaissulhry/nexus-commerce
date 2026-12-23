import { expect } from '@playwright/test'
import { quiet, signIn, tablet, worker } from './_harness/floor'
import { headFaults } from './_harness/floor-head'
import { gotoSettled, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'

/**
 * THE HEAD WITH THE RED HELP, on every page of a worker's phone (_harness/floor-head.ts): before the sign-in and after it, on a phone and on
 * a low one (the keyboard is open). No jump to a part of the page moves the head off the screen. It looks and changes nothing.
 * It runs after the stages of the floor or alone on a fresh stack (`--stages floor-head`).
 */
const SCREENS = [
  { width: 390, height: 844 },
  { width: 360, height: 560 },
] as const
const SEEDED_BASKET = 'SEED-BN-0002'
const PAGES = ['', '/scan', `/basket/${SEEDED_BASKET}`, '/operation', '/mywork', '/myday', '/me', '/help', '/chat', '/incident', '/training', '/clock', '/chains', '/instructions'] as const

export default defineStage({
  proves: 'the head with the red Help stays on the screen on every page of a worker\'s phone, whatever the page jumps to',
  async run(flow: Flow) {
    const device = await tablet(flow, 'SEW')
    const { page } = device
    const sewer = await worker(flow, 'sewer')
    const measure = async (path: string) => {
      await gotoSettled(page, `/floor${path}`)
      await expect(page.locator('.nds-floor-frame-main')).toBeVisible({ timeout: 60_000 })
      await quiet(page)
      for (const screen of SCREENS) {
        await page.setViewportSize(screen)
        await page.waitForFunction((height) => Math.abs((document.querySelector('.nds-floor-frame')?.getBoundingClientRect().height ?? 0) - height) < 1, screen.height)
        expect.soft(await headFaults(page), `/floor${path} at ${screen.width} × ${screen.height} px`).toEqual([])
      }
    }
    await flow.step('before the sign-in: the page of the badge', () => measure(''))
    await page.setViewportSize({ width: 1024, height: 768 })
    await signIn(flow, device, sewer)
    await flow.step(`${PAGES.length} pages of a worker, on a phone and on a low one`, async () => {
      for (const path of PAGES) await measure(path)
    })
    await flow.shot(page, 'floor-head')
    await page.setViewportSize({ width: 1024, height: 768 })
  },
})
