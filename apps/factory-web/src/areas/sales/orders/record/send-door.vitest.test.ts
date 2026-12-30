import { describe, expect, it } from 'vitest'
import { sendConfirmationHref, sendDoorOf, withoutSendTerm } from './send-door'

describe('the send window that is open on arrival', () => {
  const read = { tab: 'changes', order: { status: 'CONFIRMED' }, can: { manage: true, price: true }, held: null }

  it('leads to the tab of our confirmation, and opens the window once it may be sent', () => {
    const href = sendConfirmationHref('/w/PI', 'order-1')
    expect(href).toBe('/w/PI/sales/orders/order-1?tab=changes&send=confirmation')
    expect(sendDoorOf('confirmation', read)).toBe('open')
    // Read once: the word leaves the address, the tab stays.
    expect(withoutSendTerm(`http://localhost${href}#top`)).toBe('/w/PI/sales/orders/order-1?tab=changes#top')
  })

  it('waits for what is still read, and opens nothing where the page itself would not', () => {
    expect(sendDoorOf(null, read)).toBeNull()
    expect(sendDoorOf('confirmation', { ...read, order: null })).toBeNull()
    expect(sendDoorOf('confirmation', { ...read, held: undefined })).toBeNull()
    expect(sendDoorOf('confirmation', { ...read, held: { key: 'held.letterhead' } })).toBe('drop')
    expect(sendDoorOf('confirmation', { ...read, order: { status: 'CANCELLED' } })).toBe('drop')
    expect(sendDoorOf('confirmation', { ...read, can: { manage: true, price: false } })).toBe('drop')
    expect(sendDoorOf('confirmation', { ...read, can: { manage: false, price: true } })).toBe('drop')
    expect(sendDoorOf('confirmation', { ...read, tab: 'overview' })).toBe('drop')
    expect(sendDoorOf('anything', read)).toBe('drop')
  })
})
