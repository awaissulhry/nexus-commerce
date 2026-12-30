import { expect } from '@playwright/test'
import { approveFirstPiece } from './_harness/first-piece'
import { drained, quiet, scanUntil, signIn, tablet, tile, waiting, worker, type TABLETS, type WORKERS } from './_harness/floor'
import { defineStage } from './_harness/stages'
import { press } from './_harness/ui'
import { words } from './_harness/words'

export default defineStage({
  proves: 'worker notice acknowledged; bundles (made with the network off, recorded when it is back); scans per operation at the table and at sewing, with the network off, then on: all taken, then the first piece approved by the inspector; then the baskets wait for the final inspection',
  async run(flow) {
    const workOrder = flow.state.workOrder as { id: string; number: string }

    const bundles = await flow.step('bundles at the cutting table, made with the network OFF: saved on the tablet, recorded once it is back ON', async () => {
      const device = await tablet(flow, 'CUT')
      const { page, context } = device
      await signIn(flow, device, await worker(flow, 'cutter'))
      await tile(page, 'Bundles')
      await press(page.getByRole('button', { name: new RegExp(workOrder.number) }).first())
      const make = page.getByRole('button', { name: /^Make 3 bundles · print 3 tickets/ })
      await expect(make).toBeVisible()
      await quiet(page)
      await page
        .waitForFunction(() => (window as unknown as { __nexusFloorQueue?: { getSnapshot(): { numbers: { blocks: { kind: string; status: string }[] } } } }).__nexusFloorQueue?.getSnapshot().numbers.blocks.some((block) => block.kind === 'BUNDLE' && block.status === 'ACTIVE'), undefined, { timeout: 20_000 })
        .catch(() => {})
      await context.setOffline(true)
      await press(make)
      await expect(page.getByText('3 tickets made here').first()).toBeVisible()
      // On a tablet the floor's "this device" reads "this tablet" (floor/frame/device-words): one name for the thing in the hand.
      await expect(page.getByText(words('floor-bundles')('tickets.offline').replace('this device', 'this tablet')).first()).toBeVisible()
      expect(await waiting(page)).toBe(3)
      await flow.shot(page, 'bundles-offline')
      await context.setOffline(false)
      await drained(page)
      await expect(page.getByText('Sent and saved').first()).toBeVisible()
      await flow.shot(page, 'bundles-recorded')
      const codes = (await page.locator('.fw-bundles-ticket-code').allInnerTexts()).map((code) => code.trim()).filter((code) => /^BN-/.test(code))
      expect(codes.length).toBe(3)
      return codes
    })
    flow.state.bundles = bundles

    // All of it is sewn while the network is away, so nobody could ask for a first piece meanwhile: every basket is taken when the network is back. Only then
    // the factory asks for the first piece, and holds what would be sewn from there on until the inspector approved it.
    const sewn = [...bundles].reverse()
    const stations: [keyof typeof TABLETS, keyof typeof WORKERS, string, boolean, readonly string[]][] = [
      ['CUT', 'cutter', 'Op 10', false, bundles],
      ['SEW', 'sewer', 'Op 20', true, sewn],
    ]
    for (const [key, who, op, offline, codes] of stations) {
      await flow.step(`${op} at ${key}: every bundle reported${offline ? ' with the network OFF (two ticks: saved here, then recorded once it is back ON)' : ''}`, async () => {
        const device = await tablet(flow, key)
        const { page, context } = device
        await signIn(flow, device, await worker(flow, who))
        await tile(page, 'Operation')
        const finish = page.getByRole('button', { name: /^Finish · \d+ good/ })
        if (offline) {
          // Each bundle read online first (its card stays on this tablet for the visit), then reported offline. A read counts
          // once the card's answer is in and the card is open: the screen names the code while it reads, and a read cut short
          // by the next scan is not kept.
          const card = (code: string) => page.getByText(code, { exact: true })
          for (const code of codes) {
            const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/production/scans/card' && new URL(response.url()).searchParams.get('code') === code, { timeout: 60_000 })
            await scanUntil(page, code, card(code), { field: 'Scan the bundle ticket', orWedge: true })
            expect((await answered).ok(), `the card of ${code}`).toBe(true)
            await expect(finish).toBeVisible()
          }
          await context.setOffline(true)
          for (const [before, code] of codes.entries()) {
            if (!(await card(code).isVisible())) await scanUntil(page, code, card(code), { field: 'Scan the bundle ticket', orWedge: true })
            // A quick hand scans the next ticket while the one before is still being saved: that one is kept, and this card stays open.
            await expect.poll(() => waiting(page), { timeout: 15_000 }).toBe(before)
            await expect(card(code)).toBeVisible()
            await expect(page.getByText(new RegExp(`^${op} · `)).first()).toBeVisible()
            await press(finish)
          }
          await expect(page.getByText('Saved on this tablet', { exact: true }).first()).toBeVisible()
          // The tablet's queue counts the last one a moment after its "Saved on this tablet" (end check: read until it settles).
          await expect.poll(() => waiting(page), { timeout: 15_000 }).toBe(codes.length)
          // owr-s5-34: the floor's offline line as the app says it since owr-s5-16 (#2378; messages/en/floor-offline.json `line`, + the count).
          // FR-4 (fix round 2026-12-21, R3 #11): the line names the device by its own mode and kind — a station tablet (enrolled as a
          // TABLET) says "saved on this tablet", never "this phone" (lib/floor-offline floorDeviceOf). Read from the catalogue.
          await expect(page.getByText(words('floor-offline')('line.tablet')).first()).toBeVisible()
          await flow.shot(page, `scans-offline-${key}`)
          // The tablet starts anew while no server answers, with these reports still on it: the one page it keeps says the number to call, and
          // nothing of the factory. The network back, the app opens by itself and sends what waited.
          await page.reload()
          await expect(page.getByRole('heading', { name: words('floor-help')('noNetwork.title'), exact: true })).toBeVisible()
          await expect(page.getByRole('link', { name: words('floor-calls')('heard.shout', { number: '112' }), exact: true })).toHaveAttribute('href', 'tel:112')
          await expect(page.locator('body')).not.toContainText(new RegExp(`${workOrder.number}|${bundles[0]}`))
          await flow.shot(page, 'floor-without-a-network')
          await context.setOffline(false)
          await expect.poll(() => waiting(page).catch(() => -1), { timeout: 60_000 }).toBe(0)
          await flow.shot(page, `scans-${key}-after-the-network`)
          // Sent, and nothing of it came back: the frame has no word of a refused act.
          await flow.settle()
          await page.reload()
          await expect(page.locator('input.nds-floor-scan-input:visible').first()).toBeVisible({ timeout: 60_000 })
          await quiet(page)
          await expect(page.getByRole('button', { name: words('floor')('frame.openQueue'), exact: true })).toHaveCount(0)
          return
        } else {
          for (const code of codes) {
            await scanUntil(page, code, finish, { field: 'Scan the bundle ticket' })
            await press(finish)
            await drained(page)
          }
        }
        await drained(page)
        await expect(page.getByText('Sent and saved').first()).toBeVisible()
        await flow.shot(page, `scans-${key}`)
      })
    }

    await flow.step('the factory asks for the first piece of what was sewn, and the inspector approves it', async () => {
      await flow.settle()
      await approveFirstPiece(flow, { workOrder: workOrder.number, bundle: sewn[0]! })
      await flow.settle()
    })

    await flow.step('at the quality bench a ticket says that its basket waits for the final inspection, before anybody presses', async () => {
      const device = await tablet(flow, 'QC')
      const { page } = device
      await signIn(flow, device, await worker(flow, 'qc'))
      await tile(page, 'Operation')
      const code = bundles[0]!
      await scanUntil(page, code, page.getByText(words('floor-scans')('refusal.WAITS_INSPECTION.message', { code })), { field: 'Scan the bundle ticket' })
      // Nothing to press here, so nothing of it waits on the tablet and nothing is refused.
      await expect(page.getByRole('button', { name: /^Finish\b/ })).toHaveCount(0)
      expect(await waiting(page)).toBe(0)
      await flow.shot(page, 'scan-waits-for-inspection')
    })

    await flow.settle()
    const planner = await flow.desk('planner')
    const wip = await flow.read(planner.page, `/production/scans/work-orders/${workOrder.id}/wip`)
    // Sewn, the baskets stand at quality. Nobody presses Done there: the final inspection sends them on (13b), and packing comes after it.
    expect(wip).toMatchObject({ allFinished: false, readyToComplete: false })
  },
})
