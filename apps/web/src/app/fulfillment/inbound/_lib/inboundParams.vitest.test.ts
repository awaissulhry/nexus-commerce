/** ISR v2 IN-1 — Inbound addresses: Arrivals state, old InboundWorkspace keys, the shipment window key, the API query. */
import { describe, expect, it } from 'vitest'
import { parseWindowParam, withWindow } from '../../_area/window/windowParam'
import {
  DEFAULT_ARRIVALS_PARAMS, SHIPMENT_WINDOW, arrivalsApiQuery, hasLegacyArrivalsKeys, parseArrivalsParams, parseShipmentTab,
  serializeArrivalsParams, stageOfStatuses,
} from './inboundParams'

describe('Arrivals address', () => {
  it('a plain visit is Expected, page 1, 50 rows, and writes back to nothing', () => {
    expect(parseArrivalsParams('')).toEqual(DEFAULT_ARRIVALS_PARAMS)
    expect(serializeArrivalsParams(DEFAULT_ARRIVALS_PARAMS)).toBe('')
  })

  it('round-trips every key and keeps the window keys', () => {
    const state = parseArrivalsParams('stage=receiving&late=1&q=gale&view=v1&warehouse=w1,w2&supplier=own&eta=late,today&type=SUPPLIER&page=2&pageSize=100&new=1')
    expect(state).toMatchObject({ stage: 'receiving', late: true, q: 'gale', warehouse: ['w1', 'w2'], supplier: ['own'], eta: ['late', 'today'], type: ['SUPPLIER'], page: 2, pageSize: 100, newInbound: true })
    const qs = serializeArrivalsParams(state, 'shipment=s1&tab=costs')
    expect(parseArrivalsParams(qs)).toEqual(state)
    expect(new URLSearchParams(qs).get('shipment')).toBe('s1')
  })

  it('bad values fall back: unknown stage, page size, eta and type', () => {
    expect(parseArrivalsParams('stage=nope&pageSize=7&eta=soon&type=ALL')).toMatchObject({ stage: 'expected', pageSize: 50, eta: [], type: [] })
  })

  it('reads the old InboundWorkspace keys and never writes them', () => {
    const old = 'search=PO-0412&deleted=true&delayed=true&status=IN_TRANSIT&sortBy=createdAt'
    expect(hasLegacyArrivalsKeys(old)).toBe(true)
    const state = parseArrivalsParams(old)
    expect(state).toMatchObject({ q: 'PO-0412', trash: true, late: true, stage: 'in-transit' })
    const qs = serializeArrivalsParams(state, old)
    expect(hasLegacyArrivalsKeys(qs)).toBe(false)
    expect(qs).not.toContain('sortBy')
  })

  it('old status lists map to the stage that holds them all; a mix is All', () => {
    expect(stageOfStatuses('DRAFT,SUBMITTED')).toBe('expected')
    expect(stageOfStatuses('ARRIVED,PARTIALLY_RECEIVED')).toBe('receiving')
    expect(stageOfStatuses('CLOSED')).toBe('done')
    expect(stageOfStatuses('SUBMITTED,CLOSED')).toBe('all')
    expect(stageOfStatuses('CANCELLED')).toBe('done')
    expect(stageOfStatuses('NOPE')).toBe('all')
  })
})

describe('the shipment window', () => {
  it('?shipment=&tab= opens it; the PO page\'s old ?shipmentId= is the same id', () => {
    expect(parseWindowParam(SHIPMENT_WINDOW, 'shipment=s1&tab=receipts')).toMatchObject({ id: 's1', tab: 'receipts' })
    expect(parseWindowParam(SHIPMENT_WINDOW, 'shipmentId=s9').legacy).toEqual({ key: 'shipmentId', value: 's9', resolve: 'rename' })
    expect(withWindow(SHIPMENT_WINDOW, 'shipmentId=s9&stage=done', 's9', undefined, 'lines')).toBe('stage=done&shipment=s9&tab=lines')
    expect(parseShipmentTab('FILES')).toBe('files')
    expect(parseShipmentTab('nope')).toBe('lines')
  })
})

describe('the Arrivals API query', () => {
  const q = (search: string) => Object.fromEntries(new URLSearchParams(arrivalsApiQuery(parseArrivalsParams(search))))

  it('a stage sends its statuses; All sends none', () => {
    expect(q('')).toMatchObject({ status: 'DRAFT,SUBMITTED', page: '1', pageSize: '50' })
    expect(q('stage=receiving').status).toBe('ARRIVED,RECEIVING,PARTIALLY_RECEIVED')
    expect(q('stage=all').status).toBeUndefined()
    expect(q('stage=done')).toMatchObject({ status: 'RECEIVED,RECONCILED,CLOSED,CANCELLED', doneDays: '30' })
    expect(q('stage=all').doneDays).toBeUndefined()
  })

  it('Late = eta=late on the on-the-way stages (the strip\'s number), whatever eta parts were picked', () => {
    expect(q('stage=all&late=1&eta=today')).toMatchObject({ status: 'DRAFT,SUBMITTED,IN_TRANSIT', eta: 'late' })
    expect(q('stage=in-transit&late=1')).toMatchObject({ status: 'IN_TRANSIT', eta: 'late' })
    expect(q('stage=receiving&late=1')).toMatchObject({ status: 'DRAFT,SUBMITTED,IN_TRANSIT', eta: 'late' })
  })

  it('X07: ?urgent=1 is the Urgent chip (urgent=1 to the API); sort=urgent asks the server\'s urgent order', () => {
    const st = parseArrivalsParams('urgent=1&sort=urgent')
    expect([st.urgent, st.sort]).toEqual([true, 'urgent'])
    expect(serializeArrivalsParams(st)).toBe('sort=urgent&urgent=1')
    expect(q('urgent=1&sort=urgent')).toMatchObject({ urgent: '1', sortBy: 'urgent' })
    expect(q('').urgent).toBeUndefined()
    expect(q('').sortBy).toBe('expectedAt')
    expect(parseArrivalsParams('urgent=0').urgent).toBe(false)
  })

  it('filters map to the API names (IB-3)', () => {
    expect(q('stage=all&trash=1&q=gale&warehouse=w1&supplier=own,s2&eta=week&type=FBA')).toMatchObject({
      deleted: 'true', search: 'gale', warehouseId: 'w1', supplierId: 'own,s2', eta: 'week', type: 'FBA',
    })
  })
})
