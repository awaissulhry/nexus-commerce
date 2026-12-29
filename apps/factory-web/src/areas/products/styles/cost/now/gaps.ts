import type { ComponentsView } from '@nexus/factory-domain/costing/sheet-components/contracts'
import { linesOfPart, minutesOf } from './model'

/**
 * What the cost of one piece does not know, by name, each with the page where it is written: "5 inputs missing" helps nobody. The same thing
 * of several departments or materials is one line. Pure.
 */
export interface CostGap {
  readonly key: string
  /** `stepMissing.<code>` of the cost sheets' words; NO_MINUTES: the route is there, and no step says how long it takes. */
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
  readonly department: (kind: string) => string
}

/** `steps`: how many steps the route has. */
export function costGaps(view: Pick<ComponentsView, 'missing' | 'lines'>, size: string, steps: number, names: GapNames): CostGap[] {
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
  // Nothing says how long it takes, nothing is paid by the piece or done outside: the work counts as nothing, and that is no cost.
  const free = minutesOf(view, size) === 0 && linesOfPart(view, size, 'work').every((line) => !(Number(line.cost) > 0)) && !view.lines.some((line) => line.category === 'SUBCONTRACT')
  if (steps > 0 && free && !groups.has('NO_ROUTING')) groups.set('NO_MINUTES', { code: 'NO_MINUTES', of: [], itemId: null })
  return [...groups].map(([key, group]) => ({ key, ...group, at: group.itemId === null && AT[group.code] === 'material' ? 'materials' : (AT[group.code] ?? null) }))
}
