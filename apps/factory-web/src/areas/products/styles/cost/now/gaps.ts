import type { ComponentsView } from '@nexus/factory-domain/costing/sheet-components/contracts'
import { linesOfPart } from './model'

/**
 * What the cost of one piece does not know, by name, each with the page where it is written: "5 inputs missing" helps nobody. The same thing
 * of several departments or materials is one line. Pure.
 */
export interface CostGap {
  readonly key: string
  /** `stepMissing.<code>` of the cost sheets' words; NO_MINUTES: departments of the route that do not say how long they take. */
  readonly code: string
  /** The materials, departments or sizes it is about, named. */
  readonly of: readonly string[]
  readonly at: 'material' | 'materials' | 'route' | null
  /** at `material`: the one it is about. */
  readonly itemId: string | null
}

const AT: Readonly<Record<string, CostGap['at']>> = {
  NO_BOM: 'materials',
  BOM_QUANTITY: 'materials',
  MATERIAL_UNIT: 'materials',
  MATERIAL_PRICE: 'material',
  MATERIAL_CURRENCY: 'material',
  NO_ROUTING: 'route',
  NO_MINUTES: 'route',
}

export interface GapNames {
  readonly material: (itemId: string) => string | null
  /** A kind of work: what a minute costs goes by it. */
  readonly department: (kind: string) => string
  /** The step's own department: one kind of work has several (pattern and cutting). Null: none of ours is named. */
  readonly step: (stepId: string) => string | null
}

/** A step of the route, as the record reads it. */
export interface GapStep {
  readonly id: string
  readonly workCentreKind: string
  readonly standardMinutes: string
  /** Done outside, for a fee: no minutes of ours. */
  readonly subcontract: unknown
}

export function costGaps(view: Pick<ComponentsView, 'missing' | 'lines'>, size: string, route: readonly GapStep[], names: GapNames): CostGap[] {
  const groups = new Map<string, { code: string; of: string[]; itemId: string | null }>()
  for (const entry of view.missing) {
    if (entry.size !== null && entry.size !== size) continue
    const at = AT[entry.code] ?? null
    // Each material has a page of its own; the rest is one line for each kind of thing.
    const key = at === 'material' && entry.itemId ? `${entry.code}:${entry.itemId}` : entry.code
    const group = groups.get(key) ?? { code: entry.code, of: [], itemId: at === 'material' ? entry.itemId : null }
    const name = entry.itemId ? names.material(entry.itemId) : entry.workCentreKind ? names.department(entry.workCentreKind) : null
    if (name && !group.of.includes(name)) group.of.push(name)
    groups.set(key, group)
  }
  // A step of the house without a minute counts as nothing, and the cost looks complete. The route is asked, not the cost's lines: while an hour has
  // no price there is no line of work at all, also for minutes that are typed. A size may have its own minutes; who is paid by the piece needs none.
  const work = linesOfPart(view, size, 'work')
  const byPiece = new Set(work.filter((line) => line.source === 'PIECE_RATE').map((line) => line.workCentreKind))
  const timed = new Set(work.filter((line) => Number(line.quantity) > 0).map((line) => line.sourceRecordId))
  const silent = route.filter((step) => !(Number(step.standardMinutes) > 0) && !step.subcontract && !timed.has(step.id) && !byPiece.has(step.workCentreKind as never))
  if (silent.length > 0) groups.set('NO_MINUTES', { code: 'NO_MINUTES', of: [...new Set(silent.map((step) => names.step(step.id) ?? names.department(step.workCentreKind)))], itemId: null })
  return [...groups].map(([key, group]) => ({ key, ...group, at: group.itemId === null && AT[group.code] === 'material' ? 'materials' : (AT[group.code] ?? null) }))
}
