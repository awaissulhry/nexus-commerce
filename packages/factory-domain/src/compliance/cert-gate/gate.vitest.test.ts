import { describe, expect, it } from 'vitest'
import { certificateGate, garmentRequest, type GateCover, type GateRequest, type GateStyle, type MadeToMeasureGateRequest } from './gate'
import { pointCodeOf } from './points'

// A made-up jacket in sizes 48, 50, 52 and two colourways; the notified body "0000" and every number are invented.
const BLACK = '0195f5d0-0000-7000-8000-0000000000c1'
const RED = '0195f5d0-0000-7000-8000-0000000000c2'
const style: GateStyle = { id: '0195f5d0-0000-7000-8000-0000000000d1', code: 'TEST-JKT', ppeCategory: 'CATEGORY_II', sizes: ['48', '50', '52'], mtmAllowed: true }
const cover = (overrides: Partial<GateCover> = {}, certificate: Partial<GateCover['certificate']> = {}): GateCover => ({
  coverageId: '0195f5d0-0000-7000-8000-0000000000e1',
  colourwayIds: [],
  sizes: [],
  allowsMadeToMeasure: false,
  ...overrides,
  certificate: {
    id: '0195f5d0-0000-7000-8000-0000000000f1',
    number: 'TEST-CERT-0001',
    standard: 'EN 17092-4:2020',
    ppeClass: 'A',
    notifiedBodyName: 'Test Notified Body',
    notifiedBodyNumber: '0000',
    validFrom: '2026-01-15',
    validTo: '2031-01-14',
    status: 'VALID',
    ...certificate,
  },
})
const sized = (covers: GateCover[], overrides: Partial<{ size: string; colourwayId: string; date: string; style: GateStyle }> = {}): GateRequest => ({
  style,
  colourwayId: BLACK,
  date: '2026-10-28',
  covers,
  size: '50',
  ...overrides,
})
const range = (min: string, max: string) => ({ min, max, unit: 'cm' })
const SIZE_MEASURES = {
  '48': { chest: range('94', '98'), height: range('170', '176') },
  '50': { chest: range('98', '102'), height: range('174', '180') },
  '52': { chest: range('102', '106'), height: range('178', '184') },
}
type MeasuresOfSizes = NonNullable<MadeToMeasureGateRequest['madeToMeasure']>['sizeMeasures']
type OpenOfSizes = NonNullable<NonNullable<MadeToMeasureGateRequest['madeToMeasure']>['openRanges']>
const mtm = (covers: GateCover[], measurements: Record<string, { value: string; unit: string }>, overrides: Partial<MadeToMeasureGateRequest> = {}): GateRequest => ({
  style,
  colourwayId: BLACK,
  date: '2026-10-28',
  covers,
  madeToMeasure: { measurements, sizeMeasures: SIZE_MEASURES },
  ...overrides,
})
const codes = (request: GateRequest) => {
  const result = certificateGate(request)
  return result.allowed ? [] : result.reasons.map((reason) => reason.code)
}

describe('the certificate gate (QHS-051)', () => {
  it('PPE Regulation 2016/425: a garment is covered by a valid certificate covering its style, colourway and size', () => {
    expect(certificateGate(sized([cover()]))).toEqual({
      allowed: true,
      outcome: 'covered',
      route: 'SIZE',
      coverageId: '0195f5d0-0000-7000-8000-0000000000e1',
      certificate: { id: '0195f5d0-0000-7000-8000-0000000000f1', number: 'TEST-CERT-0001', standard: 'EN 17092-4:2020', ppeClass: 'A', notifiedBodyName: 'Test Notified Body', notifiedBodyNumber: '0000', validFrom: '2026-01-15', validTo: '2031-01-14' },
    })
    expect(certificateGate(sized([cover({ colourwayIds: [BLACK], sizes: ['50', '52'] })])).allowed).toBe(true)
  })

  it('PPE Regulation 2016/425: a product with no sizes, only made to measure, is covered when its certificate says that it covers made to measure', () => {
    const only: GateStyle = { ...style, sizes: [] }
    expect(codes(sized([cover()], { style: only, size: 'MTM' }))).toEqual(['made_to_measure_not_allowed'])
    expect(certificateGate(sized([cover({ allowsMadeToMeasure: true })], { style: only, size: 'MTM' })).allowed).toBe(true)
    expect(certificateGate(mtm([cover({ allowsMadeToMeasure: true })], {}, { style: only })).allowed).toBe(true)
    // A certificate of another colour, or one that ended, covers it no more than any other product; a product with sizes is asked its size.
    expect(codes(sized([cover({ allowsMadeToMeasure: true, colourwayIds: [RED] })], { style: only, size: 'MTM' }))).toEqual(['colourway_not_covered'])
    expect(codes(sized([cover({ allowsMadeToMeasure: true }, { status: 'WITHDRAWN' })], { style: only, size: 'MTM' }))).toEqual(['certificate_not_valid'])
    expect(codes(sized([cover({ allowsMadeToMeasure: true })], { size: 'MTM' }))).toEqual(['size_not_covered'])
  })

  it('PPE Regulation 2016/425: refuses a category II garment no certificate covers', () => {
    const result = certificateGate(sized([]))
    expect(result).toMatchObject({ allowed: false, outcome: 'refused', reasons: [{ code: 'no_certificate' }] })
    expect(!result.allowed && result.reasons[0]!.message).toContain('Reg. (EU) 2016/425')
  })

  it('PPE Regulation 2016/425: refuses with an expired certificate, also before the scheduler marked it', () => {
    expect(codes(sized([cover({}, { status: 'EXPIRED', validFrom: '2021-10-01', validTo: '2026-09-30' })]))).toEqual(['certificate_expired'])
    // Still VALID in the register, but the day is after its last valid day.
    const result = certificateGate(sized([cover({}, { validFrom: '2021-10-01', validTo: '2026-10-27' })]))
    expect(result).toMatchObject({ allowed: false, reasons: [{ code: 'certificate_expired', certificateId: '0195f5d0-0000-7000-8000-0000000000f1', message: 'Certificate TEST-CERT-0001 (EN 17092-4:2020, notified body 0000) expired: its last valid day was 2026-10-27.' }] })
    // On the last valid day it still covers.
    expect(certificateGate(sized([cover({}, { validFrom: '2021-10-29', validTo: '2026-10-28' })])).allowed).toBe(true)
  })

  it('PPE Regulation 2016/425: refuses with a draft, suspended or withdrawn certificate, or one not valid yet', () => {
    for (const status of ['DRAFT', 'SUSPENDED', 'WITHDRAWN'] as const) expect(codes(sized([cover({}, { status })]))).toEqual(['certificate_not_valid'])
    expect(codes(sized([cover({}, { validFrom: '2026-11-01' })]))).toEqual(['certificate_not_yet_valid'])
  })

  it('PPE Regulation 2016/425: refuses a colourway or a size the certificate does not cover, and says which', () => {
    expect(codes(sized([cover({ colourwayIds: [BLACK] })], { colourwayId: RED }))).toEqual(['colourway_not_covered'])
    const result = certificateGate(sized([cover({ sizes: ['48', '50'] })], { size: '52' }))
    expect(result).toMatchObject({ allowed: false, reasons: [{ code: 'size_not_covered', message: 'Certificate TEST-CERT-0001 (EN 17092-4:2020, notified body 0000) does not cover size 52 of style TEST-JKT (it covers 48, 50).' }] })
    expect(codes(sized([cover()], { size: '56' }))).toEqual(['size_not_covered'])
    // Every reason of every certificate.
    expect(codes(sized([cover({ colourwayIds: [BLACK] }, { status: 'SUSPENDED' })], { colourwayId: RED }))).toEqual(['certificate_not_valid', 'colourway_not_covered'])
  })

  it('takes the covering certificate that is valid longest when several cover the garment, and ignores the ones that do not', () => {
    const older = cover({ coverageId: '0195f5d0-0000-7000-8000-0000000000e2' }, { id: '0195f5d0-0000-7000-8000-0000000000f2', number: 'TEST-CERT-0000', validFrom: '2022-01-01', validTo: '2026-12-31' })
    const expired = cover({ coverageId: '0195f5d0-0000-7000-8000-0000000000e3' }, { id: '0195f5d0-0000-7000-8000-0000000000f3', status: 'EXPIRED' })
    const result = certificateGate(sized([older, expired, cover()]))
    expect(result).toMatchObject({ allowed: true, coverageId: '0195f5d0-0000-7000-8000-0000000000e1', certificate: { number: 'TEST-CERT-0001' } })
  })

  it('needs no certificate for a garment that is not PPE or is category I (self-certified)', () => {
    expect(certificateGate(sized([], { style: { ...style, ppeCategory: 'NOT_PPE' } }))).toMatchObject({ allowed: true, outcome: 'not_required' })
    expect(certificateGate(sized([], { style: { ...style, ppeCategory: 'CATEGORY_I' } }))).toMatchObject({ allowed: true, outcome: 'not_required' })
    expect(certificateGate(sized([], { style: { ...style, ppeCategory: 'CATEGORY_III' } })).allowed).toBe(false)
  })

  it('refuses a day that is not a calendar day', () => {
    expect(() => certificateGate(sized([cover()], { date: '2026-02-30' }))).toThrow(RangeError)
  })
})

describe('the made-to-measure route (PRD-288)', () => {
  const allowing = cover({ allowsMadeToMeasure: true })
  const rider = { chest: { value: '100.5', unit: 'cm' }, height: { value: '183', unit: 'cm' }, waist: { value: '84', unit: 'cm' } }

  it("PPE Regulation 2016/425 Annex III: covers a made-to-measure unit whose rider's measures fall inside the covered sizes' body measures", () => {
    expect(certificateGate(mtm([allowing], rider))).toMatchObject({ allowed: true, outcome: 'covered', route: 'MADE_TO_MEASURE', certificate: { number: 'TEST-CERT-0001' } })
    // The bounds are included.
    expect(certificateGate(mtm([allowing], { chest: { value: '94', unit: 'cm' }, height: { value: '184.0', unit: 'cm' } })).allowed).toBe(true)
  })

  it('PPE Regulation 2016/425 Annex III: refuses a measurement outside the covered sizes and names the point', () => {
    const narrow = cover({ allowsMadeToMeasure: true, sizes: ['48', '50'] })
    const result = certificateGate(mtm([narrow], { ...rider, chest: { value: '103', unit: 'cm' } }))
    expect(result).toMatchObject({
      allowed: false,
      route: 'MADE_TO_MEASURE',
      reasons: [{ code: 'measurement_outside', point: 'chest' }, { code: 'measurement_outside', point: 'height' }],
    })
    expect(!result.allowed && result.reasons[1]!.message).toBe("The rider's height of 183 cm is outside the body measures of the covered sizes (48: 170–176 cm, 50: 174–180 cm).")
  })

  it('PPE Regulation 2016/425 Annex III: refuses when the certificate does not allow made-to-measure units, or the style is not made to measure', () => {
    expect(codes(mtm([cover()], rider))).toEqual(['made_to_measure_not_allowed'])
    expect(codes(mtm([allowing], rider, { style: { ...style, mtmAllowed: false } }))).toEqual(['style_not_made_to_measure'])
  })

  it('refuses a missing or unreadable measurement, and sizes without body measures', () => {
    expect(certificateGate(mtm([allowing], { chest: rider.chest }))).toMatchObject({ allowed: false, reasons: [{ code: 'measurement_missing', point: 'height' }] })
    // The same length in another unit is compared; a unit that is no length is not.
    expect(codes(mtm([allowing], { ...rider, chest: { value: '1005', unit: 'mm' } }))).toEqual([])
    expect(codes(mtm([allowing], { ...rider, chest: { value: '1005', unit: 'kg' } }))).toEqual(['measurement_invalid'])
    expect(codes(mtm([allowing], { ...rider, chest: { value: 'about 100', unit: 'cm' } }))).toEqual(['measurement_invalid'])
    const bare: GateRequest = { style, colourwayId: BLACK, date: '2026-10-28', covers: [allowing], madeToMeasure: { measurements: rider, sizeMeasures: { '48': null, '50': null, '52': null } } }
    expect(codes(bare)).toEqual(['body_measures_missing'])
  })

  it('the usual measures of a man, which nobody of the maker looked at, answer nothing: neither covered nor outside', () => {
    const request = mtm([allowing], rider)
    if (!('madeToMeasure' in request) || !request.madeToMeasure) throw new Error('made to measure')
    const waiting = { ...request, madeToMeasure: { ...request.madeToMeasure, notLookedAt: ['50'] } }
    expect(certificateGate(request).allowed).toBe(true)
    expect(codes(waiting)).toEqual(['body_measures_not_looked_at'])
    expect(certificateGate(waiting)).toMatchObject({ reasons: [{ message: expect.stringContaining('50 say the usual measures for men: look at them first') }] })
    // A size the certificate does not cover is not asked.
    expect(certificateGate({ ...request, madeToMeasure: { ...request.madeToMeasure, notLookedAt: ['60'] } }).allowed).toBe(true)
  })

  it('still refuses an expired certificate on the made-to-measure route', () => {
    expect(codes(mtm([cover({ allowsMadeToMeasure: true }, { status: 'EXPIRED' })], rider))).toEqual(['certificate_expired'])
  })
})

describe('the one question of a garment (garmentRequest)', () => {
  const read = sized([cover({ sizes: ['48'], allowsMadeToMeasure: true })])
  it('made to measure is asked for that, never for the size its pattern starts from', () => {
    expect(certificateGate(garmentRequest(read, { colourwayId: BLACK, size: '52', madeToMeasure: true }))).toMatchObject({ allowed: true, route: 'MADE_TO_MEASURE' })
    expect(certificateGate(garmentRequest(read, { colourwayId: BLACK, size: '52', madeToMeasure: false }))).toMatchObject({ allowed: false, reasons: [{ code: 'size_not_covered' }] })
    const not = sized([cover()])
    expect(certificateGate(garmentRequest(not, { colourwayId: BLACK, size: '50', madeToMeasure: true }))).toMatchObject({ allowed: false, reasons: [{ code: 'made_to_measure_not_allowed' }] })
    expect(certificateGate(garmentRequest(not, { colourwayId: BLACK, size: '50', madeToMeasure: false })).allowed).toBe(true)
  })
  it('a record of measures is compared as far as it was taken: outside stops, not measured says nothing', () => {
    const read = sized([cover({ sizes: ['50'], allowsMadeToMeasure: true })])
    const asked = (measurements: Record<string, { value: string; unit: string }>) =>
      certificateGate(garmentRequest(read, { colourwayId: BLACK, size: '50', madeToMeasure: true, measures: { measurements, sizeMeasures: SIZE_MEASURES } }))
    expect(asked({ chest: { value: '100', unit: 'cm' } }).allowed).toBe(true)
    expect(asked({}).allowed).toBe(true)
    expect(asked({ sleeve: { value: '64', unit: 'cm' } }).allowed).toBe(true)
    expect(asked({ chest: { value: '120', unit: 'cm' } })).toMatchObject({ allowed: false, reasons: [{ code: 'measurement_outside', point: 'chest' }] })
  })
  it('a body that is known to be outside is outside, whatever its measure is called and in whatever unit; its words hold no number', () => {
    const read = sized([cover({ sizes: ['50'], allowsMadeToMeasure: true })])
    const asked = (measurements: Record<string, { value: string; unit: string }>, sizeMeasures: MeasuresOfSizes = SIZE_MEASURES) =>
      certificateGate(garmentRequest(read, { colourwayId: BLACK, size: '50', madeToMeasure: true, measures: { measurements, sizeMeasures } }))
    for (const name of ['chest', 'Chest', ' chest girth ', 'chest_girth', 'Chest-Circumference', 'Giro petto', 'torace', 'Chest (cm)', 'Giro petto [mm]']) {
      const refused = asked({ [name]: { value: '150', unit: 'cm' } })
      expect(refused, name).toMatchObject({ allowed: false, reasons: [{ code: 'measurement_outside', point: 'chest', message: 'The person\'s chest is outside what the certificate covers.' }] })
      expect(asked({ [name]: { value: '100', unit: 'cm' } }).allowed, name).toBe(true)
    }
    // The size list may have the other name; the same body in millimetres or inches fits, or does not.
    expect(asked({ chest: { value: '150', unit: 'cm' } }, { '50': { chest_girth: range('98', '102') } }).allowed).toBe(false)
    expect([asked({ chest: { value: '1000', unit: 'mm' } }), asked({ chest: { value: '39.4', unit: 'in' } }), asked({ chest: { value: '1500', unit: 'mm' } }), asked({ chest: { value: '59', unit: 'in' } })].map((answer) => answer.allowed)).toEqual([true, true, false, false])
    // Written twice, once outside: outside.
    expect(asked({ chest: { value: '100', unit: 'cm' }, 'Chest girth': { value: '150', unit: 'cm' } }).allowed).toBe(false)
  })
  it('says what was not compared: a place nobody measured, one that cannot be read, one the sizes name with one end only; and if a main one was', () => {
    const read = sized([cover({ sizes: ['50'], allowsMadeToMeasure: true })])
    const compared = (measurements: Record<string, { value: string; unit: string }>, more: { sizeMeasures?: MeasuresOfSizes; openRanges?: OpenOfSizes; notLookedAt?: readonly string[] } = {}, over: Partial<GateStyle> = {}) =>
      certificateGate(garmentRequest({ ...read, style: { ...style, ...over } }, { colourwayId: BLACK, size: '50', madeToMeasure: true, measures: { measurements, sizeMeasures: SIZE_MEASURES, ...more } }))
    const chest = { value: '100', unit: 'cm' }
    expect(compared({ chest, height: { value: '176', unit: 'cm' } })).toMatchObject({ outcome: 'covered', compared: { not: [], main: true } })
    expect(compared({ chest })).toMatchObject({ outcome: 'covered', compared: { not: ['height'], main: true } })
    expect(compared({ sleeve: { value: '64', unit: 'cm' } })).toMatchObject({ outcome: 'covered', compared: { not: ['chest', 'height'], main: false } })
    expect(compared({ chest: { value: '100', unit: 'shoe' }, height: { value: '176', unit: 'cm' } })).toMatchObject({ outcome: 'covered', compared: { not: ['chest'], main: false } })
    expect(compared({ chest, height: { value: '176', unit: 'cm' } }, { openRanges: { '50': { 'Waist girth': { min: '88', max: null, unit: 'cm' } } } })).toMatchObject({ compared: { not: ['waist'], main: true } })
    // A size the certificate does not name asks nothing.
    expect(compared({ chest, height: { value: '176', unit: 'cm' } }, { openRanges: { '52': { hip: { min: '100', max: null, unit: 'cm' } } } })).toMatchObject({ compared: { not: [], main: true } })
    expect(compared({ chest }, { sizeMeasures: { '50': null } })).toMatchObject({ outcome: 'covered', compared: { not: [], main: false } })
    // Sizes that nobody of the maker looked at cover nobody, whatever was taken.
    expect(compared({ chest }, { notLookedAt: ['50'] })).toMatchObject({ allowed: false, reasons: [{ code: 'body_measures_not_looked_at' }] })
    // No record, or a product without sizes: there is nothing to say of it.
    expect(certificateGate(garmentRequest(read, { colourwayId: BLACK, size: '50', madeToMeasure: true }))).not.toHaveProperty('compared')
    expect(compared({ chest }, {}, { sizes: [] })).not.toHaveProperty('compared')
    // Its product is not marked made to measure: that is its own check, with a record as without one.
    expect(compared({ chest }, {}, { mtmAllowed: false }).allowed).toBe(true)
  })
  it('a size with one end only: a body beyond the others is not known to be outside; one that every size leaves out is', () => {
    const read = sized([cover({ sizes: ['50', '52'], allowsMadeToMeasure: true })])
    const from = (min: string | null, max: string | null = null): OpenOfSizes => ({ '52': { chest: { min, max, unit: 'cm' } } })
    const asked = (chest: string, openRanges: OpenOfSizes, sizeMeasures: MeasuresOfSizes = { '50': { chest: range('98', '102') } }) =>
      certificateGate(garmentRequest(read, { colourwayId: BLACK, size: '50', madeToMeasure: true, measures: { measurements: { chest: { value: chest, unit: 'cm' } }, sizeMeasures, openRanges } }))
    // "50: 98 to 102, 52: from 102": 104 may be in 52, nobody wrote where it ends. 90 is in neither.
    expect(asked('104', from('102'))).toMatchObject({ outcome: 'covered', compared: { not: ['chest'], main: false } })
    expect(asked('100', from('102'))).toMatchObject({ outcome: 'covered', compared: { not: [], main: true } })
    expect(asked('90', from('102'))).toMatchObject({ allowed: false, reasons: [{ code: 'measurement_outside', point: 'chest', message: "The person's chest is outside what the certificate covers." }] })
    expect(asked('90', from(null, '104'))).toMatchObject({ outcome: 'covered', compared: { not: ['chest'], main: false } })
    expect(asked('110', from(null, '104')).allowed).toBe(false)
    // An end that cannot be read, or in a unit nobody knows, says nothing either.
    expect(asked('110', { '52': { chest: { min: 'big', max: null, unit: 'cm' } } })).toMatchObject({ outcome: 'covered', compared: { not: ['chest'] } })
    expect(asked('110', {}, { '50': { chest: range('98', '102') }, '52': { chest: { min: '102', max: '106', unit: 'hands' } } })).toMatchObject({ outcome: 'covered', compared: { not: ['chest'] } })
    // A question that has to be sure (a person asks the gate itself) is not answered with yes.
    const sure = { ...read, madeToMeasure: { measurements: { chest: { value: '104', unit: 'cm' } }, sizeMeasures: { '50': { chest: range('98', '102') } }, openRanges: from('102') } }
    expect(certificateGate(sure as GateRequest)).toMatchObject({ allowed: false, reasons: [{ code: 'measurement_invalid', point: 'chest' }] })
  })
  it('its colour, its day and the certificate itself are asked as ever', () => {
    const red = sized([cover({ colourwayIds: [RED], allowsMadeToMeasure: true })])
    expect(certificateGate(garmentRequest(red, { colourwayId: BLACK, size: '50', madeToMeasure: true }))).toMatchObject({ allowed: false, reasons: [{ code: 'colourway_not_covered' }] })
    expect(certificateGate(garmentRequest(red, { colourwayId: RED, size: '50', madeToMeasure: true })).allowed).toBe(true)
  })
})

describe('one place on the body, one code (pointCodeOf)', () => {
  it('the usual names of the measures around a body; a hand and a foot keep their own, because they have a length too; an unknown name stays itself', () => {
    expect(['Body height', 'Altezza', 'statura'].map(pointCodeOf)).toEqual(['height', 'height', 'height'])
    expect(['waist', 'Waist girth', 'giro vita', 'hips', 'Circonferenza fianchi'].map(pointCodeOf)).toEqual(['waist', 'waist', 'waist', 'hip', 'hip'])
    expect(['hand', 'hand_girth', 'Hand length', 'foot-length', 'sleeve', 'chest height', 'Ärmel'].map(pointCodeOf)).toEqual(['hand', 'hand_girth', 'hand_length', 'foot_length', 'sleeve', 'chest_height', 'armel'])
  })
})
