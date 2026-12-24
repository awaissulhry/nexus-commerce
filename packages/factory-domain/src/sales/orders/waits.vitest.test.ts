import { describe, expect, it } from 'vitest'
import { CUSTOMER_TURN_KINDS, FACTORY_TURN_KINDS, isMoneyWait, noticeWaits, OFFICE_ONLY_WAIT_KINDS, ORDER_WAIT_KINDS, paymentAskedNow, taskWaitOf, turnOf, WAIT_WORDS, waitsForAny, waitCountsOf, waitRowsOf, type WaitFact } from './waits'

const now = new Date('2026-12-17T10:00:00Z')
const day = (text: string): Date => new Date(`${text}T00:00:00Z`)
const every: WaitFact[] = ORDER_WAIT_KINDS.map((kind, index) => ({ kind, since: day('2026-12-01'), door: { to: 'APPROVAL', id: `id-${index}` } }))

describe('N14: the ONE count', () => {
  it('the count is the number of rows the window shows, for both sides', () => {
    for (const side of ['OFFICE', 'PORTAL'] as const) {
      const waits = waitRowsOf(side, every, now)
      expect(waitCountsOf(waits)).toEqual({ forYou: waits.forYou.length, onOther: waits.onOther.length })
      expect(waits.forYou.length + waits.onOther.length).toBe(ORDER_WAIT_KINDS.length - (side === 'PORTAL' ? OFFICE_ONLY_WAIT_KINDS.length : 0))
    }
  })

  it('our offer names its number, and is the customer\'s to answer', () => {
    const offer: WaitFact = { kind: 'OFFER', since: now, door: { to: 'QUOTE', id: 'q' }, what: '#5' }
    expect(waitRowsOf('PORTAL', [offer], now).forYou[0]?.label).toEqual({ it: 'Dite sì o no all’offerta #5', en: 'Say yes or no to quote #5' })
    expect(waitRowsOf('OFFICE', [{ ...offer, what: null }], now).onOther[0]?.label).toEqual({ it: 'Il cliente risponde alla nostra offerta', en: 'The customer answers our quote' })
  })

  it('N33: the filter "waits for" keeps an order by the same rows: one side, the other, or both; an order that waits for nobody under none', () => {
    const office = waitRowsOf('OFFICE', [{ kind: 'CHANGE_REQUEST', since: now, door: { to: 'APPROVAL', id: 'a' } }], now)
    expect([waitsForAny(office, ['you']), waitsForAny(office, ['other']), waitsForAny(office, ['you', 'other'])]).toEqual([true, false, true])
    expect(waitsForAny(waitRowsOf('OFFICE', [], now), ['you', 'other'])).toBe(false)
  })

  it('what is "for you" on one side is "on the other side" on the other', () => {
    const office = waitRowsOf('OFFICE', every, now)
    const portal = waitRowsOf('PORTAL', every, now)
    expect(office.forYou.map((row) => row.kind)).toEqual([...FACTORY_TURN_KINDS])
    expect(portal.forYou.map((row) => row.kind)).toEqual([...CUSTOMER_TURN_KINDS])
    expect(portal.onOther.map((row) => row.door)).toEqual(office.forYou.filter((row) => !OFFICE_ONLY_WAIT_KINDS.includes(row.kind)).map((row) => row.door))
    expect(portal.forYou.map((row) => row.door)).toEqual(office.onOther.map((row) => row.door))
  })

  it('a worker’s question is the office’s: said with its basket there, and never told to the customer', () => {
    const ask: WaitFact = { kind: 'FLOOR_ASK', since: now, door: { to: 'FLOOR_ASK', id: 'call-1' }, what: 'B-0001J2 · Race suit' }
    expect(waitRowsOf('OFFICE', [ask], now).forYou).toMatchObject([{ kind: 'FLOOR_ASK', label: { en: 'Answer the question of the floor: B-0001J2 · Race suit' }, door: { id: 'call-1' } }])
    expect(waitRowsOf('PORTAL', [ask], now)).toEqual({ forYou: [], onOther: [] })
  })

  it('a counter-offer waits on the customer; a change asked and one agreed on the factory', () => {
    expect([turnOf('COUNTER'), turnOf('CHANGE_REQUEST'), turnOf('COUNTER_AGREED')]).toEqual(['CUSTOMER', 'FACTORY', 'FACTORY'])
  })

  it('new lines asked after Confirm wait on the factory: one row an order, with how many (session 2 PR 3)', () => {
    const [row] = waitRowsOf('OFFICE', [{ kind: 'NEW_LINES', since: now, door: { to: 'LINES', id: 'o-1' }, what: '3' }], now).forYou
    expect([row!.label.en, row!.door]).toEqual(['Answer the new lines the customer asked for: 3', { to: 'LINES', id: 'o-1' }])
    expect([turnOf('NEW_LINES'), isMoneyWait('NEW_LINES', 'OFFICE'), isMoneyWait('NEW_LINES', 'PORTAL')]).toEqual(['FACTORY', false, false])
  })

  it('one thing is counted once; late ones come first, then the window’s order, then the oldest', () => {
    const fact = (kind: WaitFact['kind'], id: string, since: string, due?: string): WaitFact => ({ kind, since: day(since), due: due ? day(due) : null, door: { to: 'TASK', id } })
    const rows = waitRowsOf('PORTAL', [fact('FILE', 'b', '2026-12-05'), fact('FILE', 'a', '2026-12-02'), fact('FILE', 'a', '2026-12-02'), fact('DESIGN', 'c', '2026-12-09'), fact('DEPOSIT', 'd', '2026-12-01', '2026-12-10')], now).forYou
    expect(rows.map((row) => [row.door.id, row.late])).toEqual([['d', true], ['c', false], ['a', false], ['b', false]])
  })

  it('the customer’s task list: a deposit or a rest is counted from its own request, never twice; a floor question opens its message', () => {
    expect(taskWaitOf({ id: 't', kind: 'PAY_INVOICE', sourceKey: 'DepositRequest:d-1' })).toBeNull()
    expect(taskWaitOf({ id: 't', kind: 'PAY_INVOICE', sourceKey: 'RestRequest:d-1' })).toBeNull()
    expect(taskWaitOf({ id: 't', kind: 'ANSWER_MESSAGE', sourceKey: 'FloorAsk:call-1:msg-1' })).toEqual({ kind: 'QUESTION', door: { to: 'MESSAGE', id: 'msg-1' } })
    expect(taskWaitOf({ id: 't', kind: 'ANSWER_MESSAGE', sourceKey: 'FloorAsk:call-1' })).toEqual({ kind: 'TASK', door: { to: 'TASK', id: 't' } })
    expect(taskWaitOf({ id: 't', kind: 'UPLOAD_DOCUMENT', sourceKey: 'Ask:a-1' })).toEqual({ kind: 'FILE', door: { to: 'TASK', id: 't' } })
    expect(taskWaitOf({ id: 't', kind: 'SEND_MEASUREMENTS', sourceKey: null })).toEqual({ kind: 'TASK', door: { to: 'TASK', id: 't' } })
    expect(turnOf('QUESTION')).toBe('CUSTOMER')
  })

  it('money asks are marked, every kind has its words on both sides, and a file names what was asked for', () => {
    expect(ORDER_WAIT_KINDS.filter((kind) => isMoneyWait(kind, 'PORTAL'))).toEqual(['OFFER', 'ACCEPT', 'PRICE', 'DEPOSIT', 'REST', 'PAYMENT_NOTICE', 'PRICE_MISSING', 'PRICE_TOO_HIGH', 'REVISION_REFUSED'])
    // End check (th9 step 13): the changed order and its "no" are money in the portal only (answered there with its prices); in the
    // office every reader of the order counts them — Sales, who sees no price, makes the change and asks for the yes.
    expect(ORDER_WAIT_KINDS.filter((kind) => isMoneyWait(kind, 'OFFICE'))).toEqual(['DEPOSIT', 'REST', 'PAYMENT_NOTICE'])
    for (const side of ['OFFICE', 'PORTAL'] as const) for (const kind of ORDER_WAIT_KINDS) expect(WAIT_WORDS[side][kind].it && WAIT_WORDS[side][kind].en, `${side} ${kind}`).toBeTruthy()
    const [row] = waitRowsOf('PORTAL', [{ kind: 'FILE_CHECK', since: now, door: { to: 'FILE_ASK', id: 'x' }, what: ' The size chart ' }], now).forYou
    expect(row!.label).toEqual({ it: 'Controllate il file della fabbrica: The size chart', en: "Check the factory's file: The size chart" })
  })
})

describe('owner round 2026-12-17 end check: a payment is "your turn" only when it is', () => {
  const today = '2026-12-18'
  it('T4: a payment request is asked only while the Money tab calls its step due now (due, late, part paid); a day ahead is later', () => {
    expect(paymentAskedNow({ amount: 1000, paid: 0, due: '2026-12-23' }, today)).toBe(false)
    expect(paymentAskedNow({ amount: 1000, paid: 0, due: today }, today)).toBe(true)
    expect(paymentAskedNow({ amount: 1000, paid: 0, due: '2026-12-10' }, today)).toBe(true)
    expect(paymentAskedNow({ amount: 1000, paid: 400, due: '2026-12-23' }, today)).toBe(true)
    expect(paymentAskedNow({ amount: 1000, paid: 1000, due: '2026-12-10' }, today)).toBe(false)
  })
  it('T10: "I paid" is the factory\'s turn while OPEN, and once RECORDED while its request is open; "not found" (DISMISSED) gives the turn back', () => {
    expect(noticeWaits({ state: 'OPEN', namesStep: false, requestOpen: false })).toBe(true)
    expect(noticeWaits({ state: 'RECORDED', namesStep: true, requestOpen: true })).toBe(true)
    expect(noticeWaits({ state: 'RECORDED', namesStep: true, requestOpen: false })).toBe(false)
    expect(noticeWaits({ state: 'RECORDED', namesStep: false, requestOpen: false })).toBe(false)
    expect(noticeWaits({ state: 'DISMISSED', namesStep: true, requestOpen: true })).toBe(false)
    expect(turnOf('PAYMENT_NOTICE')).toBe('FACTORY')
    expect(WAIT_WORDS.PORTAL.PAYMENT_NOTICE.en).toBe('The factory checks your payment')
  })
})
