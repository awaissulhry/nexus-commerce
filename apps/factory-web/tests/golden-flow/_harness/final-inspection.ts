import { expect } from '@playwright/test'
import { basketNameOf } from '../../../src/floor/basket/model'
import { scan, scanUntil, signIn, signWithPin, tablet, tile, worker, WORKERS } from './floor'
import { seen, type Flow } from './flow'
import { answerOf, press } from './ui'
import { words } from './words'

/**
 * The final inspection of the whole lot, by one who made none of it. The sewn baskets wait for it at quality; passed, it writes their Done there itself,
 * so their garments count as made and get their labels only then. `numbers`: the garments have their labels already, each with a number of its own.
 * `leaveOut`: this basket is not looked at now (the last letters of its code stand on the button). `round`: a second inspection of the order.
 */
export async function inspectTheLot(flow: Flow, workOrder: { readonly id: string; readonly number: string }, { numbers = [], leaveOut, round = '' }: { readonly numbers?: readonly string[]; readonly leaveOut?: string; readonly round?: string } = {}): Promise<void> {
  const device = await tablet(flow, 'QC')
  const { page } = device
  const bench = WORKERS.bench

  await flow.step('the bench inspector signs in on the inspection tablet and opens the work order: she made none of it' + round, async () => {
    await signIn(flow, device, await worker(flow, 'bench'))
    await tile(page, 'Final inspection')
    await scanUntil(page, workOrder.number, page.getByText('You made none of these garments.'), { field: "Scan the work order's traveller" })
    await flow.shot(page, 'bench-gate')
  })

  await flow.step('the inspection on its plan (FIN-JACKET): the whole AQL sample, every check group passes, the measure; no label is asked for; signed PASS' + round, async () => {
    await signIn(flow, device, await worker(flow, 'bench'))
    await tile(page, 'Final inspection')
    await scanUntil(page, workOrder.number, page.getByText('You made none of these garments.'), { field: "Scan the work order's traveller" })
    await press(page.getByRole('button', { name: 'Start the inspection' }))
    if (leaveOut) {
      const basket = page.getByRole('group', { name: words('floor-final')('picks.title') }).getByRole('button', { name: new RegExp(`^${basketNameOf(leaveOut)}\\b`) })
      await press(basket)
      await expect(basket).toHaveAttribute('aria-pressed', 'false')
      await flow.shot(page, 'inspection-leaves-one-out')
    }
    await answerOf(page, 'POST', /^\/quality\/inspections$/, () => press(page.getByRole('button', { name: 'Open the inspection' })))
    // The bench on the plan (B-W2b-109): one section at a time; every answer is one record sent from the tablet.
    const record = (action: () => Promise<unknown>) => answerOf(page, 'POST', /^\/quality\/queue\/record$/, action)
    const section = (name: string) => page.getByRole('group', { name: 'Sections of the inspection' }).getByRole('button', { name: new RegExp(`^${name}`) })
    // The AQL sample: every piece of it looked at, no defect found.
    const aql = await seen(page.getByRole('region', { name: /^AQL .* · sample \d+$/ }))
    const sample = Number(/sample (\d+)/.exec(await aql.innerText())?.[1])
    expect(sample, 'the plan’s sample size').toBeGreaterThan(0)
    for (let piece = 0; piece < sample; piece++) await record(() => press(aql.getByRole('button', { name: '+ one piece', exact: true })))
    await expect(aql.getByText(`${sample} of ${sample} inspected`).first()).toBeVisible()
    // The plan's checks: every group passes.
    await section('Checks').click()
    const checks = page.getByRole('region', { name: "The plan's checks" })
    const groups = checks.getByRole('button', { name: 'Group passes', exact: true })
    await groups.first().waitFor()
    const count = await groups.count()
    for (let group = 0; group < count; group++) await record(() => press(groups.nth(group)))
    await expect(checks.getByText(/^(\d+) of \1 checked$/).first()).toBeVisible()
    // Each point of measure: a garment's size, its value on the pad (the target), saved within tolerance.
    await section('Measurements').click()
    const points = page.getByRole('list', { name: 'Measurements' }).getByRole('button')
    await points.first().waitFor()
    for (let point = 0, total = await points.count(); point < total; point++) {
      const nominal = /(\d+(?:[.,]\d+)?) ± /.exec(await points.nth(point).innerText())?.[1]
      expect(nominal, 'the point’s target').toBeTruthy()
      await press(points.nth(point))
      // One size in the lot: the page does not ask which.
      const pad = page.getByRole('group', { name: 'Measured' })
      const sizes = page.getByRole('group', { name: 'Which size?' }).getByRole('button')
      await seen(sizes.or(pad))
      if (await sizes.first().isVisible()) await press(sizes.first())
      for (const key of nominal!.replace(',', '.')) await pad.getByRole('button', { name: key, exact: true }).click()
      await record(() => press(page.getByRole('button', { name: /^Save · within/ })))
      await expect(page.getByRole('list', { name: 'Values measured' }).getByText(new RegExp(`^Garment 1 · size \\d+: ${nominal!.replace('.', '\\.')} \\S+, within`))).toBeVisible()
      // Back from the point (its next garment waits) to the list of points.
      await press(page.getByRole('button', { name: 'Back', exact: true }))
      await expect(section('Measurements')).toBeVisible()
    }
    await section('Serial or batch').click()
    if (numbers.length === 0) {
      // No garment has a label yet, so no number is asked for: the page says that the labels come after this inspection.
      await expect(page.getByText(words('floor-final-plan')('serial.later')).first()).toBeVisible()
      await expect(page.getByRole('textbox', { name: /^Scan the batch label/ })).toHaveCount(0)
    } else {
      // Each garment has its label with a number of its own: every one of them is read.
      for (const number of numbers) await record(() => scan(page, number, { field: words('floor-final-plan')('serial.scanSerial') }))
    }
    for (const name of ['AQL sample', 'Checks', 'Measurements', 'Serial or batch']) await expect(section(name)).toHaveAccessibleName(new RegExp(`^${name} Done$`))
    await expect(page.getByText('The result as it stands: PASS.').first()).toBeVisible()
    await answerOf(page, 'POST', /\/decide$/, async () => {
      await press(page.getByRole('button', { name: 'Sign PASS', exact: true }))
      await signWithPin(page, bench.pin)
    })
    await expect(page.getByText(/^INS-.* · passed/).first()).toBeVisible()
    await flow.shot(page, 'inspection-passed')
  })
}
