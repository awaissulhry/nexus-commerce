/**
 * Ticks in a table with parent and child rows (look/TABLE-RULES.md, rule 6) — pure, tested in Node.
 *
 * ONE truth: the set of child ids (products). A parent's box is only a picture of it: on when every child of it that may
 * be ticked is ticked. So a bulk action reads a set of products and can never take one twice, a parent ticked while it is
 * closed takes its children, and a child unticked under a ticked parent is really out.
 */

export interface TickNode {
  /** The row's id in the table. */
  id: string
  /** The products this row's box stands for: its children for a parent, itself for a child or single, none = no box. */
  leaves: readonly string[]
}

/** The rows whose box is on. */
export function tickedRows(ticked: ReadonlySet<string>, nodes: readonly TickNode[]): string[] {
  return nodes.filter(n => n.leaves.length > 0 && n.leaves.every(l => ticked.has(l))).map(n => n.id)
}

/**
 * The ticks after the person changed the boxes: `next` is the rows the table says are on now. Only what changed counts,
 * so products on another page or under a closed parent keep their tick.
 */
export function applyTicks(ticked: ReadonlySet<string>, nodes: readonly TickNode[], next: readonly string[]): Set<string> {
  const before = new Set(tickedRows(ticked, nodes))
  const now = new Set(next)
  const out = new Set(ticked)
  for (const n of nodes) if (before.has(n.id) && !now.has(n.id)) n.leaves.forEach(l => out.delete(l))
  for (const n of nodes) if (!before.has(n.id) && now.has(n.id)) n.leaves.forEach(l => out.add(l))
  return out
}

/** The ticks that still exist: a line that was drafted or left the list since is dropped. */
export function keepTicks(ticked: ReadonlySet<string>, possible: ReadonlySet<string>): ReadonlySet<string> {
  const kept = [...ticked].filter(id => possible.has(id))
  return kept.length === ticked.size ? ticked : new Set(kept)
}
