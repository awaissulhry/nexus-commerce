import { expect } from '@playwright/test'
import { defineStage } from './_harness/stages'
import { answerOf, press } from './_harness/ui'
import { words } from './_harness/words'

export default defineStage({
  proves: 'one press makes the TD24 of the DDT with the deposit deducted → SDI (fake) delivered → balance payment allocated to the invoice → order CLOSED',
  async run(flow) {
    const finance = await flow.desk('finance')
    const { page } = finance
    const ddt = flow.state.ddt as { id: string; number: string }
    const td02 = flow.state.td02 as { id: string; number: string }
    const order = flow.state.order as { id: string; number: string }

    const invoice = await flow.step('finance invoices the shipped goods with one press (step-up); it waits on the server, then has its number: a TD24, the deposit deducted', async () => {
      const t = words('finance-desk')
      await finance.go('/finance/invoices')
      const goods = page.getByRole('region', { name: /Goods left, no invoice yet/ }).or(page.locator('section', { hasText: /Goods left, no invoice yet/ })).first()
      await goods.getByText(new RegExp(order.number)).first().click()
      await expect(page.getByText(/^It will get FT-/).first()).toBeVisible()
      await flow.shot(page, 'td24-before')
      const asked = await answerOf(page, 'POST', /^\/invoicing\/presses\/invoices$/, async () => {
        await press(page.getByRole('button', { name: t('go.send'), exact: true }).first())
        await flow.stepUp(page, finance.person)
      })
      expect(asked.refused ?? []).toEqual([])
      await expect(page.getByRole('button', { name: t('undo.go'), exact: true }).first()).toBeVisible()
      await flow.settle()
      const { rows } = (await flow.read(page, `/invoicing/invoices?q=${encodeURIComponent(ddt.number)}`)) as { rows: { id: string; number: string | null; docType: string; status: string }[] }
      const made = rows.filter((row) => row.docType !== 'TD02')
      expect(made).toHaveLength(1)
      expect(made[0]).toMatchObject({ docType: 'TD24' })
      const id = made[0]!.id
      await finance.go(`/finance/invoices/${id}?tab=lines`)
      await expect(page.getByText(new RegExp(`Deposit deducted: deposit invoice ${td02.number}`)).first()).toBeVisible()
      await flow.shot(page, 'td24-issued')
      const { number } = (await flow.read(page, `/invoicing/invoices/${id}`)).invoice as { number: string }
      expect(number).toMatch(/^FT-/)
      return { id, number }
    })
    flow.state.invoice = invoice

    await flow.step('the scheduler’s SDI poll: delivered to the customer', async () => {
      await flow.control('POST', '/tick/sdi')
      await expect(async () => {
        await finance.go(`/finance/invoices/${invoice.id}?tab=sdi`)
        await expect(page.getByText('Delivered to the customer').first()).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      await flow.shot(page, 'td24-delivered')
    })

    await flow.step('the customer pays the balance: booked from the invoice in one window', async () => {
      const t = words('finance-money')
      await finance.go(`/finance/invoices/${invoice.id}`)
      await press(page.getByRole('button', { name: t('in.open'), exact: true }).first())
      const form = page.getByRole('dialog', { name: t('in.title') })
      await expect(form.getByRole('textbox', { name: t('in.amount'), exact: true })).not.toHaveValue('', { timeout: 30_000 })
      await expect(form.getByText(new RegExp(`Invoice ${invoice.number}`)).first()).toBeVisible()
      await form.getByRole('textbox', { name: t('in.words') }).fill('CRO-GOLDEN-0002')
      await answerOf(page, 'POST', /^\/payments$/, () => press(form.getByRole('button', { name: t('in.go'), exact: true })))
      await expect(page.getByText(/is booked on/).first()).toBeVisible()
      await flow.shot(page, 'payment-booked')
    })

    await flow.step('settled: the worker closes the order; the order studio says Closed', async () => {
      await flow.settle()
      const settlement = (await flow.read(page, `/invoicing/orders/${order.id}/settlement`)).settlement
      expect(settlement).toMatchObject({ settled: true, gaps: [], balanceDueAmount: 0 })
      await expect(async () => {
        await finance.go(`/sales/orders/${order.id}`)
        await expect(page.getByText(/^Closed on .*: nothing on it changes any more\.$/).first()).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      expect((await flow.read(page, `/sales/orders/${order.id}`)).order.status).toBe('CLOSED')
      await flow.shot(page, 'order-closed')
    })
  },
})
