/**
 * What a refused shipment call means (plan U4): T1's 409 SHIPMENT_STATE, T3's 403 (signed out), a gone shipment, and
 * anything else as the API words it.
 */
import { describe, expect, it } from 'vitest'
import { refusalWords, statusWords } from './shipmentAnswer'

describe('refusal words', () => {
  it('403: sign in again, because Nexus records who did it', () => {
    expect(refusalWords(403, { error: 'A signed-in user is required for this operation.' }, 'pack')).toBe('Sign in again to pack: Nexus records who did it.')
  })

  it('404: the shipment is gone', () => {
    expect(refusalWords(404, { error: 'Shipment not found' }, 'pack')).toMatch(/no longer exists/)
  })

  it('409 SHIPMENT_STATE: where the shipment is now; a same-state refusal keeps the API\'s sentence', () => {
    expect(refusalWords(409, { code: 'SHIPMENT_STATE', from: 'LABEL_PRINTED', to: 'PICKED', error: 'x' }, 'mark it picked'))
      .toBe('This shipment is label printed now, so it cannot be picked. Refresh to see where it is.')
    expect(refusalWords(409, { code: 'SHIPMENT_STATE', from: 'PACKED', to: 'PACKED', error: 'Cannot split a shipment in status PACKED.' }, 'split it'))
      .toBe('Cannot split a shipment in status PACKED.')
  })

  it('anything else: the API\'s error, else its status', () => {
    expect(refusalWords(400, { error: 'items[] required' }, 'split it')).toBe('items[] required')
    expect(refusalWords(502, null, 'pack')).toBe('Nexus answered 502.')
    expect(statusWords('READY_TO_PICK')).toBe('ready to pick')
  })
})
