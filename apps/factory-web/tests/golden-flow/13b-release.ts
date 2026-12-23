import { expect } from '@playwright/test'
import { SIZES } from './05-quote'
import { drained, quiet, scanUntil, signIn, signWithPin, tablet, tile, worker, WORKERS } from './_harness/floor'
import { defineStage } from './_harness/stages'
import { answerOf, chooseFromMenu, dialog, press } from './_harness/ui'

export default defineStage({
  proves: 'the inspector on the inspection tablet releases per size; packing; the work order complete',
  async run(flow) {
    const workOrder = flow.state.workOrder as { id: string; number: string }

    const device = await tablet(flow, 'QC')
    const { page } = device
    const bench = WORKERS.bench
    const planner = await flow.desk('planner')
    const wip = () => flow.read(planner.page, `/production/scans/work-orders/${workOrder.id}/wip`)

    // The labels were printed on another tablet after the inspection: the inspector opens the order anew, so its checks are those of now.
    let read = false
    for (const [size, quantity] of Object.entries(SIZES)) {
      await flow.step(`release of size ${size}: ${quantity} garments, packing can start`, async () => {
        await quiet(page)
        if (!read || !(await page.getByText(/^INS-.* · passed/).first().isVisible())) {
          await signIn(flow, device, await worker(flow, 'bench'))
          await tile(page, 'Final inspection')
          await scanUntil(page, workOrder.number, page.getByText(/^INS-.* · passed/), { field: "Scan the work order's traveller" })
          read = true
        }
        // The card of the size (the deepest block that names it and holds a Release button).
        const card = page
          .locator('div, section, article, li')
          .filter({ has: page.getByText(`RED ${size}`, { exact: true }) })
          .filter({ has: page.getByRole('button', { name: 'Release', exact: true }) })
          .last()
        await press(card.getByRole('button', { name: 'Release', exact: true }))
        await answerOf(page, 'POST', /^\/quality\/releases$/, async () => {
          await press(page.getByRole('button', { name: new RegExp(`^Release ${quantity} garments?`) }))
          await signWithPin(page, bench.pin)
        })
        await expect(page.getByText(new RegExp(`^Released · batch .* · ${quantity} garments? · packing can start`)).first()).toBeVisible()
        const back = page.getByRole('button', { name: 'This work order' })
        if (await back.isVisible()) await back.click()
      })
    }
    await flow.shot(page, 'released')

    await flow.step('Op 40 at PACK: every basket that passed is reported', async () => {
      const pack = await tablet(flow, 'PACK')
      await signIn(flow, pack, await worker(flow, 'packer'))
      await tile(pack.page, 'Operation')
      const finish = pack.page.getByRole('button', { name: /^Finish · \d+ good/ })
      for (const code of flow.state.bundles as string[]) {
        await scanUntil(pack.page, code, finish, { field: 'Scan the bundle ticket' })
        await press(finish)
        await drained(pack.page)
      }
      await expect(pack.page.getByText('Sent and saved').first()).toBeVisible()
      await flow.shot(pack.page, 'scans-PACK')
    })
    await flow.settle()
    expect(await wip()).toMatchObject({ allFinished: true, readyToComplete: true })

    await flow.step('the planner completes the work order: every garment finished', async () => {
      await planner.go(`/production/work-orders/${workOrder.id}`)
      await expect(planner.page.getByRole('progressbar', { name: 'Finished' }).first()).toBeVisible()
      // While released garments wait to go into stock, "Report … finished" leads the page; the next step stands in the ⋯.
      await chooseFromMenu(planner.page.getByRole('button', { name: 'More actions' }).first(), planner.page.getByRole('menuitem', { name: 'Complete', exact: true }))
      await answerOf(planner.page, 'POST', /\/complete$/, () => press(dialog(planner.page).getByRole('button', { name: 'Complete', exact: true })))
      await expect.poll(async () => (await flow.read(planner.page, `/production/work-orders/${workOrder.id}`)).workOrder.status).toBe('COMPLETED')
    })
    await flow.settle()
    const warehouse = await flow.desk('warehouse')
    const ready = await flow.read(warehouse.page, `/shipping/ready?salesOrderId=${flow.state.order.id}`)
    const cells = (ready.orders as Record<string, any>[]).flatMap((order) => order.cells as Record<string, any>[])
    expect(cells.reduce((sum, cell) => sum + cell.shippable, 0)).toBe(8)
  },
})
