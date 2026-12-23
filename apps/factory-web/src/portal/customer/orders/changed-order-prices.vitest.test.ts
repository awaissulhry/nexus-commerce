import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { approvalPageSchema } from './api'
import { approvalPage, orderWords } from './design-data'
import { RevisionReview } from './view/Dialogs'

/** A yes to a changed order is a yes to every price of it: the window says every price, also of a line that did not change. Made-up data only. */
describe('the window of a changed order', () => {
  const page = approvalPage()
  const priced = { ...page, content: { ...page.content, priceFacts: [{ label: 'Made-up jacket · Black', value: '30 × €185.00' }, { label: 'Made-up trousers · Black', value: '20 × €150.00' }, { label: 'Made-up vest · Black', value: '2 × price to come' }, { label: 'Change fee', value: '€25.00' }] } }

  it('shows the price of every line and the fee', () => {
    const text = textOf(render(createElement(RevisionReview, { page: priced, words: orderWords('en') })))
    for (const said of ['Made-up trousers · Black', '20 × €150.00', '2 × price to come', 'Change fee', '€25.00']) expect(text).toContain(said)
  })

  it('the read keeps them; without the price right there are none and nothing is drawn for them', () => {
    expect(approvalPageSchema.parse(JSON.parse(JSON.stringify(priced))).content.priceFacts).toEqual(priced.content.priceFacts)
    expect(approvalPageSchema.parse(JSON.parse(JSON.stringify(page))).content.priceFacts).toBeUndefined()
    expect(textOf(render(createElement(RevisionReview, { page, words: orderWords('en') })))).not.toContain('Made-up trousers')
  })
})
