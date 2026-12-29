/**
 * Outbound T1 (G14, N5) — the one Shipment status transition table: allowed and refused moves, terminal states, the
 * print-label refusal for a shipment that already has a label, and the conditional write (a row another writer moved
 * is refused, never forced).
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

import {
  SHIPMENT_STATES,
  SHIPMENT_TRANSITIONS,
  ShipmentStateError,
  assertTransition,
  canTransition,
  fromStatesFor,
  moveShipment,
  printLabelRefusal,
} from './shipment-state.js'

describe('shipment state table', () => {
  it('names every state once, and every target is a known state', () => {
    expect(Object.keys(SHIPMENT_TRANSITIONS).sort()).toEqual([...SHIPMENT_STATES].sort())
    for (const targets of Object.values(SHIPMENT_TRANSITIONS)) {
      for (const to of targets) expect(SHIPMENT_STATES).toContain(to)
    }
  })

  it('allows the moves of the outbound flow', () => {
    for (const [from, to] of [
      ['DRAFT', 'READY_TO_PICK'], ['DRAFT', 'PICKED'], ['READY_TO_PICK', 'PICKED'], ['PICKED', 'PICKED'],
      ['PICKED', 'PACKED'], ['PACKED', 'PACKED'], ['PACKED', 'LABEL_PRINTED'], ['DRAFT', 'LABEL_PRINTED'],
      ['DRAFT', 'ON_HOLD'], ['ON_HOLD', 'ON_HOLD'], ['ON_HOLD', 'DRAFT'], ['ON_HOLD', 'CANCELLED'], ['PACKED', 'CANCELLED'],
      ['LABEL_PRINTED', 'PACKED'], ['LABEL_PRINTED', 'DRAFT'], ['LABEL_PRINTED', 'SHIPPED'], ['LABEL_PRINTED', 'CANCELLED'],
      ['SHIPPED', 'IN_TRANSIT'], ['SHIPPED', 'DELIVERED'], ['IN_TRANSIT', 'DELIVERED'], ['DELIVERED', 'RETURNED'],
    ]) expect(canTransition(from, to), `${from} → ${to}`).toBe(true)
  })

  it('refuses moves that undo a label or a ship (G14), skip the hold release, or go backwards', () => {
    for (const [from, to] of [
      ['SHIPPED', 'PICKED'], ['LABEL_PRINTED', 'PICKED'], ['IN_TRANSIT', 'PICKED'], ['DELIVERED', 'PICKED'],
      ['LABEL_PRINTED', 'LABEL_PRINTED'], ['LABEL_PRINTED', 'ON_HOLD'], ['ON_HOLD', 'LABEL_PRINTED'], ['ON_HOLD', 'PACKED'],
      ['ON_HOLD', 'PICKED'], ['PACKED', 'PICKED'], ['PACKED', 'DRAFT'], ['SHIPPED', 'LABEL_PRINTED'], ['SHIPPED', 'CANCELLED'],
      ['DELIVERED', 'IN_TRANSIT'], ['IN_TRANSIT', 'SHIPPED'], ['DRAFT', 'SHIPPED'], ['UNKNOWN', 'DRAFT'], ['DRAFT', 'UNKNOWN'],
    ]) expect(canTransition(from, to), `${from} → ${to}`).toBe(false)
  })

  it('CANCELLED and RETURNED are terminal', () => {
    for (const to of SHIPMENT_STATES) {
      expect(canTransition('CANCELLED', to)).toBe(false)
      expect(canTransition('RETURNED', to)).toBe(false)
    }
  })

  it('fromStatesFor lists who may reach a state', () => {
    expect(fromStatesFor('PICKED').sort()).toEqual(['DRAFT', 'PICKED', 'READY_TO_PICK'])
    expect(fromStatesFor('LABEL_PRINTED').sort()).toEqual(['DRAFT', 'PACKED', 'PICKED', 'READY_TO_PICK'])
    expect(fromStatesFor('DRAFT').sort()).toEqual(['LABEL_PRINTED', 'ON_HOLD'])
  })

  it('assertTransition throws a SHIPMENT_STATE error with from and to', () => {
    expect(() => assertTransition('DRAFT', 'PICKED')).not.toThrow()
    try {
      assertTransition('SHIPPED', 'PICKED')
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(ShipmentStateError)
      expect((e as ShipmentStateError).refusal).toMatchObject({ code: 'SHIPMENT_STATE', from: 'SHIPPED', to: 'PICKED' })
    }
  })
})

describe('print-label refusal (N5)', () => {
  it('lets an unlabelled DRAFT…PACKED shipment through', () => {
    for (const status of ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']) {
      expect(printLabelRefusal({ status, labelUrl: null, sendcloudParcelId: null })).toBeNull()
    }
  })

  it('refuses a shipment that already has a label: a second click never buys a second label', () => {
    expect(printLabelRefusal({ status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/1.pdf', sendcloudParcelId: '1' }))
      .toMatchObject({ code: 'SHIPMENT_STATE', from: 'LABEL_PRINTED', to: 'LABEL_PRINTED' })
    expect(printLabelRefusal({ status: 'LABEL_PRINTED', labelUrl: null, sendcloudParcelId: null })).not.toBeNull() // MANUAL
    expect(printLabelRefusal({ status: 'PACKED', labelUrl: null, sendcloudParcelId: '7001' })).not.toBeNull()
    expect(printLabelRefusal({ status: 'DRAFT', labelUrl: 'data:application/pdf;base64,AA==', sendcloudParcelId: null })).not.toBeNull()
  })

  it('refuses ON_HOLD, shipped and terminal shipments', () => {
    for (const status of ['ON_HOLD', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'RETURNED']) {
      expect(printLabelRefusal({ status, labelUrl: null, sendcloudParcelId: null }), status).not.toBeNull()
    }
  })
})

describe('moveShipment — the conditional write', () => {
  const fakeClient = (count: number) => {
    const updateMany = vi.fn(async (_args: any) => ({ count }))
    const findUnique = vi.fn(async ({ where }: any) => ({ id: where.id, status: 'PICKED' }))
    return { client: { shipment: { updateMany, findUnique } }, updateMany, findUnique }
  }

  it('writes only where the row is still in the status read, and returns the row', async () => {
    const { client, updateMany } = fakeClient(1)
    const result = await moveShipment({ id: 'test-shp-1', from: 'DRAFT', to: 'PICKED', data: { pickedBy: 'tester' }, client })
    expect(result).toEqual({ ok: true, row: { id: 'test-shp-1', status: 'PICKED' } })
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'test-shp-1', status: 'DRAFT' }, data: { pickedBy: 'tester', status: 'PICKED' } })
  })

  it('B1 — a move to ON_HOLD or CANCELLED takes the shipment out of its pick batch; other moves leave it there', async () => {
    const { client, updateMany } = fakeClient(1)
    await moveShipment({ id: 'test-shp-4', from: 'DRAFT', to: 'ON_HOLD', data: { heldReason: 'test' }, client })
    expect(updateMany).toHaveBeenLastCalledWith({ where: { id: 'test-shp-4', status: 'DRAFT', labelAttemptId: null }, data: { heldReason: 'test', pickBatchId: null, status: 'ON_HOLD' } })
    await moveShipment({ id: 'test-shp-4', from: 'READY_TO_PICK', to: 'CANCELLED', client })
    expect(updateMany).toHaveBeenLastCalledWith({ where: { id: 'test-shp-4', status: 'READY_TO_PICK' }, data: { pickBatchId: null, status: 'CANCELLED' } })
    await moveShipment({ id: 'test-shp-4', from: 'PICKED', to: 'PACKED', client })
    expect(updateMany.mock.lastCall![0].data).not.toHaveProperty('pickBatchId')
  })

  it('refuses an illegal move without writing', async () => {
    const { client, updateMany } = fakeClient(1)
    const result = await moveShipment({ id: 'test-shp-2', from: 'SHIPPED', to: 'PICKED', client })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'SHIPMENT_STATE', from: 'SHIPPED', to: 'PICKED' } })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('refuses when another writer moved the row first (count 0)', async () => {
    const { client, findUnique } = fakeClient(0)
    const result = await moveShipment({ id: 'test-shp-3', from: 'PACKED', to: 'LABEL_PRINTED', where: { labelUrl: null }, client })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'SHIPMENT_STATE', from: 'PACKED', to: 'LABEL_PRINTED' } })
    expect(findUnique).not.toHaveBeenCalled()
  })
})
