import { expect, type Locator } from '@playwright/test'
import { BRAND_ALPHA, BRAND_BETA } from '../../src/lib/testing/two-brands'
import { expectNothingOf } from './_harness/brand-scan'
import { seen, type Desk, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal } from './_harness/two-brands'
import { draftRowIdsOf, gridCell, linesGrid, tickBox } from './_harness/lines-grid' // session 2: THE lines grid in the portal's order window
import { answerOf, byApi, day, pdf, press } from './_harness/ui'
import { words } from './_harness/words'

/**
 * owr-s1-r5-5 — UI golden flow CP-DESIGN-YES: THE DESIGN YES BEFORE CONFIRM (no-stops wave 3, S1 row 5; plan-S1 § "Row 5" r5-5; prototype
 * rec.js:505-510 the Asks rows, :90 the customer's notice, sheet.js:280-284 the design window, office.js:62 the designer's act). Runs right
 * after cp-portal-draft (stages.ts AFTER_STAGES '16-close') or alone on a fresh stack (`--stages cp-design-yes`): it makes the world it
 * needs — the seeded P1 as Brand Alpha with its portal buyer (two-brands.ts), who may approve, Dina Designer named the brand's factory
 * designer, and the seed's draft order of P1 ("the spring restock", PO-SEED-7004: two lines with their sizes). Then:
 *   1  Sales opens the draft's office page, gives the design to the brand's designer (the first line of "Before the work starts"), and
 *      makes a mockup of the order its picture (the band's picture window, a file from the computer: the office uploads onto a draft);
 *   2  the Buyer sends the draft to the factory (the portal's order window): a line of a style no longer sold to the brand is taken out
 *      first in the lines grid (one size per row: the Buyer ticks every row of that line, then "Take out n"); the order is Sent;
 *   3  the designer sends the design to the OFFICE (the customer is asked nothing yet); Sales looks at it and sends it: the line says that
 *      Brand Alpha looks at it, the band that it waits for the customer; the API names ONE open artwork on the request (r5-1);
 *   4  the Buyer opens its Sent order in the portal: the notice "The designer waits for your approval of the design." → "Look at the
 *      design" → the design window (r5-4) — the mockup named, its name, "Yes, the design is right"; the page says "Thank you. The designer
 *      is told." and the notice goes;
 *   5  Sales confirms the order (the band's Confirm window): the order page says "Design approved" — the artwork asked before Confirm is the
 *      order's own (r5-2, read through, never rewritten), so the customer is never asked twice;
 *   6  no page of the stage shows anything of Brand Beta (the DOM name scan, brand-scan.ts).
 * Every name and word is made up.
 */

const F = words('order-record-flow')
const BW = words('before-work')
const DC = words('designer-contact')
const PO = words('portal-orders')
const AN = words('portal-answers') // the one window of every yes
const RP = words('record-picture')
const DW = words('order-draft') // the portal's order window: its Subject and "Send to the factory" (cp-portal-draft's)
const LG = words('lines-grid') // session 2: THE lines grid — a row's tick, "Take out {count}" in its bar
type Json = Record<string, any>

/** The mockup the office sends (a made-up PDF: the picture rule takes an image or a PDF); its file name as uploaded. */
const MOCKUP = pdf('Made-up race suit mockup CP-R55')
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "Before the work starts" (the design, the price, the pieces, the day): the line that begins with these words. */
const workLine = (desk: Desk, text: string): Locator => desk.page.locator('.fw-bw-line').filter({ hasText: text })

/** F-OC T.2 (th9-order-page's rule): the brand's buyer may answer a yes ("Can approve"). Set-up, once per run. */
async function buyerMayApprove(flow: Flow, office: Desk, partyId: string): Promise<void> {
  const access = await flow.read(office.page, `/partners/${partyId}`)
  const person = ((access.people ?? []) as Json[]).find((entry) => String(entry.email).toLowerCase() === BRAND_ALPHA.portalPerson.email.toLowerCase())
  expect(person, `${BRAND_ALPHA.tradeName}'s buyer is invited`).toBeTruthy()
  if ((person!.capabilities as string[]).includes('approve')) return
  byApi('the buyer’s "Can approve" (the customer page’s people window gives it; its own flow walks it)')
  await flow.write(office.page, 'POST', '/auth/office/step-up', { code: await flow.code(office.person) })
  await flow.write(office.page, 'PATCH', `/partners/${partyId}/people/${person!.id}`, { capabilities: [...new Set([...(person!.capabilities as string[]), 'approve'])], version: person!.version })
}

export default defineStage({
  proves:
    'the design yes before Confirm: Sales gives the design of Brand Alpha’s draft order to the brand’s designer and makes a mockup its picture; its Buyer sends it; the designer sends the design to the office, Sales looks at it and sends it to the customer; the Buyer looks at the design on its own Sent order page and says yes in the design window; Sales confirms and the order reads the design approved — the customer is never asked twice; nothing of Brand Beta',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const alphaId = await flow.seedId('party:P1')
    const designer = await flow.desk('designer')
    const designerName = 'Dina Designer' // as the flow makes its people (_harness/flow.ts NAMES)

    const set = await flow.step('set-up: P1 as Brand Alpha, its buyer may approve, Dina Designer its factory designer; the seed’s draft order PO-SEED-7004', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      await buyerMayApprove(flow, sales, alphaId)
      const slot = (await flow.read(sales.page, `/partners/${alphaId}/factory-designer`)).factoryDesigner
      if (slot.designer?.id !== designer.person.id) await flow.write(sales.page, 'PUT', `/partners/${alphaId}/factory-designer`, { designerId: designer.person.id, backupId: null, version: slot.version })
      const drafts = (await flow.read(sales.page, `/sales/order-requests?status=DRAFT&partyId=${alphaId}`)).requests as Json[]
      const draft = drafts.find((row) => row.customerRef === 'PO-SEED-7004')
      expect(draft, 'the seed’s draft order of Brand Alpha').toBeTruthy()
      return { id: draft!.id as string }
    })

    await flow.step('1 · Sales gives the graphics to the designer and makes a mockup the draft order’s picture (the band’s picture window)', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/new?draft=${set.id}`)
      // Both lines are products of the catalogue, so nothing must be drawn ("Design: as the product is"): Sales gives it all the same, on the
      // People card; the first line of "Before the work starts" then says who has it.
      const give = page.getByRole('button', { name: F('people.designer'), exact: true })
      const has = workLine(sales, BW('design.DESIGNER', { name: designerName }))
      // Asked of the order itself, not of the screen: one look at a page that still opens can miss the button, and a press that is left out is told by nobody.
      const withDesigner = (await flow.read(sales.page, `/sales/orders/requests/${set.id}/band`)).withDesigner as boolean
      if (!withDesigner) await answerOf(page, 'POST', /^\/sales\/orders\/designer$/, () => press(give, 60_000))
      await seen(has, 60_000)
      await seen(page.getByText(F('tag.DESIGN_HELP'), { exact: true }).first(), 60_000)
      // The band's picture opens its window; a file from the computer is uploaded and becomes the order's picture at once (the seed's
      // picture is no file of the order: the mockup replaces it).
      const pictureNow = async (): Promise<string | null> => (await flow.read(sales.page, `/sales/orders/requests/${set.id}/band`)).send?.pictureFileId ?? null
      const before = await pictureNow()
      await press(page.locator('.fw-flow-bandpic button[data-picture]').first())
      const win = page.getByRole('dialog', { name: RP('window.title') })
      await seen(win, 30_000)
      await win.getByLabel(RP('window.pick'), { exact: true }).setInputFiles(MOCKUP)
      await expect.poll(pictureNow, { timeout: 120_000 }).not.toBe(before)
      await page.keyboard.press('Escape')
      await expectNothingOf(page, BRAND_BETA, [], 'Sales: Brand Alpha’s draft order')
      await flow.shot(page, 'design-yes-help-and-picture')
    })

    await flow.step('2 · the Buyer sends the draft to the factory (the portal’s order window): the order is Sent', async () => {
      const buyer = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      const { page } = buyer
      const draftNow = async (): Promise<Json> => (await flow.read(sales.page, `/sales/order-requests/${set.id}/draft`)).request as Json
      const problemsOf = async (): Promise<Json[]> => (await draftNow()).problems as Json[]
      await buyer.go(`/orders/new?draft=${set.id}`)
      const win = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: DW('mail.subject'), exact: true }) })
      const grid = linesGrid(win)
      // The seed's draft names a style no longer sold to the brand ("remove the line"): the Buyer takes that line out, as it asks. The grid
      // has ONE size per row, so a line of two sizes is two rows: the Buyer ticks every row of the line, and "Take out n" in the grid's bar
      // takes the whole line out (kept: "Put it back").
      for (let turn = 0; turn < 4; turn++) {
        const draft = await draftNow()
        const problem = (draft.problems as Json[])[0]
        if (!problem) break
        expect(problem.code, `a problem of the seed's draft the Buyer can fix: ${JSON.stringify(problem)}`).toBe('STYLE_NOT_SOLD')
        const line = [...(draft.lines as Json[]), ...((draft.customLines ?? []) as Json[])].find((entry) => entry.id === problem.lineId)
        expect(line, `the line of the problem: ${JSON.stringify(problem)}`).toBeTruthy()
        const product = String(line!.style?.name ?? '').trim() || String(line!.style?.code ?? '')
        const lineRef = { id: line!.id as string, key: (line!.key ?? null) as string | null }
        let rows: string[] = []
        await expect.poll(async () => (rows = await draftRowIdsOf(grid, lineRef)).length, { timeout: 60_000, message: `the rows of line ${line!.seq} in the grid` }).toBeGreaterThan(0)
        if (product !== '') for (const rowId of rows) await expect(gridCell(grid, rowId, 'product'), 'the row the Buyer ticks is of the style no longer sold').toContainText(product)
        // A tick holds only while the rows' data stays (01-customer's tickRows): each row is ticked while its box is not, until the grid's
        // bar says "Take out n" for all the line's rows; that press is tried again with the ticks if a new read of the rows took them away.
        const takeOut = win.getByRole('button', { name: LG('bar.takeOut', { count: rows.length }), exact: true })
        await expect(async () => {
          for (const rowId of rows) {
            const box = tickBox(grid, rowId)
            if (!(await box.locator('input[type="checkbox"]').first().isChecked({ timeout: 5_000 }))) await box.click({ timeout: 5_000 })
          }
          await takeOut.click({ timeout: 3_000 })
        }).toPass({ timeout: 60_000 })
        await expect.poll(async () => (await draftRowIdsOf(grid, lineRef)).length, { timeout: 60_000, message: `line ${line!.seq} leaves the grid` }).toBe(0)
      }
      await expect.poll(problemsOf, { timeout: 60_000 }).toEqual([])
      await press(win.getByRole('button', { name: DW('window.send'), exact: true }), 60_000)
      await expect.poll(async () => ((await flow.read(sales.page, `/sales/order-requests/${set.id}`)).request as Json).status, { timeout: 60_000 }).toBe('SENT')
      await flow.shot(page, 'design-yes-draft-sent')
      await flow.settle()
    })

    await flow.step('3 · the designer sends the design to the office: nothing of it goes to the customer before the office looked at it', async () => {
      const { page } = designer
      await designer.go(`/sales/orders/new?draft=${set.id}`)
      await press(workLine(designer, BW('design.DESIGNER_you')).getByRole('button', { name: BW('design.send'), exact: true }), 60_000)
      await seen(page.getByText(F('design.withOffice')).first(), 60_000)
      const asked = (await flow.read(sales.page, `/approvals-out?recordType=PortalOrderRequest&recordId=${set.id}`)).requests as Json[]
      expect(asked.filter((request) => request.status === 'OPEN'), 'the customer is asked nothing yet').toEqual([])
      await flow.shot(page, 'design-yes-with-the-office')
    })

    await flow.step('3b · Sales looks at the design and sends it: the order says it waits for Brand Alpha', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/new?draft=${set.id}`)
      const row = workLine(sales, BW('design.OFFICE'))
      // One way for a design to the customer: the office looks at it first (the window shows it and names its file), then sends it.
      await press(row.getByRole('button', { name: BW('design.look'), exact: true }), 60_000)
      const look = page.getByRole('dialog', { name: DC('look.title', { customer: BRAND_ALPHA.tradeName }), exact: true })
      await seen(look, 30_000)
      await seen(look.getByText(MOCKUP.name, { exact: true }).first(), 60_000)
      await press(look.getByRole('button', { name: DC('look.send', { customer: BRAND_ALPHA.tradeName }), exact: true }))
      await expect(look).toBeHidden({ timeout: 60_000 })
      await seen(workLine(sales, BW('design.CUSTOMER', { customer: BRAND_ALPHA.tradeName })), 60_000)
      await seen(page.getByText(F('tag.DESIGN_WAITS'), { exact: true }).first(), 60_000)
      const asked = ((await flow.read(sales.page, `/approvals-out?recordType=PortalOrderRequest&recordId=${set.id}`)).requests as Json[]).filter((request) => request.status === 'OPEN')
      expect(asked.map((request) => request.kind), 'ONE open artwork on the Sent order').toEqual(['ARTWORK'])
      await flow.shot(page, 'design-yes-sent')
      return { requestId: asked[0]!.id as string }
    })

    await flow.step('4 · the Buyer looks at the design on its Sent order page and says yes in the design window', async () => {
      const buyer = await signInToPortal(flow, BRAND_ALPHA, alphaId)
      const { page } = buyer
      await buyer.go(`/orders/requests/${set.id}`)
      await seen(page.getByText(PO('look.notice.design')).first(), 60_000)
      await press(page.getByRole('button', { name: PO('look.notice.lookDesign') }).first())
      // The one window of every yes: the whole file, who signs, one press; for ten seconds it can be taken back, then the factory has it.
      const win = page.getByRole('dialog', { name: new RegExp(`${escape(AN('window.titleOne', { name: '' }))}$`) })
      await seen(win, 30_000)
      await expect(win.locator(`[aria-label*="${MOCKUP.name}"], [title*="${MOCKUP.name}"]`).or(win.getByText(MOCKUP.name)).first(), 'what the office sent: the mockup, named').toBeAttached({ timeout: 60_000 })
      await expect(win.locator('canvas, img').first(), 'the file itself').toBeVisible({ timeout: 60_000 })
      await seen(win.getByText(AN('window.signedMade', { name: BRAND_ALPHA.portalPerson.name }), { exact: true }))
      const open = async () => ((await flow.read(sales.page, `/approvals-out?recordType=PortalOrderRequest&recordId=${set.id}`)).requests as Json[]).find((request) => request.kind === 'ARTWORK')!.status as string
      await press(win.getByRole('button', { name: new RegExp(`^${escape(AN('window.yesOne'))}\\b`) }), 60_000)
      await seen(page.getByText(new RegExp(`^${escape(AN('said.yes', { count: 1 })).split('\\.')[0]!}`)).first(), 60_000)
      expect(await open(), 'the factory hears nothing while the yes can be taken back').toBe('OPEN')
      await expect.poll(open, { timeout: 60_000, message: 'then the factory has the yes' }).toBe('APPROVED')
      await expect(page.getByText(PO('look.notice.design'))).toHaveCount(0, { timeout: 60_000 })
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s Buyer: its Sent order and the design window')
      await flow.shot(page, 'design-yes-customer-yes')
    })

    await flow.step('5 · Sales confirms the order: the order page says "Design approved" (the yes asked before Confirm is the order’s own)', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/new?draft=${set.id}`)
      await press(page.getByRole('button', { name: F('act.confirm') }).first(), 60_000)
      const win = page.getByRole('dialog', { name: F('lm.confirm.title') })
      await seen(win, 30_000)
      const promised = win.getByLabel(F('cf.promised'), { exact: true })
      if (await promised.isEnabled().catch(() => false)) await promised.fill(day(30))
      await press(win.getByRole('button', { name: F('lm.confirm.act'), exact: true }), 60_000)
      const orderId = await expect
        .poll(async () => ((await flow.read(sales.page, `/sales/order-requests/${set.id}`)).request as Json).salesOrder?.id ?? null, { timeout: 120_000 })
        .not.toBeNull()
        .then(async () => ((await flow.read(sales.page, `/sales/order-requests/${set.id}`)).request as Json).salesOrder.id as string)
      await sales.go(`/sales/orders/${orderId}`)
      await seen(page.getByText(F('tag.DESIGN_APPROVED'), { exact: true }).first(), 60_000)
      // Read through, never rewritten: the order's list names the request's own artwork, approved.
      const list = (await flow.read(sales.page, `/approvals-out?recordType=SalesOrder&recordId=${orderId}`)).requests as Json[]
      expect(list.find((request) => request.kind === 'ARTWORK'), 'the order’s design: the request’s artwork, approved').toMatchObject({ status: 'APPROVED', record: { type: 'PortalOrderRequest', id: set.id } })
      await expectNothingOf(page, BRAND_BETA, [], 'Sales: the confirmed order')
      await flow.shot(page, 'design-yes-order-approved')
    })
  },
})
