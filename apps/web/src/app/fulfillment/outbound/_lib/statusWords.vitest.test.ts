import { describe, expect, it } from 'vitest'
import {
  SHIPMENT_STATUSES, URGENCY_DEFS, dateTimeWords, shipByWords, shipmentStatusWords, stockWords, urgencyOfRow,
} from './statusWords'
import * as queueModel from '../_queue/queueModel'

describe('statusWords — ship-by', () => {
  it('urgencyOfRow: the API value → its bucket; unknown → No ship-by date', () => {
    expect(urgencyOfRow('OVERDUE')).toMatchObject({ id: 'overdue', label: 'Overdue', tone: 'danger' })
    expect(urgencyOfRow('TODAY')).toMatchObject({ label: 'Due today', tone: 'warning' })
    expect(urgencyOfRow('THIS_WEEK').label).toBe('This week')
    expect(urgencyOfRow('???').id).toBe('unknown')
    expect(URGENCY_DEFS.map((d) => d.api)).toEqual(['OVERDUE', 'TODAY', 'TOMORROW', 'THIS_WEEK', 'LATER', 'UNKNOWN'])
  })

  it('shipByWords: now, late, ahead; no date', () => {
    const now = new Date('2026-12-09T12:00:00.000Z').getTime()
    expect(shipByWords(null, now)).toBe('No date')
    expect(shipByWords('not a date', now)).toBe('No date')
    expect(shipByWords('2026-12-09T12:20:00.000Z', now)).toBe('now')
    expect(shipByWords('2026-12-09T07:00:00.000Z', now)).toBe('5h late')
    expect(shipByWords('2026-12-06T12:00:00.000Z', now)).toBe('3d late')
    expect(shipByWords('2026-12-09T18:00:00.000Z', now)).toBe('in 6h')
    expect(shipByWords('2026-12-12T12:00:00.000Z', now)).toBe('in 3d')
  })

  it('dateTimeWords: blank for no time', () => {
    expect(dateTimeWords(null)).toBe('')
    expect(dateTimeWords('2026-12-09T12:00:00.000Z')).toMatch(/9 Dec \d\d:\d\d$/)
  })
})

describe('statusWords — stock', () => {
  it('Ready; Short n from the server count, else from the lines; Not linked', () => {
    expect(stockWords({ stockState: 'READY', shortLines: [] })).toMatchObject({ tone: 'success', label: 'Ready' })
    expect(stockWords({ stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'GALE-M', need: 2, have: 0, reason: 'SHORT' }] }))
      .toEqual({ tone: 'warning', label: 'Short 2', detail: 'GALE-M: need 2, have 0' })
    expect(stockWords({ stockState: 'SHORT', shortLines: [{ sku: 'A', need: 3, have: 1, reason: 'SHORT' }] }).label).toBe('Short 2')
    expect(stockWords({ stockState: 'SHORT', shortUnits: 0, shortLines: [{ sku: 'X', need: 0, have: 0, reason: 'UNLINKED' }] }))
      .toMatchObject({ label: 'Not linked', detail: 'X: no product linked' })
  })

  it('names three short lines, then "+n more"', () => {
    const lines = ['A', 'B', 'C', 'D', 'E'].map((sku) => ({ sku, need: 1, have: 0, reason: 'SHORT' as const }))
    expect(stockWords({ stockState: 'SHORT', shortLines: lines }).detail).toBe('A: need 1, have 0 · B: need 1, have 0 · C: need 1, have 0 · +2 more')
  })
})

describe('statusWords — shipment status', () => {
  it('every ShipmentStatusFBM value has words and a tone', () => {
    expect(SHIPMENT_STATUSES).toEqual([
      'DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'RETURNED', 'ON_HOLD',
    ])
    expect(shipmentStatusWords('READY_TO_PICK')).toEqual({ label: 'Ready to pick', tone: 'info' })
    expect(shipmentStatusWords('LABEL_PRINTED')).toEqual({ label: 'Label printed', tone: 'warning' })
    expect(shipmentStatusWords('DELIVERED')).toEqual({ label: 'Delivered', tone: 'success' })
    expect(shipmentStatusWords('ON_HOLD')).toEqual({ label: 'On hold', tone: 'warning' })
    expect(shipmentStatusWords('RETURNED')).toEqual({ label: 'Returned', tone: 'danger' })
    expect(shipmentStatusWords('CANCELLED').tone).toBe('neutral')
  })

  it('an unknown status shows as itself in sentence case, neutral', () => {
    expect(shipmentStatusWords('LOST_IN_POST')).toEqual({ label: 'Lost in post', tone: 'neutral' })
    expect(shipmentStatusWords('')).toEqual({ label: 'Unknown', tone: 'neutral' })
  })
})

describe('statusWords — queueModel re-exports', () => {
  it('the queue imports the same functions', () => {
    expect(queueModel.urgencyOfRow).toBe(urgencyOfRow)
    expect(queueModel.URGENCY_DEFS).toBe(URGENCY_DEFS)
    expect(queueModel.shipByWords).toBe(shipByWords)
    expect(queueModel.stockWords).toBe(stockWords)
    expect(queueModel.dateTimeWords).toBe(dateTimeWords)
  })
})
