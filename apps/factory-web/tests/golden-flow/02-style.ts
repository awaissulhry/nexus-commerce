import { expect } from '@playwright/test'
import { seen } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { answerOf, byApi, dialog, press } from './_harness/ui'

/**
 * The style of the first order (made up): a leather touring jacket, PPE category II, one colourway, three sizes. owb-pd-wf1: `autoCode`
 * is the code "A new product" makes from the name; Product facts › Change then gives it `code`.
 */
export const STYLE = { code: 'GF-JKT-01', autoCode: 'GOLDEN-TOURING-JACKET', name: 'Golden touring jacket', sizes: ['50', '52', '54'] as const }

const box = (scope: { getByRole: import('@playwright/test').Page['getByRole'] }, name: string) => scope.getByRole('textbox', { name, exact: true })
const select = (scope: { getByRole: import('@playwright/test').Page['getByRole'] }, name: string) => scope.getByRole('combobox', { name, exact: true })

export default defineStage({
  proves: 'leather in ft² with a standard price, lining, protector; style 2 colours x 3 sizes (here 1 colourway x 3 sizes, the order’s); BOM; routing with minutes',
  async run(flow) {
    const manager = await flow.desk('manager')
    const { page } = manager

    // owb-pd-f3 (the new truth, owb-pd-lm1 / pd4 / lm2 / lm3): "A new product" asks only its name, its type and who it is for ("Make
    // the draft"); the season and the protection are set in Product facts, the size scale, the sizes and the base size on Sizes &
    // measurements — one path each. owb-pd-wf1 (walk O11, prototype productModal): the window has no Code field — the code is made from
    // the name; the stage proves that automatic code, then gives the product its own code in Product facts › Change (the facts step
    // below, through the screens, before any SKU exists). The stage still makes the same draft: GF-JKT-01, jacket, EU 50/52/54 base
    // 52, FW27, PPE II AA.
    const style = await flow.step('the production manager makes the draft product: a jacket named, its code made from the name, from "New product…"', async () => {
      await manager.go('/products/styles')
      await press(page.getByRole('button', { name: 'New product…' }).first())
      const form = dialog(page)
      await expect(form.getByRole('textbox', { name: 'Code', exact: true })).toHaveCount(0)
      // owr-s4-30 (since #2348 owr-s4-11, the New product window as the design): the field reads "Its name"; its accessible name is the
      // whole question, "The name of the product" (aria-label, products newStyle.nameAria).
      await form.getByRole('textbox', { name: 'The name of the product', exact: true }).fill(STYLE.name)
      // owr-s4-f1 (finish row 1): the Type chips are the factory's own product types (the base seed's SEED-PT-JKT-TOUR "Seed touring jacket",
      // a JACKET whose one required fact, the CE class, this stage sets).
      await form.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Seed touring jacket', exact: true }).click()
      const made = await answerOf(page, 'POST', /^\/product\/styles$/, () => press(form.getByRole('button', { name: 'Make the draft' })))
      expect(made.style).toMatchObject({ code: STYLE.autoCode, name: STYLE.name, productType: 'JACKET' })
      await page.waitForURL(/\/products\/styles\/[0-9a-f-]{36}/)
      await expect(page.getByText('Rev 1 draft').first()).toBeVisible()
      return made.style as Record<string, any>
    })
    flow.state.style = { id: style.id, code: style.code }

    await flow.step('its sizes: EU scale, sizes 50/52/54, base size 52 (Sizes & measurements)', async () => {
      await manager.go(`/products/styles/${style.id}?tab=sizes`)
      const scale = select(page, 'Size scale')
      if (await scale.count()) await scale.selectOption({ label: 'SEED-EU-JKT · Seed EU jacket 48-56' })
      const sizes = page.getByRole('group', { name: 'Sizes', exact: true })
      for (const size of STYLE.sizes) await sizes.getByRole('button', { name: size, exact: true }).click()
      await page.getByRole('group', { name: 'Base size', exact: true }).getByRole('button', { name: '52', exact: true }).click()
      const saved = await answerOf(page, 'PATCH', new RegExp(`^/product/styles/${style.id}$`), () => press(page.getByRole('button', { name: 'Apply' }).first()))
      expect(saved.style).toMatchObject({ sizes: [...STYLE.sizes], baseSize: '52' })
    })

    await flow.step('its facts: its code GF-JKT-01, season FW27, PPE category II, EN 17092-3 class AA (Product facts › Change)', async () => {
      await manager.go(`/products/styles/${style.id}?tab=overview`)
      const facts = page.locator('#pd-facts')
      await press(facts.getByRole('button', { name: 'Change' }).first())
      // owb-pd-wf1 (O11): the product's own code, typed where a draft's code changes (before its SKUs exist: they start with it).
      await box(facts, 'Code').fill(STYLE.code)
      await box(facts, 'Season').fill('FW27')
      await facts.getByRole('radio', { name: /Category II PPE/ }).check()
      await select(facts, 'Standard and edition').selectOption({ label: 'EN 17092-3:2020 — class AA' })
      const saved = await answerOf(page, 'PATCH', new RegExp(`^/product/styles/${style.id}$`), () => press(facts.getByRole('button', { name: 'Save' }).first()))
      expect(saved.style).toMatchObject({ code: STYLE.code, season: 'FW27', ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA' })
      flow.state.style.code = saved.style.code
    })

    await flow.step('the brand is the customer (by the API: the production manager may not read customers, so the screen offers no brand)', async () => {
      byApi('02-style: the style’s brand = the customer (PATCH /product/styles/:id): the production_manager template has no parties.view, so the New style dialog and the Overview show no brand picker')
      const current = (await flow.read(page, `/product/styles/${style.id}`)).style
      await flow.write(page, 'PATCH', `/product/styles/${style.id}`, { version: current.version, brandPartyId: flow.state.party.id })
    })

    await flow.step('colourway RED and its three SKUs', async () => {
      // owb-pd-f3: the colourways live in the Overview's closed "Variants and markets" section (S4 settle 12); its address opens it.
      await manager.go(`/products/styles/${style.id}?tab=overview#style-variants`)
      await press(page.getByRole('button', { name: 'Add colourway' }).first())
      let form = dialog(page)
      await box(form, 'Code').fill('RED')
      await box(form, 'Name').fill('Rosso')
      await select(form, 'Main colour').selectOption({ label: 'SEED-RED · Seed red' })
      await answerOf(page, 'POST', /\/colourways$/, () => press(form.getByRole('button', { name: 'Add colourway' })))
      await expect(page.getByText('Colourway added.').first()).toBeVisible()
      await press(page.getByRole('button', { name: 'Generate 3 SKUs' }).first())
      form = dialog(page)
      await answerOf(page, 'POST', /\/skus\/generate$/, () => press(form.getByRole('button', { name: 'Generate 3 SKUs' })))
      for (const size of STYLE.sizes) await expect(page.getByRole('button', { name: new RegExp(`^RED, size ${size}: SKU GF-JKT-01-RED-${size} on`) })).toBeVisible()
      await flow.shot(page, 'variants')
    })

    await flow.step('the BOM: leather by size and colour, lining, protectors; the planned hide yield', async () => {
      await manager.go(`/products/styles/${style.id}?tab=bom`)
      // The list's own section (the check card above it may offer an "Add the first material" of its own).
      const section = page.locator('#pd-mat-list')
      const list = section.getByRole('table', { name: 'Material list' })
      // owr-s4-30 (since owr-s4-15b / owr-s4-20c, the Materials tab as the design): a row of the list says the material's NAME, never
      // its code — the line is found by its name; the window still finds the material by its code.
      const add = async (code: string, name: string, fill: (form: ReturnType<typeof dialog>) => Promise<void>) => {
        // owb-pd-f3 (owb-pd-lm7, the Materials tab as the prototype): an empty list offers "Add the first material"; with lines, the
        // list's foot is a quick row (name · quantity · unit) and the whole window (placement, wastage, by size, by colourway) opens with
        // the tab's key "n" (its ⓘ names it) — the same window as before.
        // owb-pd-f3b (owb-pd-lm15, ONE table): the door follows the list on screen. Each add ends only when its line is in the table,
        // so the empty list's door is gone before the next add (end run 4 clicked it while the list re-read: the click waited 30 s).
        const empty = section.getByRole('button', { name: 'Add the first material' })
        await expect(empty.or(list)).toBeVisible()
        if (await empty.isVisible()) await press(empty)
        else await page.locator('body').press('n')
        const form = dialog(page)
        await form.getByPlaceholder('Leather, lining, protector, zip…').fill(code)
        await form.getByRole('radio', { name: new RegExp(code) }).first().click()
        await box(form, 'Placement').waitFor()
        await fill(form)
        await answerOf(page, 'POST', /\/bom\/lines$/, () => press(form.getByRole('button', { name: 'Add to the BOM' })))
        await expect(page.getByText('Material added to the BOM.').first()).toBeVisible()
        await expect(list.locator('tr[data-line]').filter({ hasText: name })).toBeVisible()
      }
      await add('SEED-LEA-100', 'Seed cowhide 1.2 mm', async (form) => {
        await box(form, 'Placement').fill('Outer shell')
        await form.getByRole('switch', { name: 'Varies by size' }).click()
        await box(form, 'Wastage').fill('5')
        await form.getByRole('switch', { name: 'Varies by colourway' }).click()
      })
      await add('SEED-LIN-200', 'Seed mesh lining', async (form) => {
        await box(form, 'Placement').fill('Body lining')
        await box(form, 'Quantity per garment').fill('1.8')
        await box(form, 'Wastage').fill('5')
        await select(form, 'Colour').selectOption({ label: 'GRY · Grey' })
      })
      await add('SEED-PRO-300', 'Seed shoulder protector level 2', async (form) => {
        await box(form, 'Placement').fill('Shoulder pockets')
        await box(form, 'Quantity per garment').fill('2')
      })

      await page.getByRole('radio', { name: 'By size' }).click()
      // The By size view is the DS SizeColumns grid (B-W2b-241): a cell opens its editor (named "<line>, size <size>")
      // on a double click; Enter saves it (PUT …/sizes, one size).
      const grid = page.getByRole('region', { name: 'By size' })
      const leatherRow = await seen(grid.getByRole('row').filter({ hasText: 'SEED-LEA-100' }))
      const rowIndex = await leatherRow.getAttribute('aria-rowindex')
      for (const [size, quantity] of [['50', '20'], ['52', '21'], ['54', '22']] as const) {
        await grid.locator(`[role="row"][aria-rowindex="${rowIndex}"] [role="gridcell"][col-id="size:${size}"]`).dblclick()
        const cell = page.getByRole('textbox', { name: new RegExp(`SEED-LEA-100, size ${size}$`) })
        await cell.fill(quantity)
        await answerOf(page, 'PUT', /\/bom\/lines\/[0-9a-f-]+\/sizes$/, () => cell.press('Enter'))
        await expect(grid.locator(`[role="row"][aria-rowindex="${rowIndex}"] [role="gridcell"][col-id="size:${size}"]`)).toContainText(quantity)
      }
      await page.getByRole('radio', { name: 'By colourway' }).click()
      await answerOf(page, 'PUT', /\/bom\/lines\/[0-9a-f-]+\/colours$/, () => page.getByRole('combobox', { name: /SEED-LEA-100, colourway RED$/ }).selectOption({ label: 'RED · Red (S-002)' }))

      await box(page, 'Planned hide yield').fill('75')
      await answerOf(page, 'PATCH', /\/revisions\/[0-9a-f-]+$/, () => press(page.getByRole('button', { name: 'Save yield' })))
      await flow.shot(page, 'bom')
    })

    // owb-pd-f3 (the new truth, owb-pd2 / pd6): the Route tab has no "Add operations"; the route is built in the route builder from the
    // factory's departments (each new step takes its department's library operation) with the minutes typed. Same four steps, same check.
    await flow.step('the routing in the route builder: cutting, stitching, quality check, packing, each with its minutes', async () => {
      await manager.go(`/products/styles/${style.id}?tab=routing`)
      await press(page.getByRole('button', { name: 'Edit this route…' }).first())
      const builder = dialog(page)
      const steps = [['Cutting', '12'], ['Stitching', '64'], ['Quality', '6'], ['Packing', '4']] as const
      for (const [name] of steps) await press(builder.getByRole('button', { name: `Add ${name} to the route` }))
      for (const [index, [name, minutes]] of steps.entries()) await builder.getByRole('textbox', { name: `Minutes for step ${index + 1}, ${name}` }).fill(minutes)
      await answerOf(page, 'PUT', /\/routing\/steps$/, () => press(builder.getByRole('button', { name: 'Save the route' })))
      await expect(page.getByText('4 steps in the product’s route.').first()).toBeVisible()
      await flow.shot(page, 'routing')
    })

    const { revisions } = await flow.read(page, `/product/styles/${style.id}/revisions`)
    flow.state.style.revisionId = (revisions as Record<string, any>[]).find((entry) => entry.status === 'DRAFT')!.id
    const path = `/product/styles/${style.id}/revisions/${flow.state.style.revisionId}`
    const bom = (await flow.read(page, `${path}/bom`)).bom
    expect(bom.lines.length).toBe(3)
    // owb-pd-f3: the steps' own minutes. (The read also names each step's library operation; a department's default operation keeps
    // 0 there — the minutes typed in the builder are the step's — so the old whole-answer scan read those zeros.)
    const steps = (await flow.read(page, `${path}/routing`)).routing.steps as { standardMinutes: string }[]
    expect(steps.length, 'four routing steps with their standard minutes').toBeGreaterThanOrEqual(4)
    expect(steps.every((step) => Number(step.standardMinutes) > 0)).toBe(true)
    await flow.settle()
  },
})
