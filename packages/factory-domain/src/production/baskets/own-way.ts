/**
 * THE WAY OF ONE ORDER ON THE FLOOR. A work order carries its product's steps, and no order may change them; so when Print makes the baskets,
 * each basket gets the way of its own line as its own route (route.ts): the steps its way leaves out are skipped, the steps its way has more are
 * added AT THEIR PLACE. Pure: which steps, and what cannot be done.
 *
 *   what counts       the departments, in order: several steps of one department one after the other go together
 *   the last step     never left out (every basket ends there): a way that ends somewhere else keeps it as its last step (LAST_STAYS)
 *   a workshop's step has no department, so no way can name it: it stays where the product has it
 *   the same twice    a way that comes to one department twice keeps the first (TWICE); the floor knows one stop for each
 */

/** A scanned step of the work order, in route order; `departmentId` null: done by a workshop outside. */
export interface ProductStep {
  readonly id: string
  readonly seq: number
  readonly departmentId: string | null
}

/** A step of the line's own way: its department and the library's operation it is worked with. */
export interface WayStep {
  readonly departmentId: string
  readonly operationId: string
}

export interface OwnWay {
  readonly skip: readonly string[]
  /** `after` / `before`: the places (seq) it stands between; the caller gives it a free number in there. */
  readonly add: readonly { readonly departmentId: string; readonly operationId: string; readonly after: number; readonly before: number }[]
  readonly limits: readonly { readonly code: 'LAST_STAYS' | 'TWICE'; readonly departmentId: string }[]
}

export const SAME_WAY: OwnWay = Object.freeze({ skip: [], add: [], limits: [] })

interface Run {
  readonly departmentId: string | null
  readonly steps: ProductStep[]
}

export function ownWayOf(steps: readonly ProductStep[], way: readonly WayStep[]): OwnWay {
  if (steps.length === 0 || way.length === 0) return SAME_WAY
  const runs: Run[] = []
  for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
    const run = runs.at(-1)
    if (run && run.departmentId === step.departmentId && step.departmentId !== null) run.steps.push(step)
    else runs.push({ departmentId: step.departmentId, steps: [step] })
  }
  const last = runs.at(-1)!
  const limits: OwnWay['limits'][number][] = []
  const seen = new Set<string>()
  const wanted: WayStep[] = []
  for (const step of way) {
    if (seen.has(step.departmentId)) {
      if (!limits.some((limit) => limit.departmentId === step.departmentId)) limits.push({ code: 'TWICE', departmentId: step.departmentId })
      continue
    }
    seen.add(step.departmentId)
    wanted.push(step)
  }
  if (last.departmentId !== null) {
    if (wanted.at(-1)?.departmentId !== last.departmentId) limits.push({ code: 'LAST_STAYS', departmentId: last.departmentId })
    // The last step ends every way: where it stands earlier in this one, it is not walked to twice.
    const at = wanted.findIndex((step) => step.departmentId === last.departmentId)
    if (at >= 0) wanted.splice(at, 1)
  }
  const inner = runs.slice(0, -1)
  const kept = longestCommon(inner, wanted)
  const skip = inner.filter((run) => run.departmentId !== null && !kept.has(run)).flatMap((run) => run.steps.map((step) => step.id))
  // Each added step stands after the step before it in the way and before the next one the product has.
  const add: OwnWay['add'][number][] = []
  const runOf = new Map([...kept].map((run) => [run.departmentId!, run]))
  let after = 0
  wanted.forEach((step, index) => {
    const own = runOf.get(step.departmentId)
    if (own) {
      after = own.steps.at(-1)!.seq
      return
    }
    const next = wanted.slice(index + 1).map((later) => runOf.get(later.departmentId)).find((run) => run !== undefined) ?? last
    add.push({ departmentId: step.departmentId, operationId: step.operationId, after, before: next.steps[0]!.seq })
  })
  return { skip, add, limits }
}

/** The runs the product and the way have in the same order, as many as possible (the longest common sequence). */
function longestCommon(runs: readonly Run[], way: readonly WayStep[]): ReadonlySet<Run> {
  const length = Array.from({ length: runs.length + 1 }, () => new Array<number>(way.length + 1).fill(0))
  for (let i = runs.length - 1; i >= 0; i--) {
    for (let j = way.length - 1; j >= 0; j--) length[i]![j] = runs[i]!.departmentId === way[j]!.departmentId ? length[i + 1]![j + 1]! + 1 : Math.max(length[i + 1]![j]!, length[i]![j + 1]!)
  }
  const out = new Set<Run>()
  for (let i = 0, j = 0; i < runs.length && j < way.length; ) {
    if (runs[i]!.departmentId === way[j]!.departmentId) {
      out.add(runs[i]!)
      i++
      j++
    } else if (length[i + 1]![j]! >= length[i]![j + 1]!) i++
    else j++
  }
  return out
}

/** A free place between two others, in the numbers a work order counts with; null: no room (the step then goes just before the last one). */
export function freePlace(after: number, before: number, taken: ReadonlySet<number>): number | null {
  for (let seq = after + 1; seq < before; seq++) if (!taken.has(seq)) return seq
  return null
}
