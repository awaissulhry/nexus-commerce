import { expect } from '@playwright/test'
import { defineStage } from './_harness/stages'
import { answerOf, chooseFromMenu, day, dialog, pickDate, press } from './_harness/ui'
import { startsWith, words } from './_harness/words'

const B = words('buying')
const M = words('planning-mrp')

export default defineStage({
  proves: 'what to buy → PO → email → supplier confirms by link (no prices on the link)',
  async run(flow) {
    const order = flow.state.order as { id: string; number: string }

    await flow.step('the planner runs the plan for A1: the order’s red leather is a Buy line', async () => {
      const planner = await flow.desk('planner')
      await planner.go('/planning/mrp')
      await answerOf(planner.page, 'POST', /^\/planning\/runs$/, () => press(planner.page.getByRole('button', { name: 'Run plan now' })))
      await expect(planner.page.getByText('The plan was run again: the lines below are the new plan.').first()).toBeVisible()
      const red = planner.page.getByRole('row').filter({ hasText: 'RED Red' }).first()
      await expect(red).toContainText(order.number)
      await expect(red).toContainText(/Buy/)
      // The run carries the seeded plan's firm planned order of red leather (B-W2a-22: 4 hides for the seeded order); the
      // planner plans the line again, so the buyer buys what the plan suggests for every order (as the API golden flow).
      const rowIndex = await red.getAttribute('aria-rowindex')
      const menu = planner.page.locator(`[role="row"][aria-rowindex="${rowIndex}"]`).getByRole('button', { name: B('plan.rowMenu', { material: 'SEED-LEA-100' }) })
      const unfirm = planner.page.getByRole('menuitem', { name: startsWith(M('unfirm.menu')) })
      await answerOf(planner.page, 'POST', /^\/planning\/requirements\/[0-9a-f-]+\/unfirm$/, () => chooseFromMenu(menu, unfirm))
      await expect(planner.page.getByText(M('notice.unfirmed', { material: 'SEED-LEA-100' })).first()).toBeVisible()
      await flow.shot(planner.page, 'plan')
    })

    const po = await flow.step('the buyer drafts the PO from the plan line in one click', async () => {
      const buyer = await flow.desk('buyer')
      await buyer.go('/planning/mrp')
      // Slow on purpose: while the order is being made its button says that it is busy, and the page draws itself again. The row's other button stays the same
      // one: a press on its way, or the focus of the keys, is never lost. (A held button has another form of its own: its reason stands around it.)
      const draft = buyer.page.getByRole('button', { name: 'Draft a PO for SEED-LEA-100' }).first()
      await buyer.page.route('**/api/purchasing/from-plan', async (route) => {
        await new Promise((after) => setTimeout(after, 1_500))
        await route.continue()
      })
      const why = await draft.locator('xpath=ancestor::*[@role="row"][1]').locator('[col-id="why"] button').first().elementHandle()
      const [answer] = await Promise.all([
        answerOf(buyer.page, 'POST', /^\/purchasing\/from-plan$/, () => press(draft)),
        expect(draft, 'busy while the order is being made').toBeDisabled({ timeout: 20_000 }).then(async () => expect(await why!.evaluate((button) => button.isConnected), 'the other button of the row is still the same one').toBe(true)),
      ])
      await buyer.page.unroute('**/api/purchasing/from-plan')
      const made = answer.orders[0] as Record<string, any>
      await expect(buyer.page.getByText(/^New draft PO-\d{4}-\d{4} made \(1 line\)\.$/).first()).toBeVisible()
      return { id: made.id as string, number: made.number as string }
    })
    flow.state.po = po

    await flow.step('the buyer adds 36 shoulder protectors, sets the need dates (+40 days) and the leather’s area tolerance', async () => {
      const buyer = await flow.desk('buyer')
      const { page } = buyer
      await buyer.go(`/purchasing/orders/${po.id}`)
      await press(page.getByRole('button', { name: 'Add line' }).first())
      let form = dialog(page)
      await form.getByRole('searchbox', { name: 'Material' }).fill('SEED-PRO-300')
      await form.getByRole('combobox', { name: 'Material' }).selectOption({ label: 'SEED-PRO-300 · Seed shoulder protector level 2' })
      await form.getByRole('textbox', { name: 'Quantity', exact: true }).fill('36')
      await pickDate(form, 'Need date', day(40))
      await answerOf(page, 'POST', /\/lines$/, () => press(form.getByRole('button', { name: 'Add line' })))
      await expect(page.getByText('Line added.').first()).toBeVisible()
      for (const seq of ['10', '20']) {
        await chooseFromMenu(page.getByRole('button', { name: `Actions for line ${seq}` }), page.getByRole('menuitem', { name: 'Change the line…' }))
        form = dialog(page)
        await pickDate(form, 'Need date', day(40))
        const tolerance = form.getByRole('textbox', { name: 'Area tolerance (%)' })
        if ((await tolerance.count()) > 0) await tolerance.fill('5')
        await answerOf(page, 'PATCH', /\/lines\/[0-9a-f-]+$/, () => press(form.getByRole('button', { name: 'Save', exact: true })))
        await expect(page.getByText('Line saved.').first()).toBeVisible()
      }
      // Nothing stops the send: no check BLOCKS (as the API golden flow asks). A warning may stand and still sends — the
      // plan buys the order's 4 hides, under the supplier's 5-hide minimum — and the card names each check it has.
      const { checks } = (await flow.read(page, `/purchasing/orders/${po.id}/send-check`)) as { checks: { code: string; severity: string }[] }
      expect(checks.filter((check) => check.severity === 'BLOCKS').map((check) => check.code)).toEqual([])
      if (checks.length === 0) await expect(page.getByText(B('po.lines.ready')).first()).toBeVisible()
      for (const check of checks) await expect(page.getByText(B(`po.check.${check.code}`)).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Send to supplier' }).first()).toBeEnabled()
      await flow.shot(page, 'po-lines')
    })

    const recipient = await flow.step('the buyer sends it: the PDF as it leaves, mailed with the confirm link', async () => {
      const buyer = await flow.desk('buyer')
      const { page } = buyer
      await buyer.go(`/purchasing/orders/${po.id}`)
      await press(page.getByRole('button', { name: 'Send to supplier' }).first())
      const form = dialog(page)
      await expect(form.getByRole('img', { name: /^Purchase order PO-.*, page 1 of/ })).toBeVisible({ timeout: 60_000 })
      const to = /[\w.+-]+@[\w.-]+\.\w+/.exec(await form.innerText())?.[0] ?? ''
      const before = to ? await flow.mailsTo(to) : 0
      const answer = await answerOf(page, 'POST', /\/send$/, () => press(form.getByRole('button', { name: 'Send', exact: true }), 60_000))
      await expect(form.getByText(/^Sent to /).first()).toBeVisible()
      await flow.shot(page, 'po-sent')
      await press(form.getByRole('button', { name: 'Done' }))
      expect(answer).toMatchObject({ order: { status: 'SENT' } })
      return { to: answer.sent.to as string, before: answer.sent.to === to ? before : 0 }
    })

    await flow.step('the supplier opens the link on a phone: what and when, never a price; confirms every line as asked', async () => {
      const link = await flow.linkSentTo(recipient.to, recipient.before)
      const supplier = await flow.visitor('supplier', link.url)
      const { page } = supplier
      await expect(page.getByRole('heading', { name: new RegExp(`Purchase order ${po.number}`) }).first()).toBeVisible({ timeout: 60_000 })
      await expect(page.getByText('This page shows what and when, never prices.').first()).toBeVisible()
      await expect(page.getByText(/€/)).toHaveCount(0)
      await page.getByRole('textbox', { name: 'Your order or confirmation number' }).fill('OC-GOLDEN-1')
      await page.getByRole('textbox', { name: 'Your name (optional)' }).fill('Mario Fornitore')
      await answerOf(page, 'POST', /^\/link\/purchase-order\/confirm$/, () => press(page.getByRole('button', { name: 'Confirm all as asked' })))
      await expect(page.getByText('Confirmed — thank you').first()).toBeVisible()
      await flow.shot(page, 'supplier-confirmed')
    })

    await flow.step('the buyer sees the answer: confirmed as asked by Mario Fornitore on the link', async () => {
      const buyer = await flow.desk('buyer')
      await flow.settle()
      await buyer.go(`/purchasing/orders/${po.id}?tab=answer`)
      await expect(buyer.page.getByRole('heading', { name: /^Confirmed as asked by Mario Fornitore on the link/ })).toBeVisible()
      expect((await flow.read(buyer.page, `/purchasing/orders/${po.id}`)).order.status).toBe('CONFIRMED')
    })

    await flow.step('the bell says who answered, and what; it opens at the answer; Today asks nothing of the buyer', async () => {
      const buyer = await flow.desk('buyer')
      const { page } = buyer
      await buyer.go('/home/notifications')
      const told = page.getByRole('link').filter({ hasText: new RegExp(`^.+ confirmed ${po.number}: everything as asked`) }).first()
      await expect(told).toBeVisible({ timeout: 60_000 })
      await flow.shot(page, 'buyer-bell')
      await press(told)
      await expect(page.getByRole('heading', { name: /^Confirmed as asked by Mario Fornitore on the link/ })).toBeVisible({ timeout: 60_000 })
      await buyer.go('/home/today')
      const needs = page.getByRole('region', { name: 'Needs you' })
      await expect(needs).toBeVisible()
      await expect(needs.getByText('Reading…')).toHaveCount(0, { timeout: 30_000 })
      await expect(needs.locator(`a[href*="${po.id}"]`)).toHaveCount(0)
    })

    await flow.step('a colleague names the buyer in a note on the order: Today leads to that very message, and read there it is gone from Today and the bell', async () => {
      const buyer = await flow.desk('buyer')
      const manager = await flow.desk('manager')
      const { page } = buyer
      const words = 'Made-up note: please ask them for the thickness of every hide.'
      await flow.write(manager.page, 'POST', `/threads/PurchaseOrder/${po.id}/notes`, { body: words, mentions: [buyer.person.id], attachments: [] }, 201)
      await flow.settle()
      const needs = page.getByRole('region', { name: 'Needs you' })
      const ofIt = needs.locator(`a[href*="${po.id}"]`)
      await buyer.go('/home/today')
      await expect(needs.getByText(new RegExp(`^Marta Manager mentioned you in a note on ${po.number}`)).first()).toBeVisible({ timeout: 60_000 })
      await flow.shot(page, 'buyer-named')
      await press(ofIt.last())
      await expect(page).toHaveURL(new RegExp(`/purchasing/orders/${po.id}\\?message=`))
      await expect(page.locator('[data-message-id]').getByText(words).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
      await flow.shot(page, 'buyer-reads-note')
      // It is read when it stood there for a second, not when the page opened.
      await expect.poll(async () => ((await flow.read(page, '/notifications?limit=50')).items as { record: { id: string } }[]).filter((item) => item.record.id === po.id && JSON.stringify(item).includes('mentioned')).length, { timeout: 30_000 }).toBe(0)
      await buyer.go('/home/today')
      await expect(needs).toBeVisible()
      await expect(needs.getByText('Reading…')).toHaveCount(0, { timeout: 30_000 })
      await expect(ofIt).toHaveCount(0)
    })
    await flow.settle()
  },
})
