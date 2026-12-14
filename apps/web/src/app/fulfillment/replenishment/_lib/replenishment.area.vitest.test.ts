/**
 * replenishment area unit tests — the scaffold of P2-web.md §6 "Unit" (W0-T1, Lane S). The owning lane turns each todo into a
 * test next to its framework-free model (`_lib/` or `_<part>/<name>Model.ts`, Node) and deletes the todo. A todo left at the
 * final gate is a gap: name it in the READY line.
 */
import { describe, it } from 'vitest'

describe('replenishment area (P2 §6)', () => {
  it.todo('replParams + ?drawer= legacy key')
  it.todo('money format €100k–€999k (B fix)')
  it.todo('sort keeps order (no regroup)')
  it.todo('focus row = a visible row')
  it.todo('failed read ≠ "Nothing to reorder"')
  it.todo('default view applied')
  it.todo('bulk PO grouped by supplier NAME')
  it.todo('double-click → one draft')
})
