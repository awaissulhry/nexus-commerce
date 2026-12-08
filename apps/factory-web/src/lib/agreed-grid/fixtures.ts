import type { AgreedCell, AgreedChoice, AgreedRow, AgreedSheet, AgreedStep } from './schema'

/**
 * owr-s4-3 — design-only sheets in the server's Shape (build/briefs/owr-s4-server-A.md § "Shape"), for the tests of both doors until
 * server A's routes land. The prototype's seed (core.js): Seed Racing (C1: four products, one offer, one ask with a wish), Volta Riders
 * (C3: two steps), Northline (C4: products with no leather, three steps), a customer with no product (A13). Made-up names only.
 */

const STEPS_3 = (party: string): AgreedStep[] => [
  { id: `${party}-s1`, from: 1, upTo: 50, version: 1 },
  { id: `${party}-s2`, from: 51, upTo: 100, version: 1 },
  { id: `${party}-s3`, from: 101, upTo: null, version: 1 },
]

const cell = (stepId: string, price: string | null, state: AgreedCell['state'], ask: AgreedCell['ask'] = null): AgreedCell => ({
  stepId,
  priceId: price === null ? null : `${stepId}-p`,
  price,
  state,
  ask,
  version: price === null && ask === null ? null : 1,
})

const row = (styleId: string, name: string, materialValueId: string | null, material: string | null, cells: AgreedCell[], linesUsing = 0): AgreedRow => ({
  styleId,
  materialValueId,
  product: { code: name.toUpperCase().replace(/\s+/g, '-'), name, picture: null },
  material,
  cells,
  linesUsing,
})

// owr-s4-ns-16b: each choice with its product's code (the rows' own code: the name in capitals, spaces as "-").
const CHOICES: AgreedChoice[] = [
  { styleId: 'st-suit', product: 'Race suit', productCode: 'RACE-SUIT', materialValueId: 'mv-kangaroo', material: 'Kangaroo' },
  { styleId: 'st-suit', product: 'Race suit', productCode: 'RACE-SUIT', materialValueId: 'mv-cowhide', material: 'Cowhide' },
  { styleId: 'st-jacket', product: 'Jacket', productCode: 'JACKET', materialValueId: 'mv-kangaroo', material: 'Kangaroo' },
  { styleId: 'st-jacket', product: 'Jacket', productCode: 'JACKET', materialValueId: 'mv-cowhide', material: 'Cowhide' },
  { styleId: 'st-gloves', product: 'Gloves', productCode: 'GLOVES', materialValueId: 'mv-kangaroo', material: 'Kangaroo' },
  { styleId: 'st-hoodie', product: 'Hoodie', productCode: 'HOODIE', materialValueId: null, material: null },
]

/** Seed Racing: four products; Gloves Kangaroo 101 and more is asked at € 38; Jacket Cowhide 1 – 50 is an offer. */
export const SEED_SHEET: AgreedSheet = (() => {
  const s = STEPS_3('c1')
  return {
    party: { id: 'party-c1', code: 'SEED', name: 'Seed Racing' },
    year: 2027,
    currency: 'EUR',
    steps: s,
    rows: [
      row('st-suit', 'Race suit', 'mv-kangaroo', 'Kangaroo', [cell(s[0]!.id, '560.00', 'AGREED'), cell(s[1]!.id, '540.00', 'AGREED'), cell(s[2]!.id, '520.00', 'AGREED')], 6),
      row('st-suit', 'Race suit', 'mv-cowhide', 'Cowhide', [cell(s[0]!.id, '480.00', 'AGREED'), cell(s[1]!.id, '460.00', 'AGREED'), cell(s[2]!.id, null, null)], 2),
      row('st-jacket', 'Jacket', 'mv-cowhide', 'Cowhide', [cell(s[0]!.id, '320.00', 'OFFER'), cell(s[1]!.id, '300.00', 'AGREED'), cell(s[2]!.id, '290.00', 'AGREED')]),
      row('st-gloves', 'Gloves', 'mv-kangaroo', 'Kangaroo', [cell(s[0]!.id, '45.00', 'AGREED'), cell(s[1]!.id, '42.00', 'AGREED'), cell(s[2]!.id, '40.00', 'AGREED', { id: 'ask-1', wish: '38.00', at: '2026-11-28T10:00:00Z' })], 3),
    ],
    counts: { agreed: 10, offers: 1, asks: 1 },
    choices: CHOICES,
  }
})()

/** Volta Riders: two steps (no × on either). */
export const VOLTA_SHEET: AgreedSheet = {
  party: { id: 'party-c3', code: 'VOLTA', name: 'Volta Riders' },
  year: 2027,
  currency: 'EUR',
  steps: [
    { id: 'c3-s1', from: 1, upTo: 50, version: 1 },
    { id: 'c3-s2', from: 51, upTo: null, version: 1 },
  ],
  rows: [row('st-suit', 'Race suit', 'mv-kangaroo', 'Kangaroo', [cell('c3-s1', '590.00', 'AGREED'), cell('c3-s2', '570.00', 'AGREED')])],
  counts: { agreed: 2, offers: 0, asks: 0 },
  choices: CHOICES,
}

/** Northline: products with no leather, three steps. */
export const NORTHLINE_SHEET: AgreedSheet = (() => {
  const s = STEPS_3('c4')
  return {
    party: { id: 'party-c4', code: 'NORTH', name: 'Northline' },
    year: 2027,
    currency: 'EUR',
    steps: s,
    rows: [
      row('st-hoodie', 'Hoodie', null, null, [cell(s[0]!.id, '38.00', 'AGREED'), cell(s[1]!.id, '35.00', 'AGREED'), cell(s[2]!.id, '32.00', 'AGREED')]),
      row('st-tee', 'T-shirt', null, null, [cell(s[0]!.id, '14.00', 'AGREED'), cell(s[1]!.id, '12.50', 'AGREED'), cell(s[2]!.id, null, null, { id: 'ask-2', wish: null, at: '2026-11-28T11:00:00Z' })]),
    ],
    counts: { agreed: 5, offers: 0, asks: 1 },
    choices: [
      { styleId: 'st-hoodie', product: 'Hoodie', productCode: 'HOODIE', materialValueId: null, material: null },
      { styleId: 'st-tee', product: 'T-shirt', productCode: 'T-SHIRT', materialValueId: null, material: null },
    ],
  }
})()

/** A customer with no product yet (look row A13): the card, its bar and only the last "add" row. */
export const EMPTY_SHEET: AgreedSheet = {
  party: { id: 'party-c5', code: 'EMPTY', name: 'Apex Moto Club' },
  year: 2027,
  currency: 'EUR',
  steps: STEPS_3('c5'),
  rows: [],
  counts: { agreed: 0, offers: 0, asks: 0 },
  choices: CHOICES,
}

/** The office read (GET /pricing/agreed): every customer the person reaches. */
export const OFFICE_READ = {
  year: 2027,
  years: [2026, 2027],
  customers: [SEED_SHEET.party, EMPTY_SHEET.party, VOLTA_SHEET.party, NORTHLINE_SHEET.party],
  sheets: [SEED_SHEET, EMPTY_SHEET, VOLTA_SHEET, NORTHLINE_SHEET],
}

/** The portal read (GET /portal/pricing/agreed) of the customer's Buyer (Bianca): Yes and Ask. */
export const PORTAL_READ = { year: 2027, years: [2027], sheet: SEED_SHEET, may: { yes: true, ask: true } }
/** The same read for the customer's Finance person (Fiona) without the answer right: reads only. */
export const PORTAL_READ_ONLY = { ...PORTAL_READ, may: { yes: false, ask: false } }
