import type { Claim } from './api'

/** Made-up claims for the tests and the design pictures. */
export const claimOf = (over: Partial<Claim> = {}): Claim => ({
  id: '01900000-0000-7000-8000-0000000000c1',
  number: 'CL-2027-0004',
  state: 'WAITS_YOU',
  sentAt: '2027-01-12T09:20:00.000Z',
  what: { it: 'Merce difettosa', en: 'Defective goods' },
  order: { id: '01900000-0000-7000-8000-0000000000d1', number: 'PO-2027-0011' },
  things: 2,
  first: { name: 'Example calf leather', colour: 'Black', quantity: '42.5', uom: 'SQFT' },
  asked: 'CREDIT',
  goodsBack: false,
  canAnswer: true,
  version: 3,
  company: 'Example Works',
  words: 'Scratches across the middle of the hides.',
  delivery: { number: 'DDT 118', day: '2027-01-08' },
  lines: [
    { id: 'l1', name: 'Example calf leather', code: 'MAT-001', yourCode: 'NAP-77', colour: 'Black', quantity: '42.5', uom: 'SQFT', yourLot: 'L-5', yourHide: '12', words: 'Two scratches of 10 cm.' },
    { id: 'l2', name: 'Example zip', code: 'MAT-002', yourCode: null, colour: null, quantity: '20', uom: 'PCS', yourLot: null, yourHide: null, words: null },
  ],
  returnNote: null,
  files: [
    { id: 'f1', name: 'claim.pdf', kind: 'LETTER', contentType: 'application/pdf', sizeBytes: 1000, ready: true },
    { id: 'f2', name: 'photo.jpg', kind: 'PHOTO', contentType: 'image/jpeg', sizeBytes: 1000, ready: true },
  ],
  answer: null,
  askedAgain: false,
  ...over,
})
