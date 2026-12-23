import { expect } from '@playwright/test'
import { CUSTOMER } from './01-customer'
import { defineStage } from './_harness/stages'
import { answerOf, dialog, press } from './_harness/ui'
import { words } from './_harness/words'

export default defineStage({
  proves: 'bank transfer booked on the deposit request → ten minutes later its TD02 by itself (the rule for an Italian business customer) → SDI (fake) delivered',
  async run(flow) {
    const finance = await flow.desk('finance')
    const { page } = finance
    const order = flow.state.order as { id: string; number: string }

    const invoicesOfCustomer = async () => ((await flow.read(page, `/invoicing/invoices?partyId=${flow.state.party.id}`)).invoices ?? []) as { id: string; docType: string; status: string }[]
    await flow.step('money came in for the deposit: finance books it from the order, in the one window, by bank transfer', async () => {
      const M = words('finance-money')
      await finance.go(`/sales/orders/${order.id}?tab=money`)
      // The deposit's row on Money › Payments: its one act opens Finance's window "Money came in", on this customer and this deposit.
      await press(page.getByRole('button', { name: words('order-record-flow')('owr.money.recordPay'), exact: true }).first())
      const form = dialog(page)
      await expect(form.getByText(CUSTOMER.legalName).first()).toBeVisible()
      // What the deposit still asks is the amount, and it is said before the press where the money goes and what comes of it.
      await expect(form.getByRole('textbox', { name: M('in.amount'), exact: true })).toHaveValue((flow.state.deposit.amount / 100).toFixed(2))
      await form.getByRole('textbox', { name: M('in.words'), exact: true }).fill('CRO-GOLDEN-0001')
      await expect(form.getByText(M('in.paidAfter')).first()).toBeVisible()
      await expect(form.getByText(M('in.deposit')).first()).toBeVisible()
      await flow.shot(page, 'deposit-came-in')
      const { payment } = await answerOf(page, 'POST', /^\/payments$/, () => press(form.getByRole('button', { name: M('in.go'), exact: true })))
      expect(payment).toMatchObject({ amount: flow.state.deposit.amount, placedOn: [{}] })
      await expect(page.getByText(M('in.done.deposit')).first()).toBeVisible()
      // The page behind the window reads itself again: the deposit is paid there, and nothing asks for the same money once more.
      const row = page.locator(`[id="about-DepositRequest-${flow.state.deposit.depositId}"]`)
      await expect(row.getByText(words('orders')('moneyTab.plan.pill.PAID'), { exact: true }).first()).toBeVisible()
      await expect(row.getByRole('button', { name: words('order-record-flow')('owr.money.recordPay'), exact: true })).toHaveCount(0)
      await flow.shot(page, 'deposit-recorded')
      // Ten minutes to take a mistake back: until then no invoice has a number.
      expect((await invoicesOfCustomer()).filter((invoice) => invoice.docType === 'TD02'), 'no invoice of the deposit yet').toEqual([])
      const { chain } = (await flow.read(page, `/sales/orders/${order.id}`)).order
      expect((chain.depositRequests as { status: string }[]).map((request) => request.status)).toEqual(['PAID'])
    })

    const td02 = await flow.step('ten minutes later the deposit has its invoice (TD02), one, with its number, and nobody pressed for it', async () => {
      await flow.control('POST', '/tick/money')
      const made = (await invoicesOfCustomer()).filter((invoice) => invoice.docType === 'TD02')
      expect(made).toHaveLength(1)
      const invoice = (await flow.read(page, `/invoicing/invoices/${made[0]!.id}`)).invoice as { id: string; number: string; status: string; grossTotal: number }
      expect(invoice).toMatchObject({ status: 'ISSUED', grossTotal: flow.state.deposit.amount, number: expect.stringMatching(/^FT-\d{4}-\d{5}$/) })
      return { id: invoice.id, number: invoice.number }
    })
    flow.state.td02 = td02

    await flow.step('the TD02 goes to SDI from its record (FAKE SDI)', async () => {
      await finance.go(`/finance/invoices/${td02.id}`)
      await press(page.getByRole('button', { name: 'Send to SDI' }).first())
      const form = dialog(page)
      await answerOf(page, 'POST', /\/sdi\/send$/, async () => {
        await press(form.getByRole('button', { name: 'Send to SDI' }))
        await flow.stepUp(page, finance.person, 4_000)
      })
      await expect(page.getByText('Sent to SDI: its answer comes by itself.').first()).toBeVisible()
    })

    await flow.step('the scheduler’s SDI poll: SDI delivered it; the record says so', async () => {
      await flow.control('POST', '/tick/sdi')
      await expect(async () => {
        await finance.go(`/finance/invoices/${td02.id}?tab=sdi`)
        await expect(page.getByText('Delivered to the customer').first()).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      await flow.shot(page, 'td02-delivered')
      expect((await flow.read(page, `/invoicing/invoices/${td02.id}`)).invoice.status).toBe('DELIVERED')
    })
    await flow.settle()
  },
})
