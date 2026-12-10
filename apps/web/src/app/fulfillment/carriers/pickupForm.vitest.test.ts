/**
 * Pickup form (carrier drawer, Pickups tab): the carrier picker shows only when the Sendcloud account has more than one
 * pickup carrier; the province / phone fields show only when the chosen carrier needs them and the chosen warehouse
 * lacks them; what the API refused stays in a Banner in the form. Logic + a static render (no jsdom).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { carrierOptions, chosenCarrier, missingWarehouseFields, pickupBlocker, pickupRequestBody, type PickupCarrier, type PickupWarehouse } from './pickupForm'

vi.mock('@/lib/i18n/use-translations', () => ({ useTranslations: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {}, warning: () => {} } }) }))

const { PickupRequestForm } = await import('./CarrierConfigDrawer')

const BRT: PickupCarrier = { code: 'brt', name: 'BRT', contractId: 11, needsProvince: true, needsPhone: false }
const DHLX: PickupCarrier = { code: 'dhl_express', name: 'DHL Express', contractId: 12, needsProvince: false, needsPhone: true }
const WH: PickupWarehouse = { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, provinceCode: null, pickupPhone: null }
const draft = { warehouseId: 'test-wh', scheduledFor: '2026-12-15', notes: '', carrier: '', provinceCode: '', pickupPhone: '' }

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
  })

  it('blocks without a date or, with several carriers, without a choice; sends the carrier and contract', () => {
    expect(pickupBlocker([BRT], '', '')).toBe('Pick a date for the pickup.')
    expect(pickupBlocker([BRT, DHLX], '', '2026-12-15')).toBe('Choose the carrier for this pickup.')
    expect(pickupBlocker([BRT], '', '2026-12-15')).toBeNull()
    expect(pickupRequestBody(draft, BRT)).toMatchObject({ warehouseId: 'test-wh', isRecurring: false, carrierCode: 'brt', contractId: 11 })
    expect(pickupRequestBody(draft, null)).not.toHaveProperty('carrierCode')
  })
})

describe('pickup form render', () => {
  const render = (props: Partial<Parameters<typeof PickupRequestForm>[0]>) => renderToStaticMarkup(createElement(PickupRequestForm, {
    carriers: [BRT], carriersError: null, warehouses: [WH], draft, onDraft: () => {},
    missing: { provinceCode: false, pickupPhone: false }, formError: null, fieldErrors: {}, busy: false, onRequest: () => {}, onClose: () => {},
    ...props,
  }))

  it('no carrier picker with one carrier; a picker with two', () => {
    expect(render({})).not.toContain('Choose the carrier')
    expect(render({ carriers: [BRT, DHLX] })).toContain('Choose the carrier')
  })

  it('the province field when missing, with its field error; the refusal in a Banner', () => {
    const html = render({ missing: { provinceCode: true, pickupPhone: false }, fieldErrors: { provinceCode: '"X" is not a province code.' }, formError: 'BRT needs the province. Nothing was booked.' })
    expect(html).toContain('Province of TEST-WH')
    expect(html).toContain('is not a province code.')
    expect(html).not.toContain('Pickup phone of')
    expect(html).toContain('nds-banner danger')
    expect(html).toContain('BRT needs the province. Nothing was booked.')
  })

  it('says when the carriers could not be read', () => {
    expect(render({ carriers: [], carriersError: 'Could not read the Sendcloud contracts: HTTP 403' })).toContain('Could not read the Sendcloud contracts')
  })
})
