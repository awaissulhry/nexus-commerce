import { describe, expect, it } from 'vitest'
import { standsSentence } from '../../core/take-back'
import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'
import { orderChatText, orderGoesAt, orderLeftStands, orderMailMessage, orderWaitMs, whatsappDigits, whatsappHref, type SupplierWords } from './order-now'

/** Ordering in one press: how long an order waits, what the supplier reads and where WhatsApp opens. */
const at = '2026-12-22T09:20:00.000Z'
const after = (ms: number) => new Date(Date.parse(at) + ms)
const words = (over: Partial<SupplierWords> = {}): SupplierWords => ({
  language: 'en',
  number: 'SEED-PO-0034',
  recipientName: 'Seed Zoe',
  companyName: 'Seed Factory',
  things: [
    { name: 'Zip black, 60 cm', colour: null, code: 'Z-60', quantity: '200.0000', uom: 'PCS' },
    { name: 'Cowhide', colour: 'Black', code: null, quantity: '30.5000', uom: 'M2' },
  ],
  needDate: '2026-12-28',
  note: null,
  ...over,
})

describe('the wait', () => {
  it('is the seconds of every Undo, counted from the press, also for a job that runs early or late', () => {
    expect(orderGoesAt(new Date(at)).getTime() - Date.parse(at)).toBe(UNDO_NOTICE_WAIT_MS)
    expect(orderWaitMs({ occurredAt: at }, after(0))).toBe(UNDO_NOTICE_WAIT_MS)
    expect(orderWaitMs({ occurredAt: at }, after(5_000))).toBe(UNDO_NOTICE_WAIT_MS - 5_000)
    expect(orderWaitMs({ occurredAt: at }, after(60_000))).toBe(0)
    expect(orderWaitMs({ occurredAt: at }, after(-60_000))).toBe(UNDO_NOTICE_WAIT_MS)
    expect(orderWaitMs({ occurredAt: 'x' }, after(0))).toBe(UNDO_NOTICE_WAIT_MS)
  })
})

describe('what the supplier reads', () => {
  it('names the things, how many, the day, our number and our name', () => {
    const text = orderChatText(words({ note: ' Please send the black ones first. ' }))
    expect(text).toContain('Dear Seed Zoe,')
    expect(text).toContain('- 200 pcs Zip black, 60 cm (code Z-60)')
    expect(text).toMatch(/- 30\.5 m² Cowhide, Black/)
    expect(text).toContain('Please send the black ones first.')
    expect(text).toContain('Our order number: SEED-PO-0034.')
    expect(text.endsWith('Seed Factory')).toBe(true)
  })

  it('is Italian for who reads Italian; before the press it says where the number comes', () => {
    const text = orderChatText(words({ language: 'it', number: null }))
    expect(text).toContain('Gentile Seed Zoe,')
    expect(text).toContain('30,5 m²')
    expect(text).toContain('28/12/2026')
    expect(text).toContain('Il numero del nostro ordine arriva qui.')
  })

  it('has no field for a price, a customer or another supplier', () => {
    expect(orderChatText(words())).not.toMatch(/€|EUR|SO-/)
  })

  it('the mail keeps its usual opening; a word of the person follows it', () => {
    expect(orderMailMessage(words())).toBeNull()
    expect(orderMailMessage(words({ note: 'Black ones first.' }))).toBe('Dear Seed Zoe,\n\nplease find attached our purchase order SEED-PO-0034.\n\nBlack ones first.')
  })
})

describe('WhatsApp', () => {
  it('opens the chat of a number with its country code; without one the person picks it', () => {
    expect(whatsappDigits('+39 333 000 0000')).toBe('393330000000')
    expect(whatsappDigits('0092 300 0000000')).toBe('923000000000')
    expect(whatsappDigits('0444 000000')).toBeNull()
    expect(whatsappDigits('')).toBeNull()
    expect(whatsappDigits(null)).toBeNull()
    expect(whatsappHref('393330000000', 'Two & three')).toBe('https://wa.me/393330000000?text=Two%20%26%20three')
    expect(whatsappHref(null, 'x')).toBe('https://wa.me/?text=x')
  })
})

describe('too late', () => {
  it('the refusal names the order and what to do there, in both languages', () => {
    const said = standsSentence(orderLeftStands({ id: 'po-1', number: 'SEED-PO-0034' }))
    expect(said.en).toBe('Order SEED-PO-0034 already went to the supplier: change it or cancel it on the order.')
    expect(said.it).toContain('SEED-PO-0034')
  })
})
