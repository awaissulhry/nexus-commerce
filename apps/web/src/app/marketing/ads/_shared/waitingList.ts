/**
 * What a list of waiting questions shows after an answer. One place for every page that has such a list: Bids, Budgets, Placements, Keyword
 * harvest, one campaign, one portfolio. A page keeps no lines of its own beside it (`waitingList.vitest.test.ts` reads the source).
 *
 *   refused, it moved   the line stands there with the numbers and the stamp of the answer, so the next yes sends exactly these. It loses
 *                       its tick and what was typed for it. The numbers of the answer win over the reading they came after, always; over a
 *                       later reading only while that one says the same value of now (a rule writes its new number down earlier).
 *   refused, it is gone it stays in its place and says so, without a yes.
 *   answered            it stays in its place, with its answer and its "Stop", also when the list is read again.
 * Pure.
 */
interface Line { id: string }
/** What an answer said of a line. `over`: the reading that stood on the page when it came (any object that is a new one with each reading). */
export type Newer<L> = Readonly<Record<string, { line: L; over: unknown }>>
export interface How<L> { /** A later reading says the same of now, about the same question. */ same: (read: L, newer: L) => boolean; /** The read line with the numbers and the stamp of the answer. */ take: (read: L, newer: L) => L }

/** The lines as they are now. `over`: the reading they are from. */
export const linesNow = <L extends Line>(read: readonly L[], over: unknown, newer: Newer<L>, how: How<L>): L[] =>
  read.map((l) => { const n = newer[l.id]; return n && (n.over === over || how.same(l, n.line)) ? how.take(l, n.line) : l })

/** An answer came for these. `newOf`: the line with what the answer says it is now, null when it did not move. `moved`: they lose their tick and what was typed. */
export function afterAnswer<L extends Line>(asked: readonly L[], newOf: (l: L) => L | null, over: unknown): { lines: L[]; newer: Newer<L>; moved: string[] } {
  const found = asked.flatMap((l) => { const n = newOf(l); return n ? [[l.id, n] as const] : [] }), by = new Map(found)
  return { lines: asked.map((l) => by.get(l.id) ?? l), newer: Object.fromEntries(found.map(([id, line]) => [id, { line, over }])), moved: [...by.keys()] }
}

/** `before`: the lines as they stood. One that was answered here keeps its place when the list no longer has it (`gone`); a new one comes after them. */
export function inPlace<L extends Line>(now: readonly L[], before: readonly L[], answered: (id: string) => boolean): Array<{ line: L; gone: boolean }> {
  const by = new Map(now.map((l) => [l.id, l])), had = new Set(before.map((l) => l.id))
  if (!before.some((l) => !by.has(l.id) && answered(l.id))) return now.map((line) => ({ line, gone: false }))
  return [...before.flatMap((l) => { const line = by.get(l.id); return line ? [{ line, gone: false }] : answered(l.id) ? [{ line: l, gone: true }] : [] }), ...now.filter((l) => !had.has(l.id)).map((line) => ({ line, gone: false }))]
}
