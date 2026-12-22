import { expect } from '@playwright/test'
import { BRAND_ALPHA } from '../../src/lib/testing/two-brands'
import { gotoSettled, type Flow } from './_harness/flow'
import { phoneFaults } from './_harness/phone-frame'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal } from './_harness/two-brands'
import { words } from './_harness/words'

/**
 * THE CUSTOMER'S PORTAL ON A PHONE, measured (_harness/phone-frame.ts): every page of the menu at 390 and at 360 px, the bar with "Next"
 * while a package is picked, and the window that it opens. No button of a bar is outside the screen or under another bar, no page is wider
 * than the screen, the icon of a window stands in its head. It looks and changes nothing but the company's switch for packages.
 * It runs after the stages of the threads (the brand is made once per run) or alone on a fresh stack (`--stages phone-frame`).
 */

const PACKAGES = words('portal-packages')
const SCREENS = [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
] as const
/** The pages of the customer's menu, as the portal's own addresses (shell/nav/portal-nav.ts). */
const PAGES = ['', '/orders', '/orders/new', '/packages', '/packages?tab=mine', '/packages?tab=arrived', '/documents', '/people', '/account', '/returns', '/samples', '/catalogue', '/customers', '/customers/payments', '/prices', '/agreed-prices', '/production', '/waiting']

export default defineStage({
  proves: "a customer's phone at 390 and 360 px: every button of the portal's bars is on the screen and free, on every page of the menu, while a package is picked, and in its window",
  async run(flow: Flow) {
    const brandId = await flow.seedId('party:P1')
    const [sales, owner] = [await flow.desk('sales'), await flow.desk('owner')]
    await flow.step('set-up: P1 as Brand Alpha with its buyer; customers may ask for packages', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, brandId)
      const { company } = await flow.read(owner.page, `/shipping/package-rules?companyId=${encodeURIComponent(flow.companyId)}`)
      if (!company.portalOn) await flow.write(owner.page, 'PUT', '/shipping/package-rules', { companyId: flow.companyId, version: company.version, portalOn: true })
    })
    const { context, code } = await signInToPortal(flow, BRAND_ALPHA, brandId)
    const phone = await context.newPage()
    const measure = async (what: string) => expect.soft(await phoneFaults(phone), what).toEqual([])
    /** A page as the person reads it: the frame with the person's own menu, and nothing that still loads. */
    const opened = async (path: string) => {
      await gotoSettled(phone, `/p/${code}${path}`)
      await expect(phone.locator('.fw-ptop .fw-pmenu button').first()).toBeAttached({ timeout: 60_000 })
      await expect(phone.locator('main [aria-busy="true"]')).toHaveCount(0, { timeout: 60_000 })
    }

    for (const screen of SCREENS) {
      await phone.setViewportSize(screen)
      await flow.step(`${PAGES.length} pages of the menu at ${screen.width} px`, async () => {
        for (const path of PAGES) {
          await opened(path)
          await measure(`${path || '/'} at ${screen.width} px`)
        }
      })
      await flow.step(`a package at ${screen.width} px: a piece is ticked, "Next" is there to press, its window is whole`, async () => {
        await opened('/packages')
        await phone.locator('main').getByRole('checkbox').first().click()
        const next = phone.getByRole('button', { name: PACKAGES('form.next'), exact: true })
        await expect(next).toBeInViewport({ ratio: 1 })
        await measure(`a piece ticked at ${screen.width} px`)
        await next.click()
        await expect(phone.getByRole('dialog').getByRole('button', { name: PACKAGES('form.send') })).toBeVisible()
        await measure(`the window of the package at ${screen.width} px`)
        await flow.shot(phone, `phone-frame-package-${screen.width}`)
        await phone.keyboard.press('Escape')
      })
    }
    await phone.close()
  },
})
