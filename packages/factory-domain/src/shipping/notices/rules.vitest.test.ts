import { describe, expect, it } from 'vitest'
import { NOTICE_TEMPLATE, noticeHeld, noticeLocaleOf, noticeMail, parcelsInside, TAKEN_BACK_TEMPLATE, takenBackMail, toldItLeft, type NoticeFacts } from './rules'

/** The shipping notice to the customer (B-W2b-398; LOG-061): behind the site's switch, never a TEST tracking number, in the customer's language. */

const facts = (over: Partial<NoticeFacts> = {}): NoticeFacts => ({
  status: 'SHIPPED',
  parcels: [{ carrierParcelId: 'fk-1:1', trackingNumber: 'FK0001' }],
  manualTrackingNumber: null,
  recipients: 1,
  switchOn: true,
  automatic: true,
  sentBefore: false,
  ...over,
})

describe('when the notice goes', () => {
  it('goes by itself only with the switch on, once; by hand whatever the switch', () => {
    expect(noticeHeld(facts())).toBeNull()
    expect(noticeHeld(facts({ switchOn: false }))).toBe('SWITCH_OFF')
    expect(noticeHeld(facts({ sentBefore: true }))).toBe('SENT')
    expect(noticeHeld(facts({ switchOn: false, automatic: false, sentBefore: true }))).toBeNull()
  })

  it('never for a TEST label, before the goods left, without a tracking number or without a recipient', () => {
    expect(noticeHeld(facts({ parcels: [{ carrierParcelId: 'test:p1.v1', trackingNumber: 'TEST-0a1b2c3d4e-1' }], automatic: false }))).toBe('TEST_LABELS')
    expect(noticeHeld(facts({ status: 'PACKED', automatic: false }))).toBe('NOT_LEFT')
    expect(noticeHeld(facts({ status: 'CANCELLED' }))).toBe('CANCELLED')
    expect(noticeHeld(facts({ parcels: [{ carrierParcelId: null, trackingNumber: null }] }))).toBe('NO_TRACKING')
    expect(noticeHeld(facts({ parcels: [{ carrierParcelId: null, trackingNumber: null }], manualTrackingNumber: 'MAN-1' }))).toBeNull()
    // B-OS-022: a parcel's number typed by hand is something to follow too.
    expect(noticeHeld(facts({ parcels: [{ carrierParcelId: null, trackingNumber: null, manualTrackingNumber: 'AWB-OS022-1' }] }))).toBeNull()
    expect(noticeHeld(facts({ parcels: [{ carrierParcelId: null, trackingNumber: null, manualTrackingNumber: null }] }))).toBe('NO_TRACKING')
    expect(noticeHeld(facts({ recipients: 0, automatic: false }))).toBe('NO_RECIPIENT')
  })
})

describe('the mail', () => {
  it('says the reference, the carrier, each parcel tracking number and page (https only) and what is in it, never a price', () => {
    const mail = noticeMail({
      locale: 'en',
      deliveryNote: '812',
      customerRef: 'PO-78',
      carrierName: 'Fake Carrier',
      manualTrackingNumber: null,
      expectedDeliveryAt: new Date('2026-11-16T10:00:00.000Z'),
      parcels: [
        { seq: 1, trackingNumber: 'FK0001', trackingUrl: 'https://tracking.example/FK0001', contents: [{ style: 'GP1 Jacket', colour: 'Black', sizes: [{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }] }] },
        { seq: 2, trackingNumber: 'FK0002', trackingUrl: 'http://insecure.example/FK0002', contents: [] },
      ],
    })
    expect(mail.subject).toBe('Your order PO-78 is on its way')
    expect(mail.text).toContain('your order PO-78 has left us.\n')
    expect(mail.text).toContain('Expected delivery: 16 November 2026')
    expect(mail.text).toContain('Tracking number: FK0001 - https://tracking.example/FK0001')
    expect(mail.text).toContain('Tracking number: FK0002\n')
    expect(mail.text).toContain('- GP1 Jacket · Black: 50 × 1, 52 × 2 (3 pieces)')
    expect(mail.text).toContain('Delivery note: 812')
    expect(mail.text).not.toContain('http://insecure.example')
    // Two parcels, two pages: no one button. One page: it is the button, once.
    expect(mail.follow).toBeNull()
    const one = noticeMail({ locale: 'it', deliveryNote: null, customerRef: '#12', carrierName: null, manualTrackingNumber: null, expectedDeliveryAt: null, parcels: [{ seq: 1, trackingNumber: 'FK0001', trackingUrl: 'https://tracking.example/FK0001', contents: [] }] })
    expect(one.follow).toBe('https://tracking.example/FK0001')
    expect(one.text.split('https://')).toHaveLength(2)
    expect(one.text).toContain('\nSeguite il pacco: https://tracking.example/FK0001\n')
    const measured = noticeMail({ locale: 'it', deliveryNote: null, customerRef: null, carrierName: null, manualTrackingNumber: null, expectedDeliveryAt: null, parcels: [{ seq: 1, trackingNumber: 'FK0003', trackingUrl: null, contents: [{ style: 'GP1 Jacket', colour: 'Black', sizes: [{ size: 'MTM', quantity: 1 }] }] }] })
    expect(measured.text).toContain('Black: su misura × 1')
    expect(noticeMail({ locale: 'it', deliveryNote: null, customerRef: null, carrierName: null, manualTrackingNumber: 'MAN-1', expectedDeliveryAt: null, parcels: [] }).subject).toBe('Il vostro ordine è in viaggio')
  })

  it('speaks the contact language, else the customer one, else the order one, else Italian', () => {
    expect(noticeLocaleOf('en', 'it')).toBe('en')
    expect(noticeLocaleOf(null, 'it', 'en')).toBe('it')
    expect(noticeLocaleOf(null, null, 'de')).toBe('en')
    expect(noticeLocaleOf(null, undefined)).toBe('it')
  })
})

describe('the notice inside the one mail that says that the goods left', () => {
  it('lists each parcel with its number and what is in it, and no page of a carrier: the page of the mail follows them all', () => {
    const parcels = [
      { seq: 1, trackingNumber: 'FK0001', trackingUrl: 'https://carrier.example/FK0001', contents: [{ style: 'JKT-1 Giubbotto', colour: 'Rosso', sizes: [{ size: '52', quantity: 2 }] }] },
      { seq: 2, trackingNumber: 'FK0002', trackingUrl: null, contents: [] },
    ]
    expect(parcelsInside({ locale: 'it', manualTrackingNumber: null, parcels })).toBe('Collo 1 di 2\nNumero di tracciamento: FK0001\nContenuto:\n- JKT-1 Giubbotto · Rosso: 52 × 2 (2 capi)\n\nCollo 2 di 2\nNumero di tracciamento: FK0002')
    expect(parcelsInside({ locale: 'en', manualTrackingNumber: 'MAN-1', parcels: [] })).toBe('Tracking number: MAN-1')
  })
})

describe('it did not leave after all', () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 22, hour))
  it('tells who believes that it left, once; told the truth already, or told again since: by the last mail', () => {
    const left = { to: ['buyer@example.com', 'desk@example.com'], templateKey: NOTICE_TEMPLATE, queuedAt: at(9) }
    expect(toldItLeft([])).toEqual([])
    expect(toldItLeft([left, { to: ['buyer@example.com'], templateKey: 'shipping.tracking_link', queuedAt: at(9) }])).toEqual(['buyer@example.com', 'desk@example.com'])
    const back = { to: ['buyer@example.com', 'desk@example.com'], templateKey: TAKEN_BACK_TEMPLATE, queuedAt: at(11) }
    expect(toldItLeft([back, left])).toEqual([])
    expect(toldItLeft([{ ...left, to: ['buyer@example.com'], queuedAt: at(15) }, back, left])).toEqual(['buyer@example.com'])
  })
  it('names the order as the customer does, in its language; never why', () => {
    const mail = takenBackMail({ locale: 'en', customerRef: 'PO-7' })
    expect(mail.subject).toBe('Your order PO-7 has not left yet')
    expect(mail.text).toContain('it is still here')
    expect(takenBackMail({ locale: 'it', customerRef: null }).subject).toBe('Il vostro ordine non è ancora partito')
  })
})
