import { expect } from '@playwright/test'
import { keyPaths } from './_harness/checks'
import { answerOf, press } from './_harness/ui'
import { words } from './_harness/words'
import { defineStage } from './_harness/stages'

/** The product page's own words: its first tab, and the Cost tab nobody without the cost right may see. */
const P = words('products')

export default defineStage({
  proves: 'cost sheet: material by size + labour from minutes (finance sees the figures, complete; the production manager sees no cost: no Cost tab, no cost in the read)',
  async run(flow) {
    const styleId = flow.state.style.id as string
    const revisionId = flow.state.style.revisionId as string
    const sheetPath = `/costing/styles/${styleId}/revisions/${revisionId}/cost-sheet`

    // owb-pd-f3 (the new truth, owb-pd5b / lm5 / lm6): the Cost tab is "Cost of one piece, now" — its total row "Cost now" carries the
    // figure when every input is known, else "known so far" and how many inputs are missing. Same proof: a figure, every input known.
    await flow.step('finance opens the Cost tab: the cost of one piece now, every input known', async () => {
      const finance = await flow.desk('finance')
      await finance.go(`/products/styles/${styleId}?tab=cost`)
      const now = finance.page.getByRole('table', { name: 'Cost of one piece, now' })
      const total = now.getByRole('row').filter({ hasText: /^Cost now/ }).last()
      await expect(total).toContainText(/€\s?\d/)
      // The live cost asks how many garments the carton holds (nothing keeps it: "Say it to cost each garment's share of the carton");
      // finance says it under More (the other costs step by step), the same read the table counts with.
      await finance.page.locator('summary', { hasText: /^More: the versions/ }).click()
      await finance.page.getByRole('textbox', { name: 'Garments per carton' }).fill('10')
      await answerOf(finance.page, 'GET', /\/components$/, () => press(finance.page.getByRole('button', { name: 'Cost the carton' })))
      await expect(total).not.toContainText(/known so far|missing/)
      await flow.shot(finance.page, 'cost-finance')
      const sheet = (await flow.read(finance.page, `${sheetPath}?companyId=${flow.companyId}`)).sheet
      expect(sheet).toMatchObject({ complete: true, estimate: false, currency: 'EUR', missing: [] })
      expect(sheet.cells.length).toBe(3)
    })

    // owb-pd-f3 (the new truth, S4 settle 11 + web A's tabsFor): without the cost grain there is no Cost tab at all (the address falls
    // back to the product's first tab). Same proof: the production manager sees no cost figure, on the screen nor in the read.
    await flow.step('the production manager opens the same address: no Cost tab, no cost figure', async () => {
      const manager = await flow.desk('manager')
      await manager.go(`/products/styles/${styleId}?tab=cost`)
      await expect(manager.page.getByRole('link', { name: P('tab.overview'), exact: true }).first()).toBeVisible()
      await expect(manager.page.getByRole('link', { name: P('tab.cost'), exact: true })).toHaveCount(0)
      await expect(manager.page.getByRole('tab', { name: P('tab.cost'), exact: true })).toHaveCount(0)
      await expect(manager.page.getByText(/€\s?\d/)).toHaveCount(0)
      await flow.shot(manager.page, 'cost-manager')
      const blind = (await flow.read(manager.page, `${sheetPath}?companyId=${flow.companyId}`)).sheet
      expect(keyPaths(blind, /cost|total|amount/i).filter((path) => !/missing|complete/i.test(path))).toEqual([])
    })
  },
})
