import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { requestLifeOf } from '../../../../lib/order-draft/life'
import { readWhileShown } from './page-read'

/** One page shows every draft and sent order in turn: it takes a read of an order only while its address names that order. Made-up ids. */
describe('the page of a sent order keeps to its own address', () => {
  it('an Undo pressed after another order was opened never lays the refused one on the new page', async () => {
    let shown: string | null = 'order-7'
    const read: string[] = []
    const port = (id: string) => (read.push(id), Promise.resolve({ id }))
    expect(await readWhileShown('order-7', () => shown, port)).toEqual({ id: 'order-7' })
    shown = 'order-8'
    // The message at the foot still holds the read of the order it was about: nothing is asked, nothing is given to the page.
    expect(await readWhileShown('order-7', () => shown, port)).toBeNull()
    expect(read).toEqual(['order-7'])
  })

  it('an answer that is still on its way when another order is opened is thrown away', async () => {
    let shown: string | null = 'order-7'
    let answer: (value: { id: string }) => void = () => undefined
    const asked = readWhileShown('order-7', () => shown, () => new Promise<{ id: string }>((resolve) => (answer = resolve)))
    shown = 'order-8'
    answer({ id: 'order-7' })
    expect(await asked).toBeNull()
  })

  it('the page reads through it, names the customer only from this order\'s own read, and follows a colleague\'s answer', () => {
    const page = readFileSync(new URL('./OfficeDraftPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('readWhileShown(draftId, () => shownId.current, (id) => port.read(id))')
    expect(page).toContain("record?.request.status === 'SENT' && office?.request.id === record.request.id && office.may.refuse ? (")
    expect(page).toContain("if (current.request.status !== 'DRAFT' && DECISIONS.has(change.type) && !confirm?.busy) return void read()")
  })

  it('a no that came too late says why, for its window goes with the state it was for', () => {
    const refuse = readFileSync(new URL('./RefuseOrder.tsx', import.meta.url), 'utf8')
    expect(refuse).toContain("if (now !== null && now !== 'SENT') toast(t('catalogue.notRefused', { number, why: t(`catalogue.held.${now}`) }), 'danger')")
  })
})

describe('the state of a sent order says whose word it was', () => {
  const life = (over: Partial<Parameters<typeof requestLifeOf>[0]>) => requestLifeOf({ status: 'SENT', salesOrder: null, quote: null, offer: null, ...over })
  const quote = { id: 'q', number: 'QT-DEMO-0012' }
  const offer = (state: 'SENT' | 'DECLINED') => ({ id: 'q', state, number: null, validUntil: null, sentTo: null }) as unknown as NonNullable<Parameters<typeof requestLifeOf>[0]['offer']>
  it('our no is not "Withdrawn"; an offer is not "Confirmed"', () => {
    expect(life({ status: 'REFUSED' })).toEqual({ life: 'WITHDRAWN', note: { kind: 'REFUSED' } })
    expect(life({ status: 'WITHDRAWN' })).toEqual({ life: 'WITHDRAWN', note: null })
    expect(life({ status: 'ACCEPTED', quote })).toEqual({ life: 'SENT', note: { kind: 'QUOTE' } })
    expect(life({ status: 'ACCEPTED', quote, offer: offer('DECLINED') })).toEqual({ life: 'WITHDRAWN', note: { kind: 'QUOTE_OVER' } })
    expect(life({ status: 'ACCEPTED', quote, salesOrder: { id: 'o', number: 'SO-DEMO-0001' } }).life).toBe('CONFIRMED')
  })
})
