/**
 * The Book a pickup form (carrier window › Pickups, board O31bCarrierPickups): Once or Every week with the days as the
 * API's bitmap, the From/To window, the carrier picker only when the Sendcloud account has more than one pickup carrier,
 * the province / phone fields only when the chosen carrier needs them and the chosen warehouse lacks them, and what the
 * API refused in a Banner in the form. Logic + a static render (no jsdom).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BookPickupForm, type BookPickupFormProps } from './BookPickupForm'
import {
  bookKeepsKey, bookOutcome, bookedNotice, carrierOptions, chosenCarrier, dayBit, daysBitmap, daysFromBitmap, daysWords, emptyDraft, missingWarehouseFields,
  pickupBlocker, pickupRequestBody, startWarehouse, today, tomorrow, warehousePatch, type PickupCarrier, type PickupDraft, type PickupWarehouse,
} from './pickupForm'

const BRT: PickupCarrier = { code: 'brt', name: 'BRT', contractId: 11, needsProvince: true, needsPhone: false }
const DHLX: PickupCarrier = { code: 'dhl_express', name: 'DHL Express', contractId: 12, needsProvince: false, needsPhone: true }
const WH: PickupWarehouse = { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, provinceCode: null, pickupPhone: null }
const NOW = new Date(2026, 11, 11, 10, 0).getTime()
const once: PickupDraft = { ...emptyDraft(NOW, 'test-wh'), recurring: false, scheduledFor: '2026-12-15' }
const weekly: PickupDraft = emptyDraft(NOW, 'test-wh')

describe('days', () => {
  it('are the pickup job\'s bitmap: Mon=1 … Sun=64', () => {
    expect(dayBit('Mon')).toBe(1)
    expect(dayBit('Fri')).toBe(16)
    expect(dayBit('Sun')).toBe(64)
    expect(daysBitmap(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])).toBe(31)
    expect(daysFromBitmap(65)).toEqual(['Mon', 'Sun'])
    expect(daysFromBitmap(null)).toEqual([])
  })

  it('say a run of three or more as a range', () => {
    expect(daysWords(31)).toBe('Mon–Fri')
    expect(daysWords(1 | 4 | 16)).toBe('Mon, Wed, Fri')
    expect(daysWords(32 | 64)).toBe('Sat, Sun')
    expect(daysWords(127)).toBe('Mon–Sun')
    expect(daysWords(1 | 2 | 4 | 32)).toBe('Mon–Wed, Sat')
    expect(daysWords(0)).toBe('no day')
  })
})

describe('the draft', () => {
  it('starts as the board: every week Mon–Fri 16:00–18:00, the date tomorrow, the default warehouse', () => {
    expect(weekly).toMatchObject({ recurring: true, days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], windowStart: '16:00', windowEnd: '18:00', scheduledFor: '2026-12-12' })
    expect(tomorrow(new Date(2026, 11, 31, 23, 0).getTime())).toBe('2027-01-01')
    // The Date field's first day: today, in the screen's time (23:30 is still today, not UTC's tomorrow).
    expect(today(new Date(2026, 11, 31, 23, 30).getTime())).toBe('2026-12-31')
    expect(startWarehouse([{ ...WH, id: 'a', isDefault: false }, WH])).toBe('test-wh')
    expect(startWarehouse([])).toBe('')
  })
})

describe('pickup form logic', () => {
  it('one carrier: no picker, it is the carrier; several: a picker and none chosen until picked', () => {
    expect(carrierOptions([BRT])).toEqual([])
    expect(chosenCarrier([BRT], '')).toBe(BRT)
    expect(carrierOptions([BRT, DHLX]).map((o) => o.label)).toEqual(['BRT', 'DHL Express'])
    expect(chosenCarrier([BRT, DHLX], '')).toBeNull()
    expect(chosenCarrier([BRT, DHLX], 'dhl_express:12')).toBe(DHLX)
    expect(carrierOptions([BRT, { ...BRT, contractId: 13 }]).map((o) => o.label)).toEqual(['BRT · contract 11', 'BRT · contract 13'])
  })

  it('asks for the province / phone only when the carrier needs it and the warehouse lacks it', () => {
    expect(missingWarehouseFields(BRT, WH)).toEqual({ provinceCode: true, pickupPhone: false })
    expect(missingWarehouseFields(DHLX, WH)).toEqual({ provinceCode: false, pickupPhone: true })
    expect(missingWarehouseFields(BRT, { ...WH, provinceCode: 'IT-RN' })).toEqual({ provinceCode: false, pickupPhone: false })
    expect(missingWarehouseFields(null, WH)).toEqual({ provinceCode: false, pickupPhone: false })
    expect(warehousePatch({ ...once, provinceCode: ' IT-RN ' }, { provinceCode: true, pickupPhone: false })).toEqual({ provinceCode: 'IT-RN' })
    expect(warehousePatch({ ...once, provinceCode: 'IT-RN' }, { provinceCode: false, pickupPhone: false })).toBeNull()
  })

  it('blocks: a weekly pickup without a day, a one-time one without a date, From after To, several carriers and none chosen', () => {
    expect(pickupBlocker([BRT], { ...weekly, days: [] })).toBe('Pick at least one day.')
    expect(pickupBlocker([BRT], { ...once, scheduledFor: '' })).toBe('Pick a date for the pickup.')
    expect(pickupBlocker([BRT], { ...once, windowStart: '18:00', windowEnd: '16:00' })).toBe('From must be before To.')
    expect(pickupBlocker([BRT, DHLX], once)).toBe('Choose the carrier for this pickup.')
    expect(pickupBlocker([BRT], once)).toBeNull()
    expect(pickupBlocker([BRT], weekly)).toBeNull()
    // A weekly pickup needs no date; a one-time one no day.
    expect(pickupBlocker([BRT], { ...weekly, scheduledFor: '' })).toBeNull()
    expect(pickupBlocker([BRT], { ...once, days: [] })).toBeNull()
  })

  it('sends a one-time pickup with its date, a weekly one with its days bitmap, both with the window and the carrier', () => {
    expect(pickupRequestBody(once, BRT)).toEqual({
      warehouseId: 'test-wh', isRecurring: false, daysOfWeek: null, scheduledFor: new Date('2026-12-15').toISOString(),
      windowStart: '16:00', windowEnd: '18:00', notes: null, carrierCode: 'brt', contractId: 11,
    })
    expect(pickupRequestBody({ ...weekly, days: ['Mon', 'Wed'], notes: ' gate 2 ' }, BRT)).toMatchObject({
      isRecurring: true, daysOfWeek: 5, scheduledFor: null, notes: 'gate 2',
    })
    expect(pickupRequestBody({ ...once, windowStart: '', windowEnd: '', warehouseId: '' }, null)).toMatchObject({ warehouseId: null, windowStart: null, windowEnd: null })
    expect(pickupRequestBody(once, null)).not.toHaveProperty('carrierCode')
  })

  it('says what was booked, with Sendcloud\'s id and its warnings', () => {
    expect(bookedNotice(true, { pickup: {} })).toMatchObject({ tone: 'success', title: 'Weekly pickup saved' })
    expect(bookedNotice(false, { pickup: { externalRef: 'SC-PU-1' } })).toMatchObject({ tone: 'success', title: 'Pickup booked with Sendcloud', description: 'Sendcloud confirmed it · SC-PU-1.' })
    const warned = bookedNotice(false, { pickup: { externalRef: 'SC-PU-1' }, warnings: ['Book 2 working days ahead.'] })
    expect(warned.tone).toBe('warning')
    expect(warned.description).toContain('Book 2 working days ahead.')
  })
})

describe('what a Book pickup answer means (no double booking)', () => {
  const REUSED = { error: 'This Idempotency-Key was already used for a different request.' }
  const RUNNING = { error: 'The same request is still running. Wait a moment.' }

  it('any 5xx is an unknown outcome and keeps the key — never "not booked"', () => {
    expect(bookOutcome(502, { error: 'Sendcloud did not answer: reset.', outcomeUnknown: true })).toBe('unknown')
    expect(bookOutcome(500, { error: 'Prisma failed' })).toBe('unknown')
    expect(bookOutcome(500, null)).toBe('unknown')
    expect(bookOutcome(503, null)).toBe('unknown')
    expect(bookOutcome(409, RUNNING)).toBe('unknown')
    expect(bookKeepsKey(bookOutcome(500, { error: 'Prisma failed' }))).toBe(true)
  })

  it('2xx is booked (also pickup: null), 422 reused, other 4xx refused; only unknown keeps the key', () => {
    expect(bookOutcome(200, { ok: true, pickup: { externalRef: 'SC-1' } })).toBe('booked')
    expect(bookOutcome(200, { ok: true, pickup: null, externalRef: 'SC-2' })).toBe('booked')
    expect(bookOutcome(422, REUSED)).toBe('reused')
    expect(bookOutcome(400, { error: 'Sendcloud did not book it: x. Nothing was booked.' })).toBe('refused')
    for (const o of ['booked', 'reused', 'refused'] as const) expect(bookKeepsKey(o)).toBe(false)
  })

  it('Sendcloud booked it but Nexus kept no row: said honestly, never "booked" in green', () => {
    const n = bookedNotice(false, { pickup: null, externalRef: 'SC-PU-9', warnings: ['Sendcloud booked it (SC-PU-9) but Nexus could not save the row: down.'] })
    expect(n).toMatchObject({ tone: 'warning', title: 'Booked with Sendcloud, not saved in Nexus' })
    expect(n.description).toContain('SC-PU-9')
    expect(n.description).toContain('could not save the row')
    expect(n.description).toContain('Do not book it again.')
  })
})

describe('pickup form render', () => {
  const render = (props: Partial<BookPickupFormProps>) => renderToStaticMarkup(createElement(BookPickupForm, {
    carriers: [BRT], carriersError: null, warehouses: [WH], draft: once, onDraft: () => {},
    formError: null, fieldErrors: {}, frozen: null,
    ...props,
  }))

  it('Once shows the date and no days; Every week shows the seven days and no date', () => {
    const o = render({})
    expect(o).toContain('Date')
    expect(o).not.toContain('>Thu<')
    const w = render({ draft: weekly })
    for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) expect(w).toContain(`>${d}<`)
    expect(w).toContain('The daily job books it with Sendcloud each morning of these days')
    expect(w).toContain('From')
    expect(w).toContain('To')
  })

  it('no carrier picker with one carrier; a picker with two', () => {
    expect(render({ draft: { ...once, warehouseId: '' } })).not.toContain('Choose the carrier')
    expect(render({ carriers: [BRT, DHLX] })).toContain('Choose the carrier')
  })

  it('the province field when the carrier needs it and the warehouse lacks it, with its field error; the refusal in a Banner', () => {
    const html = render({ fieldErrors: { provinceCode: '"X" is not a province code.' }, formError: 'BRT needs the province. Nothing was booked.' })
    expect(html).toContain('Province of TEST-WH')
    expect(html).toContain('is not a province code.')
    expect(html).not.toContain('Pickup phone of')
    expect(html).toContain('nds-banner danger')
    expect(html).toContain('BRT needs the province. Nothing was booked.')
    expect(render({ warehouses: [{ ...WH, provinceCode: 'IT-RN' }] })).not.toContain('Province of')
  })

  it('says when the carriers could not be read, and why the form is frozen', () => {
    expect(render({ carriers: [], carriersError: 'Could not read the Sendcloud contracts: HTTP 403' })).toContain('Could not read the Sendcloud contracts')
    expect(render({ frozen: 'The last Book pickup may have run.' })).toContain('The last Book pickup may have run.')
  })
})
