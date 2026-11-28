import { expect } from '@playwright/test'
import { STYLE } from './02-style'
import { SIZES } from './05-quote'
import { defineStage } from './_harness/stages'
import { words } from './_harness/words'

const O = words('orders')
const RO = words('record-overview') // F-CO-K2: the shared overview kit's own words (its rows: "{label}: {value}")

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
      // F-SA-232 / F-SA-233 (sales page plan): the order opens on Overview; the deposit's state reads in its Linked records (the
      // record chain left Lines, its words went). F-OO-207: a paid deposit is said on the card's quiet line ("Deposit: Paid ›"), by its
      // whole words (a row may name a deposit invoice too).
      const linked = page.getByRole('list', { name: O('overview.linked.title') })
      await expect(linked.getByRole('listitem').filter({ hasText: RO('row.labelled', { label: O('overview.linked.deposit'), value: O('gate.state.PAID') }) })).toBeVisible()
      // owb-of-lm22 (after owb-of-lm2, #2141: the band holds the prototype's parts only): the quote the order comes from is read in
      // Linked records' quiet line ("Quote: QT-… v1 ›"), where a person reads it now.
      await expect(page.getByText(new RegExp(`${RO('row.labelled', { label: O('overview.linked.quote'), value: flow.state.quote.number }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)).first()).toBeVisible()
      // F-SA-230: the lines, per colour and size, are the Lines tab's. F-OL-06 (Order LINES lane): one table per style, changed in
      // place — Sales changes lines, so each size is a box named "{colour}, size {size}" holding its pieces; the row says the total.
      await sales.go(`/sales/orders/${order.id}?tab=lines`)
      const lines = page.getByRole('table', { name: O('lines.gridCaption', { style: STYLE.code }) })
      const row = lines.getByRole('row', { name: /RED · Rosso/ })
      await expect(row).toBeVisible()
      for (const [size, pieces] of Object.entries(SIZES)) await expect(row.getByRole('textbox', { name: O('lines.cell.label', { colour: 'RED · Rosso', size }), exact: true })).toHaveValue(String(pieces))
      const total = Object.values(SIZES).reduce((sum, pieces) => sum + pieces, 0)
      await expect(row.locator('td.fw-lt-fact strong').first()).toHaveText(String(total))
      // Sales sees no money on Lines: no price column, no line total, no currency.
      await expect(lines.getByRole('columnheader', { name: O('lines.col.unitPrice'), exact: true })).toHaveCount(0)
      await expect(lines).not.toContainText('€')
      await flow.shot(page, 'order-studio')
    })

    await flow.step('the money tab: the TD02 in the chain, delivered; no cost for sales', async () => {
      await sales.go(`/sales/orders/${order.id}?tab=money`)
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
