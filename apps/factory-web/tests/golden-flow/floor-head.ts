import { expect, type Page } from '@playwright/test'
import { quiet, signIn, tablet, worker } from './_harness/floor'
import { headFaults } from './_harness/floor-head'
import { gotoSettled, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { startsWith, words } from './_harness/words'

/**
 * THE HEAD WITH THE RED HELP, on every page of a worker's phone (_harness/floor-head.ts): before the sign-in and after it, on a phone and on
 * a low one (the keyboard is open). No jump to a part of the page moves the head off the screen. Then a page breaks, the app, the root, an
 * address leads nowhere: Help and the number to call stand there too. It looks and changes nothing.
 * It runs after the stages of the floor or alone on a fresh stack (`--stages floor-head`).
 */
const SCREENS = [
  { width: 390, height: 844 },
  { width: 360, height: 560 },
] as const
const SEEDED_BASKET = 'SEED-BN-0002'
const PAGES = ['', '/scan', `/basket/${SEEDED_BASKET}`, '/operation', '/mywork', '/myday', '/me', '/help', '/chat', '/incident', '/training', '/clock', '/chains', '/instructions'] as const

export default defineStage({
  proves: 'the head with the red Help stays on the screen on every page of a worker\'s phone, whatever the page jumps to; and when a page breaks',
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

    /** The floor's own page for what broke: Help and the number to call, whole on the screen without a scroll. */
    const stands = async (on: Page, what: string) => {
      const broke = on.locator('.fw-broke')
      await expect(broke, what).toBeVisible({ timeout: 60_000 })
      await expect(broke.locator('a[href="/floor/help"]'), `${what}: Help`).toBeInViewport({ ratio: 1 })
      await expect(broke.locator('a[href^="tel:"]'), `${what}: the number to call`).toBeInViewport({ ratio: 1 })
      await expect(broke.locator('a[href="/floor"]'), `${what}: the way on`).toBeInViewport({ ratio: 1 })
    }
    await flow.step('a page breaks under the hand: Help and the number stand there, one press goes on', async () => {
      await gotoSettled(page, '/floor/help')
      await quiet(page)
      const machine = page.locator('.nds-floor-frame-main').getByRole('button', { name: startsWith(words('floor-help')('six.machine')) })
      await expect(machine).toBeVisible({ timeout: 60_000 })
      // What a browser that translates pages does: each part gets a wrapper of its own, and the next press that swaps a part throws.
      await page.evaluate(() => {
        for (const part of [...document.querySelectorAll('.nds-floor-frame-main :not(svg *)')].reverse()) {
          const wrapper = document.createElement('font')
          part.replaceWith(wrapper)
          wrapper.append(part)
        }
      })
      await machine.click({ force: true })
      await stands(page, 'the page broke')
      await flow.shot(page, 'floor-broke')
      await page.locator('.fw-broke a[href="/floor"]').click()
      await expect(page.locator('.nds-floor-frame-main')).toBeVisible({ timeout: 60_000 })
    })
    await flow.step('the app itself breaks, the root breaks, and an address that leads nowhere: the same page', async () => {
      await gotoSettled(page, '/floor/leads-nowhere')
      await stands(page, 'an address that leads nowhere')
      const broken = await device.context.newPage()
      await broken.setViewportSize(SCREENS[1])
      await broken.addInitScript(() => Object.defineProperty(navigator, 'languages', { get: () => { throw new Error('made up') } }))
      await broken.goto('/floor/scan')
      await stands(broken, 'the app broke')
      await broken.close()
      // The root of every page listens for "drop" and nobody else does: when that throws, nothing is left but the last page of all.
      const rootless = await device.context.newPage()
      await rootless.setViewportSize(SCREENS[1])
      await rootless.addInitScript(() => {
        const listen = window.addEventListener.bind(window)
        window.addEventListener = ((kind: string, ...rest: [EventListener]) => {
          if (kind === 'drop') throw new Error('made up')
          listen(kind, ...rest)
        }) as typeof window.addEventListener
      })
      await rootless.goto('/floor/scan')
      await stands(rootless, 'the root broke')
      await rootless.close()
    })
    await page.setViewportSize({ width: 1024, height: 768 })
  },
})
