import { expect, type Locator, type Page } from '@playwright/test'
import { words } from './words'

const LOOK = words('portal-order-acts')

/**
 * The portal's Orders page opens on "Where it is" (the board of the departments); the same orders stand one press away as a list and as a sheet.
 * The page keeps the last look of this browser.
 */
export async function openOrdersLook(page: Page, look: 'where' | 'list' | 'sheet'): Promise<void> {
  const button = page.getByRole('group', { name: LOOK('look.label'), exact: true }).getByRole('button', { name: LOOK(`look.${look}`), exact: true })
  await button.waitFor({ state: 'visible', timeout: 60_000 })
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
}
export const openOrdersSheet = (page: Page): Promise<void> => openOrdersLook(page, 'sheet')

/**
 * A request written like an e-mail is one of the sheet's rows (key `inquiry:<id>`, `po/sheet/adapter.ts`), its subject in the What cell.
 * Found by its subject.
 */
export const sheetRequestRow = (page: Page, subject: string): Locator => page.locator('.ag-row[row-id^="inquiry:"]', { hasText: subject }).first()
