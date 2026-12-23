import { expect } from '@playwright/test'
import { CERTIFICATE } from './03-certificate'
import { STYLE } from './02-style'
import { quiet, scanUntil, signIn, signWithPin, tablet, tile, worker, WORKERS } from './_harness/floor'
import { seen, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { answerOf, chooseFromMenu, dialog, pickDate, press } from './_harness/ui'
import { words } from './_harness/words'

/**
 * The final inspection of the whole lot, by one who made none of it. The sewn baskets wait for it at quality; passed, it writes their Done there itself,
 * so their garments count as made and get their labels only then.
 */
async function inspectTheLot(flow: Flow): Promise<void> {
  const workOrder = flow.state.workOrder as { id: string; number: string }
  const device = await tablet(flow, 'QC')
  const { page } = device
  const bench = WORKERS.bench

  await flow.step('the bench inspector signs in on the inspection tablet and opens the work order: she made none of it', async () => {
    await signIn(flow, device, await worker(flow, 'bench'))
    await tile(page, 'Final inspection')
    await scanUntil(page, workOrder.number, page.getByText('You made none of these garments.'), { field: "Scan the work order's traveller" })
    await flow.shot(page, 'bench-gate')
  })

  await flow.step('the inspection on its plan (FIN-JACKET): the whole AQL sample, every check group passes, the measure; no label is asked for; signed PASS', async () => {
    await signIn(flow, device, await worker(flow, 'bench'))
    await tile(page, 'Final inspection')
    await scanUntil(page, workOrder.number, page.getByText('You made none of these garments.'), { field: "Scan the work order's traveller" })
    await press(page.getByRole('button', { name: 'Start the inspection' }))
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
      await press(page.getByRole('group', { name: 'Which size?' }).getByRole('button').first())
      const pad = page.getByRole('group', { name: 'Measured' })
      for (const key of nominal!.replace(',', '.')) await pad.getByRole('button', { name: key, exact: true }).click()
      await record(() => press(page.getByRole('button', { name: /^Save · within/ })))
      await expect(page.getByRole('list', { name: 'Values measured' }).getByText(new RegExp(`^Garment 1 · size \\d+: ${nominal!.replace('.', '\\.')} \\S+, within`))).toBeVisible()
      // Back from the point (its next garment waits) to the list of points.
      await press(page.getByRole('button', { name: 'Back', exact: true }))
      await expect(section('Measurements')).toBeVisible()
    }
    // No garment has a label yet, so no number is asked for: the page says that the labels come after this inspection.
    await section('Serial or batch').click()
    await expect(page.getByText(words('floor-final-plan')('serial.later')).first()).toBeVisible()
    await expect(page.getByRole('textbox', { name: /^Scan the batch label/ })).toHaveCount(0)
    for (const name of ['AQL sample', 'Checks', 'Measurements', 'Serial or batch']) await expect(section(name)).toHaveAccessibleName(new RegExp(`^${name} Done$`))
    await expect(page.getByText('The result as it stands: PASS.').first()).toBeVisible()
    await answerOf(page, 'POST', /\/decide$/, async () => {
      await press(page.getByRole('button', { name: 'Sign PASS', exact: true }))
      await signWithPin(page, bench.pin)
    })
    await expect(page.getByText(/^INS-.* · passed/).first()).toBeVisible()
    await flow.shot(page, 'inspection-passed')
  })

  const planner = await flow.desk('planner')
  const wip = () => flow.read(planner.page, `/production/scans/work-orders/${workOrder.id}/wip`)
  // The inspection wrote the Done of the quality step for every basket it looked at; only packing is still to come.
  await expect.poll(async () => ((await wip()).operations as Record<string, any>[]).map((operation) => [operation.seq, operation.good])).toEqual([[10, 8], [20, 8], [30, 8], [40, 0]])
}

export default defineStage({
  proves:
    'final inspection by an inspector who made none of the units (the bench on the inspection tablet): passed, it sends the baskets on itself; then batch number and garment label at the packing bench; refused while the certificate does not cover (the office’s lapse check: once it expires the gate refuses every garment; on the tablet: the certificate suspended → no label prints, reinstated → it prints)',
  blocked:
    'an EXPIRED certificate cannot be made on purpose: a registered certificate’s dates are frozen (…_product_guards) and the server clock is real. The office lapse check shows the refusal on a date after the certificate ends; the tablet’s refusal is shown with the certificate suspended (the same gate and the same words on the floor), then reinstated',
  async run(flow) {
    const workOrder = flow.state.workOrder as { id: string; number: string }
    const certificateId = flow.state.certificate.id as string

    await inspectTheLot(flow)

    await flow.step('the admin adds the 100×100 mm garment label printer at A1 (the seeded one is 100×50)', async () => {
      const admin = await flow.desk('admin')
      const { page } = admin
      await admin.go('/admin/devices?mode=printers')
      await press(page.getByRole('button', { name: 'Add printer' }).first())
      const form = dialog(page)
      await form.getByRole('combobox', { name: 'Site', exact: true }).selectOption({ label: 'Seed plant A1' })
      await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Golden garment label printer')
      await form.getByRole('textbox', { name: 'Label width', exact: true }).fill('100')
      await form.getByRole('textbox', { name: 'Label height', exact: true }).fill('100')
      // Its code and its address are given by themselves; who knows the printer writes them under "For the technician".
      await form.locator('summary', { hasText: 'For the technician' }).click()
      await form.getByRole('textbox', { name: 'Code', exact: true }).fill('LBL-GF')
      await form.getByRole('textbox', { name: 'Address of the printer', exact: true }).fill('golden-label:9100')
      await answerOf(page, 'POST', /^\/print\/printers$/, () => press(form.getByRole('button', { name: 'Save printer' })))
      await expect(page.getByText('Printer added.').first()).toBeVisible()
    })

    await flow.step('the office lapse check: on the day after the certificate ends, the gate refuses the garments', async () => {
      const inspector = await flow.desk('inspector')
      const { page } = inspector
      await inspector.go(`/compliance/certificates/${certificateId}?tab=coverage`)
      await expect(page.getByText('What it blocks when it lapses').first()).toBeVisible()
      await pickDate(page, page.locator('#fw-ce-lapse-date'), '2031-01-15')
      await press(page.getByRole('button', { name: /^Check \d+ garments?$/ }).first())
      await expect(page.getByText(/^On .* the gate would refuse \d+ of \d+ garments/).first()).toBeVisible()
      await flow.shot(page, 'lapse-check')
    })

    await flow.step(`the inspector marks ${CERTIFICATE.number} suspended (the notified body’s words)`, async () => {
      const inspector = await flow.desk('inspector')
      const { page } = inspector
      await inspector.go(`/compliance/certificates/${certificateId}`)
      // B-TH-267: the band (with its "⋯") stands while the certificate is read, its menu then holds only Keyboard; the actions
      // come with the record, so the menu is opened once the record shows (and again until the item is there).
      await expect(page.getByRole('tab', { name: /^Coverage/ }).or(page.getByRole('link', { name: /^Coverage/ })).first()).toBeVisible()
      await chooseFromMenu(page.getByRole('button', { name: 'More actions' }).first(), page.getByRole('menuitem', { name: 'Mark suspended…' }))
      const form = dialog(page)
      await form.getByRole('textbox', { name: "The notified body's words" }).or(form.getByRole('textbox', { name: 'The notified body’s words' })).first().fill('Suspended for a check of the test house (made up)')
      await answerOf(page, 'POST', /\/suspend$/, () => press(form.getByRole('button', { name: 'Mark suspended' })))
      await expect(page.getByText(`${CERTIFICATE.number} is suspended: the gate refuses what it covered.`).first()).toBeVisible()
    })

    const device = await tablet(flow, 'PACK')
    const { page } = device
    const open = async () => {
      await signIn(flow, device, await worker(flow, 'packer'))
      await tile(page, 'Garment labels')
      await scanUntil(page, workOrder.number, page.getByRole('radio', { name: /^50\b/ }))
      await page.getByRole('radio', { name: /^50\b/ }).first().click()
      await quiet(page)
    }

    await flow.step('on the packing tablet: no garment label prints while no valid certificate covers the size', async () => {
      await open()
      await expect(page.getByText(`No valid certificate covers size 50 of ${STYLE.name}`).first()).toBeVisible()
      await expect(page.getByText('Labels cannot print. Tell quality.').first()).toBeVisible()
      await expect(page.getByRole('button', { name: /^Print 2 labels · RED 50/ })).toBeDisabled()
      await flow.shot(page, 'labels-refused')
    })

    await flow.step(`the inspector reinstates ${CERTIFICATE.number}`, async () => {
      const inspector = await flow.desk('inspector')
      await inspector.go(`/compliance/certificates/${certificateId}`)
      await press(inspector.page.getByRole('button', { name: 'Reinstate…' }).first())
      await answerOf(inspector.page, 'POST', /\/reinstate$/, () => press(dialog(inspector.page).getByRole('button', { name: 'Reinstate', exact: true })))
      await expect(inspector.page.getByText(`${CERTIFICATE.number} is valid again.`).first()).toBeVisible()
    })

    await flow.step('the packer prints every garment label: the batch number on each, the certificate in force', async () => {
      await open()
      await expect(page.getByText(new RegExp(`certificate ${CERTIFICATE.number} valid until`)).first()).toBeVisible()
      await expect(page.getByText(new RegExp(`batch ${flow.state.workOrder.batch}`)).first()).toBeVisible()
      const printer = page.getByRole('radiogroup', { name: 'Which label printer?' })
      if (await printer.isVisible()) await printer.getByRole('radio', { name: /LBL-GF/ }).click()
      const printed = await answerOf(page, 'POST', /^\/production\/serials\/work-orders\/[0-9a-f-]+\/labels$/, () => press(page.getByRole('button', { name: /^Print all \(8\)/ })))
      expect(printed).toMatchObject({ tracking: 'BATCH', refused: [] })
      await expect(page.getByText(/^Sent to the printer: 8 labels/).first()).toBeVisible()
      await flow.shot(page, 'labels-printed')
    })
    await flow.settle()
  },
})
