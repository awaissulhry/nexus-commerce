import { expect } from '@playwright/test'
import { seen, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { answerOf, byApi, day, dialog, press } from './_harness/ui'
import { startsWith, words } from './_harness/words'

/**
 * THE CUSTOMER SAYS YES ON THE PHONE. The offer went out by mail, the customer calls and says yes. The office writes it down in one window on the
 * offer: what they said, how, who, on which day. What follows is what follows a press on their own link: the order is made from the offer, and one
 * mail tells the customer that their yes is written down, so a yes that nobody gave does not stay unseen. A no closes an offer with its reason and
 * makes nothing. Neither is written twice, and who reads no prices writes none.
 */
type Json = Record<string, any>

const S = words('sales')
const PRODUCT = 'SEED-JKT-02'
const BUYER = 'buyer.p1@example.com'
const SAID = 'Bianca Buyer (made up)'
const WHY = 'Made-up: they buy next season.'

export default defineStage({
  proves:
    'a yes said on the phone is written down on the sent offer in one window (what, how, who, which day): the order is made from it, one mail tells the customer, their link says accepted and the proof names who said it and who wrote it; a no closes another offer with its reason and makes no order; never twice, never by who reads no prices',
  async run(flow: Flow) {
    const owner = await flow.desk('owner')
    const sales = await flow.desk('sales')
    const { page } = owner
    const partyId = await flow.seedId('party:P1')
    const ordersOf = async (): Promise<Json[]> => (await flow.read(page, `/sales/orders?partyId=${partyId}&limit=100`)).orders as Json[]

    /** An offer with one product and a price, sent to the customer's buyer from its own window. */
    const sentOffer = async (customerRef: string): Promise<{ id: string; number: string; versionId: string; mails: number }> => {
      byApi('the offer’s lines and its price (05-quote types them on its page)')
      const list = (await flow.read(page, `/product/styles?q=${PRODUCT}&status=ACTIVE`)).styles as Json[]
      const style = (await flow.read(page, `/product/styles/${list.find((entry) => entry.code === PRODUCT)!.id}`)).style as Json
      let quote = (await flow.write(page, 'POST', '/sales/quotes', { companyId: flow.companyId, partyId, customerRef }, 201)).quote as Json
      quote = (await flow.write(page, 'PATCH', `/sales/quotes/${quote.id}`, { version: quote.version, promiseDate: day(60) })).quote as Json
      quote = (await flow.write(page, 'POST', `/sales/quotes/${quote.id}/lines`, { version: quote.version, styleId: style.id, colourwayId: (style.colourways as Json[])[0]!.id, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }], unitPrice: '900' }, 201)).quote as Json
      const mails = await flow.mailsTo(BUYER)
      await owner.go(`/sales/quotes/${quote.id}`)
      await press(page.getByRole('button', { name: /^Send to customer/ }).first(), 60_000)
      const form = dialog(page)
      await seen(form.getByText(BUYER).first(), 60_000)
      const answer = await answerOf(page, 'POST', /\/send$/, () => press(form.getByRole('button', { name: 'Send', exact: true }), 60_000))
      await press(form.getByRole('button', { name: 'Done' }))
      expect(answer).toMatchObject({ quote: { status: 'SENT' }, sent: { to: BUYER } })
      await flow.settle()
      return { id: quote.id as string, number: quote.number as string, versionId: answer.sent.versionId as string, mails }
    }
    const act = (key: 'go' | 'goYes' | 'goNo') => dialog(page).getByRole('button', { name: S(`theirAnswer.${key}`), exact: true })
    const pick = (name: string) => dialog(page).getByRole('radio', { name, exact: true }).click()

    const { before, ...offer } = await flow.step('an offer is sent to the customer', async () => {
      const orders = (await ordersOf()).map((order) => order.id as string)
      return { ...(await sentOffer('PHONE-1')), before: orders }
    })

    await flow.step('they call and say yes: what, how, who and the day in one window, which says before the press what follows', async () => {
      await owner.go(`/sales/quotes/${offer.id}`)
      await press(page.getByRole('button', { name: S('action.theirAnswer'), exact: true }).first(), 60_000)
      const win = page.getByRole('dialog', { name: startsWith(S('theirAnswer.title', { customer: '' }).trim()) })
      await seen(win.getByRole('radio', { name: S('theirAnswer.answer.ACCEPTED'), exact: true }), 30_000)
      await expect(act('go'), 'nothing said yet').toHaveAttribute('aria-disabled', 'true')
      await pick(S('theirAnswer.answer.ACCEPTED'))
      await expect(act('goYes'), 'how did they say it').toHaveAttribute('aria-disabled', 'true')
      await pick(S('theirAnswer.way.PHONE'))
      await win.getByRole('textbox', { name: startsWith(S('theirAnswer.who')) }).fill(SAID)
      await seen(win.getByText(S('theirAnswer.afterYes')).first())
      await seen(win.getByText(S('theirAnswer.stays')).first())
      await flow.shot(page, 'yes-by-phone-window')
      const answer = await answerOf(page, 'POST', /\/their-answer$/, () => press(act('goYes')))
      expect(answer.quote).toMatchObject({ status: 'ACCEPTED' })
      await expect(page.getByRole('dialog').filter({ visible: true })).toHaveCount(0)
      await seen(page.getByText(S('status.ACCEPTED'), { exact: true }).first())
      await flow.settle()
      await flow.shot(page, 'yes-by-phone-written')
    })

    await flow.step('the order is made from the offer, once; the customer gets one mail about it and their link says accepted', async () => {
      const made = (await ordersOf()).filter((order) => !before.includes(order.id as string))
      expect(made.map((order) => order.customerRef)).toEqual(['PHONE-1'])
      const { mails } = await flow.control<{ mails: { templateKey: string }[] }>('GET', `/mails?to=${encodeURIComponent(BUYER)}`)
      expect(mails.slice(offer.mails).map((mail) => mail.templateKey), 'the offer, then one mail that confirms their yes').toHaveLength(2)
      const link = await flow.linkSentTo(BUYER, offer.mails)
      const customer = await flow.visitor('phone-yes', link.url)
      await seen(customer.page.getByText(`Accepted — thank you, ${SAID}`).first(), 60_000)
      await expect(customer.page.getByRole('button', { name: /^Accept quote/ })).toHaveCount(0)
      await flow.shot(customer.page, 'yes-by-phone-link')
    })

    await flow.step('the proof names who said it, how, and who wrote it down; it is not written twice, nor by who reads no prices', async () => {
      await owner.go(`/sales/quotes/${offer.id}?tab=approval`)
      await seen(page.getByText(new RegExp(`^${SAID.replace(/[()]/g, '\\$&')} · ${S('theirAnswer.said.PHONE')} · `)).first(), 60_000)
      await seen(page.getByText(S('docs.evidence.writtenBy'), { exact: true }).first())
      await flow.shot(page, 'yes-by-phone-proof')
      const { version } = (await flow.read(page, `/sales/quotes/${offer.id}`)).quote as Json
      const again = { version, versionId: offer.versionId, answer: 'ACCEPTED', way: 'PHONE', name: SAID, on: day() }
      await flow.write(page, 'POST', `/sales/quotes/${offer.id}/their-answer`, again, 409)
      await flow.write(sales.page, 'POST', `/sales/quotes/${offer.id}/their-answer`, again, 403)
      expect((await ordersOf()).length, 'still one order of it').toBe(before.length + 1)
    })

    await flow.step('another offer gets a no, with its reason: it is closed, and no order comes of it', async () => {
      const other = await sentOffer('PHONE-2')
      const orders = (await ordersOf()).length
      await press(page.getByRole('button', { name: S('action.theirAnswer'), exact: true }).first(), 60_000)
      const win = dialog(page)
      await pick(S('theirAnswer.answer.DECLINED'))
      await pick(S('theirAnswer.way.IN_PERSON'))
      await win.getByRole('textbox', { name: startsWith(S('theirAnswer.who')) }).fill(SAID)
      await win.getByRole('textbox', { name: startsWith(S('theirAnswer.why')) }).fill(WHY)
      await seen(win.getByText(S('theirAnswer.afterNo')).first())
      const answer = await answerOf(page, 'POST', /\/their-answer$/, () => press(act('goNo')))
      expect(answer.quote).toMatchObject({ status: 'DECLINED' })
      await flow.settle()
      await seen(page.getByText(S('status.DECLINED'), { exact: true }).first())
      expect((await ordersOf()).length).toBe(orders)
      expect(await flow.mailsTo(BUYER), 'the offer alone went to them').toBe(other.mails + 1)
      await flow.shot(page, 'no-in-person')
    })
  },
})
