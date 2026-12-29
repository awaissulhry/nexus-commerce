import { expect, type Locator } from '@playwright/test'
import { BRAND_ALPHA } from '../../src/lib/testing/two-brands'
import { seen, type Desk, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { ensureBrand, signInToPortal, type PortalDesk } from './_harness/two-brands'
import { byApi, day, pdf, press } from './_harness/ui'
import { startsWith, words } from './_harness/words'

/**
 * A CUSTOMER'S YES TO A DESIGN IS TAKEN BACK. The brand's buyer says yes to the design of a confirmed order, and it stands on their order. The office
 * learns that it was the wrong drawing: "Take back…" beside the yes, a reason with one press, "Take it back". The order says who took it back and
 * why, and that the design is asked again. Undo in time: the yes counts again, as it was, and the customer never hears of it. Taken back once
 * more, the customer reads why in the order's chat; the office asks anew with one press, and the buyer says yes again. The server is asked at
 * each point; the first question keeps its history.
 */
type Json = Record<string, any>

const F = words('order-record-flow')
const BACK = words('customer-override')
const LOOK = words('designer-contact')
const RP = words('record-picture')
const PO = words('portal-orders')
const AN = words('portal-answers')
/** The message of a taken-back yes, as its reader (who reads English) gets it: what happened, and then the reason in quotation marks. */
const PUT_BACK = 'Put back by us. The answer counts no more: the design is asked again.'
/** The customer is told by the worker, this long after the press: an Undo before it leaves no word anywhere. */
const TOLD_AFTER_MS = 12_000
const DESIGN = pdf('Made-up design YB-1')
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The brand's buyer may answer a yes ("Can approve"). Set-up, once per run. */
async function buyerMayApprove(flow: Flow, office: Desk, partyId: string): Promise<void> {
  const { people } = (await flow.read(office.page, `/partners/${partyId}`)) as { people: Json[] }
  const person = people.find((entry) => entry.email === BRAND_ALPHA.portalPerson.email)!
  if ((person.capabilities as string[]).includes('approve')) return
  await flow.write(office.page, 'POST', '/auth/office/step-up', { code: await flow.code(office.person) })
  await flow.write(office.page, 'PATCH', `/partners/${partyId}/people/${person.id}`, { capabilities: [...(person.capabilities as string[]), 'approve'], version: person.version })
}

export default defineStage({
  proves: 'a customer’s yes to the design of a confirmed order is taken back by the office with a reason and one press, undone, and taken back again; the customer reads why; the office asks anew with one press and the customer says yes again',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const owner = await flow.desk('owner')
    const alphaId = await flow.seedId('party:P1')
    const set = await flow.step('set-up: P1 as Brand Alpha, its buyer may approve; a confirmed order of one jacket', async () => {
      await ensureBrand(flow, sales, BRAND_ALPHA, alphaId)
      await buyerMayApprove(flow, sales, alphaId)
      byApi('the order (07-order walks the order’s way)')
      const { order } = (await flow.write(
        sales.page,
        'POST',
        '/sales/orders/manual',
        { companyId: flow.companyId, partyId: alphaId, customerRef: 'PO-YES-BACK-1', promiseDate: day(40), depositPct: null, lines: [{ styleId: await flow.seedId('product:style:JKT-01'), colourwayId: await flow.seedId('product:colourway:JKT-01:BLK'), sizes: [{ size: '50', quantity: 2 }] }] },
        201,
      )) as Json
      await flow.settle()
      return { id: order.id as string, number: order.number as string }
    })
    const buyer = await signInToPortal(flow, BRAND_ALPHA, alphaId)

    const asks = async (): Promise<Json[]> => ((await flow.read(sales.page, `/approvals-out?recordType=SalesOrder&recordId=${set.id}`)).requests as Json[]).filter((request) => request.kind === 'ARTWORK')
    const askOf = async (id: string): Promise<Json> => (await flow.read(owner.page, `/approvals-out/${id}`)).request as Json
    /** What the order's chat says to the customer. */
    const chat = async (): Promise<Json[]> => (await flow.read(buyer.page, `/portal/threads/SalesOrder/${set.id}`)).messages as Json[]
    const card = (desk: Desk): Locator => desk.page.locator('#confirmation')

    /** Sales sends the design from the order's own page: it is looked at first, then sent. */
    const send = async (door: string): Promise<string> => {
      const before = (await asks()).map((request) => request.id as string)
      await sales.go(`/sales/orders/${set.id}?tab=changes`)
      await press(card(sales).getByRole('button', { name: door, exact: true }), 60_000)
      const look = sales.page.getByRole('dialog', { name: LOOK('look.title', { customer: BRAND_ALPHA.tradeName }), exact: true })
      await seen(look, 30_000)
      await press(look.getByRole('button', { name: LOOK('look.send', { customer: BRAND_ALPHA.tradeName }), exact: true }), 60_000)
      await expect(look).toBeHidden({ timeout: 60_000 })
      let made: string | undefined
      await expect.poll(async () => (made = (await asks()).find((request) => request.status === 'OPEN' && !before.includes(request.id as string))?.id as string | undefined), { timeout: 60_000 }).toBeTruthy()
      return made!
    }
    /** The buyer says yes on the order's page. */
    const sayYes = async (desk: PortalDesk, id: string) => {
      await desk.go(`/orders/${set.id}`)
      await press(desk.page.getByRole('button', { name: PO('look.notice.lookDesign'), exact: true }).first(), 60_000)
      const win = desk.page.getByRole('dialog', { name: new RegExp(`${escape(AN('window.titleOne', { name: '' }))}$`) })
      await seen(win, 30_000)
      await expect(win.locator('canvas, img').first(), 'the file itself').toBeVisible({ timeout: 60_000 })
      await press(win.getByRole('button', { name: startsWith(AN('window.yesOne')) }), 60_000)
      await expect.poll(async () => (await askOf(id)).status, { timeout: 60_000, message: 'the factory has the yes' }).toBe('APPROVED')
    }
    /** The office takes it back: the reason with one press. */
    const takeBack = async (reason: string) => {
      const { page } = owner
      await press(card(owner).getByRole('button', { name: BACK('takeBack.act'), exact: true }), 60_000)
      const win = page.getByRole('dialog', { name: BACK('takeBack.title'), exact: true })
      await seen(win, 30_000)
      await seen(win.getByText(BACK('takeBack.nothing'), { exact: true }), 30_000)
      await press(win.getByRole('button', { name: reason, exact: true }))
      await flow.shot(page, 'design-yes-back-window')
      await press(win.getByRole('button', { name: BACK('takeBack.go'), exact: true }))
      await flow.stepUpUntilHidden(page, owner.person, win)
      await seen(page.getByText(BACK('takeBack.done', { customer: BRAND_ALPHA.tradeName }), { exact: true }).first(), 30_000)
    }

    const first = await flow.step('Sales gives the order its design and sends it; the buyer says yes: the order says so', async () => {
      const { page } = sales
      await sales.go(`/sales/orders/${set.id}`)
      await press(page.locator('.fw-flow-bandpic button[data-picture]').first(), 60_000)
      const win = page.getByRole('dialog', { name: RP('window.title') })
      await seen(win, 30_000)
      await win.getByLabel(RP('window.pick'), { exact: true }).setInputFiles(DESIGN)
      await expect.poll(async () => ((await flow.read(page, `/files?recordType=SalesOrder&recordId=${set.id}`)).files as Json[]).some((file) => file.originalName === DESIGN.name && file.status === 'AVAILABLE'), { timeout: 120_000 }).toBe(true)
      await page.keyboard.press('Escape')
      const id = await send(F('design.look'))
      await sayYes(buyer, id)
      // What they said yes to stands on their order, big and under Files, and no picture is asked for any more.
      await buyer.go(`/orders/${set.id}`)
      await seen(buyer.page.getByRole('button', { name: PO('look.help.chat'), exact: true }).last(), 60_000)
      await expect(buyer.page.getByText(PO('look.mock.none'), { exact: true })).toHaveCount(0, { timeout: 60_000 })
      await flow.shot(buyer.page, 'design-yes-back-their-design')
      const { groups } = (await flow.read(buyer.page, `/portal/sales-orders/${set.id}/files`)) as Json
      expect(JSON.stringify(groups), 'and under Files').toContain('The design you said yes to')
      await owner.go(`/sales/orders/${set.id}?tab=changes`)
      await seen(card(owner).getByText(new RegExp(`^${escape(BRAND_ALPHA.portalPerson.name)} · `)).first(), 60_000)
      return { id }
    })

    await flow.step('the office takes the yes back with one reason, and Undo: the yes counts again, as it was', async () => {
      const { page } = owner
      const wrong = BACK('takeBack.reasons.wrong')
      await takeBack(wrong)
      const back = await askOf(first.id)
      expect([back.status, back.reversed?.reason], 'the question keeps its answer; it says that it was taken back').toEqual(['APPROVED', wrong])
      await seen(card(owner).getByText(wrong).first(), 30_000)
      await flow.shot(page, 'design-yes-back-taken')
      await press(card(owner).getByRole('button', { name: BACK('takeBack.undo'), exact: true }))
      await flow.stepUp(page, owner.person, 3_000)
      await seen(page.getByText(BACK('takeBack.undone'), { exact: true }).first(), 30_000)
      const now = await askOf(first.id)
      expect([now.status, now.reversed ?? null]).toEqual(['APPROVED', null])
      await seen(card(owner).getByText(new RegExp(`^${escape(BRAND_ALPHA.portalPerson.name)} · `)).first(), 30_000)
      await expect(card(owner).getByText(wrong)).toHaveCount(0)
      await page.waitForTimeout(TOLD_AFTER_MS + 2_000)
      const said = await chat()
      expect(said.filter((message) => message.deleted || /Put back|counts again/.test(String(message.body))), 'undone in time: the customer never hears of it').toEqual([])
    })

    await flow.step('taken back again: the customer reads why in the order’s chat', async () => {
      const reason = BACK('takeBack.reasons.change')
      await takeBack(reason)
      // The customer reads it in the order's chat: one language, their own number of the order, never ours.
      const { page } = buyer
      const told = async () => (await chat()).filter((message) => String(message.body).includes(PUT_BACK))
      await expect.poll(async () => (await told()).length, { timeout: 60_000, message: 'one message says it' }).toBe(1)
      const theirs = ((await flow.read(page, `/portal/sales-orders/${set.id}`)).order as Json).yourNumber.seq as number
      const text = String((await told())[0]!.body)
      expect(text, 'their own number of the order').toContain(`#${theirs}\n`)
      expect(text, 'never ours').not.toContain(set.number)
      expect(text, 'the reason, in their language').toContain(`“${reason}”`)
      await buyer.go(`/orders/${set.id}`)
      await press(page.getByRole('button', { name: PO('look.help.chat'), exact: true }).last(), 60_000)
      await seen(page.getByText(PUT_BACK).last(), 60_000)
      expect(JSON.stringify(await flow.read(page, `/portal/approvals/${first.id}`)), 'the question itself says it too').toContain('Put back by us.')
      await flow.shot(buyer.page, 'design-yes-back-customer')
    })

    await flow.step('"Ask again…" with one press; the buyer says yes again; the first question keeps its history and has no Undo any more', async () => {
      const second = await send(F('design.again'))
      expect(second).not.toBe(first.id)
      await owner.go(`/sales/orders/${set.id}?tab=changes`)
      await expect(card(owner).getByRole('button', { name: BACK('takeBack.undo'), exact: true }), 'their new answer counts').toHaveCount(0)
      expect((await askOf(first.id)).may.undoReverse, 'the server says the same').toBe(false)
      await sayYes(buyer, second)
      await owner.go(`/sales/orders/${set.id}?tab=changes`)
      await seen(card(owner).getByText(new RegExp(`^${escape(BRAND_ALPHA.portalPerson.name)} · `)).first(), 60_000)
      await seen(card(owner).getByRole('button', { name: BACK('takeBack.act'), exact: true }), 30_000)
      expect((await askOf(first.id)).reversed?.reason, 'the first one keeps its history').toBe(BACK('takeBack.reasons.change'))
      await flow.shot(owner.page, 'design-yes-back-again-yes')
    })
  },
})
