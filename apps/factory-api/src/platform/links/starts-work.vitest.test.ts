import { describe, expect, it } from 'vitest'
import { LINK_PURPOSES } from '@nexus/factory-domain/links/purposes'
import { STARTS_WORK } from './authenticator'

describe('the links of a company that was put away', () => {
  it('those that bring something in open nothing; the papers, the money and what is under way stay', () => {
    expect([...STARTS_WORK].sort()).toEqual(['CLAIM', 'MEASUREMENTS', 'RECORD_INVITE', 'SUPPLIER_ONBOARD'])
    // A new kind of link is decided here: does it bring in what nobody would read any more?
    expect(LINK_PURPOSES.filter((purpose) => !STARTS_WORK.has(purpose)).sort()).toEqual(['APPROVAL', 'BROKER_PACK', 'DEPOSIT_INFO', 'DOCUMENT_VIEW', 'JOB_ACCEPT', 'PAYMENT', 'PO_CONFIRM', 'QUOTE_ACCEPT', 'RETURN_LABEL', 'SECURE_FILE', 'SHIPMENT_TRACK'])
  })
})
