/**
 * inbound area unit tests — the scaffold of P2-web.md §6 "Unit" (W0-T1, Lane S). The owning lane turns each todo into a
 * test next to its framework-free model (`_lib/` or `_<part>/<name>Model.ts`, Node) and deletes the todo. A todo left at the
 * final gate is a gap: name it in the READY line.
 */
import { describe, it } from 'vitest'

describe('inbound area (P2 §6)', () => {
  it.todo('inboundParams: stage, late, trash, shipmentId, deleted (and the legacy keys)')
  it.todo('receive model: a 409 retries with the new numbers, never books blind')
  it.todo('receive model: one idempotency key per tap')
  it.todo('receive model: over-receipt is said and held')
  it.todo('receive model: close short sums (expected = received + short)')
  it.todo('BucketSplit sums: good + hold + failed + scrap = counted')
  it.todo('QC buckets: release units = held + failed (B2)')
  it.todo('problem status words: Open = New + Acknowledged (RULINGS L2)')
  it.todo('discrepancy sign follows the schema (B4)')
  it.todo('FX: unit cost "to EUR" at the PO rate (B5)')
})
