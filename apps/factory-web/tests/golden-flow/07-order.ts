import { expect } from '@playwright/test'
import { STYLE } from './02-style'
import { SIZES } from './05-quote'
import { seen } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { words } from './_harness/words'
import { expectNoMoney, expectReadInCell, gridCell, linesGrid, sizeRowId } from './_harness/lines-grid'

const O = words('orders')
const LG = words('lines-grid') // session 2 (N2–N10): the lines grid's own words (its count)

export default defineStage({
  proves: 'order from the accepted version: confirmed, lines per size, the deposit paid with its TD02 in the chain; sales sees no cost',
  async run(flow) {
    const sales = await flow.desk('sales')
    const { page } = sales
    const order = flow.state.order as { id: string; number: string }

    await flow.step('sales finds the order by the customer’s reference and opens the studio', async () => {
      await sales.go('/sales/orders?q=RFQ-GOLDEN-1')
      // owb-of-f1d: the office orders sheet (lib/orders-sheet, owb-of3) opens an order from its number, a button (its door), not a link.
      await page.getByRole('button', { name: order.number, exact: true }).first().click()
      await page.waitForURL(new RegExp(`/sales/orders/${order.id}`))
      await expect(page.getByText('Confirmed').first()).toBeVisible()
      // F-SA-232 / F-SA-233 (sales page plan): the order opens on Overview. owr-buildc-f6 (row 19; P rec.js:110-113): Linked records
      // are the design's rows now — the deposit is read on the Money tab (next step) and the quote the order comes from in Changes ›
      // Agreement "Their order" ("Accepted quote QT-… v1"), where a person reads them now.
      await sales.go(`/sales/orders/${order.id}?tab=changes`)
      const agreement = page.locator('#confirmation')
      await expect(agreement.getByText(new RegExp(`^${O('changesTab.agreement.accepted', { quote: flow.state.quote.number }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)).first()).toBeVisible({ timeout: 60_000 })
      // F-SA-230: the lines, per colour and size, are the Lines tab's. Session 2 (N2–N10, #3257 / #3269): THE lines grid — ONE row per
      // size (the row `<line>~<size>`), its product, colour, size and pieces in their cells; the bar counts the pieces of the order.
      // Earlier (owr-s2-36 / -37a): one row per colour with its sizes as one run on a button.
      await sales.go(`/sales/orders/${order.id}?tab=lines`)
      const lines = linesGrid(page)
      await seen(lines, 60_000)
      const lineId = ((await flow.read(page, `/sales/orders/${order.id}`)).order.lines[0] as { id: string }).id
      for (const [size, pieces] of Object.entries(SIZES)) {
        const row = sizeRowId(lineId, size)
        await expectReadInCell(gridCell(lines, row, 'product'), STYLE.name) // the product's name is read in its cell, beside its picture
        await expect(gridCell(lines, row, 'colour')).toContainText('Rosso')
        await expect(gridCell(lines, row, 'size')).toHaveText(size)
        await expect(gridCell(lines, row, 'pieces')).toHaveText(String(pieces))
      }
      const total = Object.values(SIZES).reduce((sum, pieces) => sum + pieces, 0)
      await expect(lines.getByText(LG('bar.pieces', { count: total }), { exact: false }).first()).toBeVisible()
      // Sales sees no money on Lines: no price column (brand, factory, total), no amount, no currency — to the grid's right edge.
      await expectNoMoney(lines, 'Sales on Lines')
      await flow.shot(page, 'order-studio')
    })

    await flow.step('the money tab: the deposit paid, the TD02 in the chain, delivered; no cost for sales', async () => {
      await sales.go(`/sales/orders/${order.id}?tab=money`)
      // owr-buildc-f6 (row 19; moved from Overview › Linked records' quiet line): the deposit's row on Money › Payments says Paid.
      await expect(page.locator(`[id="about-DepositRequest-${flow.state.deposit.depositId}"]`).getByText(O('moneyTab.plan.pill.PAID'), { exact: true }).first()).toBeVisible({ timeout: 60_000 })
      await expect(page.getByText(flow.state.td02.number).first()).toBeVisible()
      await expect(page.getByText('Cost', { exact: true })).toHaveCount(0)
      const read = (await flow.read(page, `/sales/orders/${order.id}`)).order
      expect(read).toMatchObject({ status: 'CONFIRMED', depositRequired: true })
      expect(read.lines[0].sizes.map((size: Record<string, any>) => [size.size, size.quantity])).toEqual(Object.entries(SIZES))
      expect(read.chain.depositRequests.map((request: Record<string, any>) => request.status)).toEqual(['PAID'])
      expect(read).not.toHaveProperty('costAmount')
      expect(read.lines[0]).not.toHaveProperty('unitCost')
      flow.state.order.lineId = read.lines[0].id
    })
  },
})
