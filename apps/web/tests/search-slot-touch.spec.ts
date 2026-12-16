/**
 * The grid toolbar's search slot (`GridSearchSlot`) with the real style sheets: 28 px for a pointer, 44 px with `touch`.
 * It needs no server and no sign-in.
 *   npx playwright test tests/search-slot-touch.spec.ts
 */
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const UI = join(__dirname, '../../../packages/ui/src')
const SHEETS = ['styles/tokens.css', 'styles/primitives.css', 'grid/theme/grid.css']

const slot = (id: string, field: string, compact = '') =>
  `<span class="nds-grid-search ${compact}"><span id="${id}" class="nds-field ${field}"><input placeholder="Search a SKU"></span></span>`

for (const width of [390, 1440]) {
  test(`the search field at ${width} px: 28 px, and 44 px with touch; the input never leaves its field`, async ({ page }) => {
    await page.setViewportSize({ width, height: 600 })
    await page.setContent(`<div class="nds-gridcard" style="display:flex;flex-wrap:wrap;gap:8px">
      ${slot('sm', 'sm')}${slot('md', '')}${slot('compact', 'sm', 'compact')}
      ${slot('touch-sm', 'sm touch')}${slot('touch-md', 'touch')}${slot('touch-compact', 'sm touch', 'compact')}</div>`)
    for (const sheet of SHEETS) await page.addStyleTag({ path: join(UI, sheet) })

    const box = async (selector: string) => (await page.locator(selector).boundingBox())!
    for (const id of ['sm', 'md', 'compact']) expect((await box(`#${id}`)).height, id).toBe(28)
    for (const id of ['touch-sm', 'touch-md', 'touch-compact']) {
      const field = await box(`#${id}`)
      const input = await box(`#${id} > input`)
      expect(input.height, `${id}: the tap area`).toBeGreaterThanOrEqual(44)
      expect(input.y, `${id}: top`).toBeGreaterThanOrEqual(field.y)
      expect(input.y + input.height, `${id}: bottom`).toBeLessThanOrEqual(field.y + field.height)
    }
  })
}
