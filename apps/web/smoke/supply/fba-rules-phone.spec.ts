/**
 * FBA v3 FW-36 (lane G) — the Rules cards on a phone are named by the rule, never by its record id (S's pre-walk audit
 * #2), and the name opens the rule. Read only, on the local ISR stack with seed-fba's rules (isr2_fba_rule_*).
 *
 *   ISR2_BASE_URL=http://localhost:3215 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page <an ISR page> \
 *     -c smoke/supply/supply.config.ts smoke/supply/fba-rules-phone.spec.ts
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PHONE, expect, expectTheme, test, theme, type ThemeMode } from '../_area/test'
import { WORKSPACE } from '../_area/env'

const HOME = `/w/${WORKSPACE}/fulfillment/outbound/fba?view=rules`
const SHOTS = process.env.FW36_SHOTS ?? join(homedir(), 'nexus-commerce', 'docs', 'fulfillment-redesign', 'isr-v2', 'look', 'fw-36')

test.describe('FBA rules on a phone @supply', () => {
  for (const mode of ['light', 'dark'] as const satisfies readonly ThemeMode[]) {
    test(`${mode}: every card says the rule's name, and the name opens it`, async ({ page }) => {
      await theme(page, mode)
      await page.setViewportSize(PHONE)
      expect((await page.goto(HOME))?.status()).toBe(200)
      await expectTheme(page, mode)
      const links = page.locator('a[href*="rule=isr2_fba_rule_"]')
      await expect(links.first()).toBeVisible()
      const names = await links.allInnerTexts()
      for (const name of names) {
        expect(name.trim()).not.toBe('')
        expect(name).not.toContain('isr2_fba_rule_')
      }
      await expect(page.getByText(/isr2_fba_rule_/)).toHaveCount(0)
      await links.first().evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: join(SHOTS, `rules-390-${mode}.png`) })
      await links.first().click()
      await expect(page).toHaveURL(/[?&]rule=isr2_fba_rule_/)
    })
  }
})
