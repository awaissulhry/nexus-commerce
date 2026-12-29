/**
 * Outbound v2 ov2/shell (P1 §2e) — the order address on every Outbound page: a queue row opens `?order=`, Esc closes
 * it and gives focus back to the row; the old `?drawer=` becomes `?order=`; the old `?id=<shipment>` becomes
 * `?order=<its order>&parcel=<it>`. Until U3 the order shows in today's drawer.
 */
import { expect, outbound, test } from './_fixtures/test'

const drawer = '[role="dialog"]'

test.describe('Order address @outbound', () => {
  test('a queue row opens ?order=, Esc closes it and keeps the view', async ({ page }) => {
    await page.goto(outbound('?tab=ready'))
    // The first order row; a click on its Customer cell opens the order.
    const row = page.getByRole('grid').locator('.ag-row:has([col-id="order"])').first()
    await expect(row).toBeVisible()
    await row.getByRole('gridcell').nth(2).click()
    await expect(page).toHaveURL(/[?&]order=ov2_order_\d+/)
    await expect(page.locator(drawer).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/order=/)
  })

  test('the old ?drawer= becomes ?order=, other keys kept', async ({ page }) => {
    await page.goto(outbound('/shipments?drawer=ov2_order_1&search=x'))
    await expect(page).toHaveURL(/\/shipments\?search=x&order=ov2_order_1$/)
    await expect(page.locator(drawer).first()).toBeVisible()
  })

  test('the old ?id=<shipment> opens that shipment\'s order on that parcel', async ({ page }) => {
    await page.goto(outbound('/shipments?id=ov2_shipment_1'))
    await expect(page).toHaveURL(/\/shipments\?order=ov2_order_\d+&parcel=ov2_shipment_1$/)
  })

  // The real old callers link to the ROOT page: the Returns workspace (?drawer=) and the order page (?id=<shipment>).
  test('root ?drawer= becomes ?order= on the server, and the queue keeps it', async ({ page }) => {
    await page.goto(outbound('?drawer=ov2_order_1'))
    await expect(page).toHaveURL(/\/fulfillment\/outbound\?order=ov2_order_1$/)
    await expect(page.locator(drawer).first()).toBeVisible()
    await page.waitForTimeout(1500) // the grid has written its own address by now
    await expect(page).toHaveURL(/[?&]order=ov2_order_1/)
  })

  test('root ?id=<shipment> opens that shipment\'s order, the queue does not drop it', async ({ page }) => {
    await page.goto(outbound('?id=ov2_shipment_1'))
    await expect(page).toHaveURL(/\/fulfillment\/outbound\?order=ov2_order_\d+&parcel=ov2_shipment_1$/)
    await expect(page.locator(drawer).first()).toBeVisible()
  })
})
