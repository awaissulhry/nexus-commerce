/** The sums behind `Fit.tsx`: how wide words are, and when a graph counts in thousands. Pure. */

/** The width of a text in its own letter size: figures and letters about 0.66, points and spaces 0.34. */
export const widthIn = (text: string): number => [...text].reduce((n, c) => n + (/[.,:' |iIl]/.test(c) ? 0.34 : /[%–−→MWmw]/.test(c) ? 0.92 : 0.66), 0)
/** A column as wide as its longest number, never narrower than `least`: a letter of `size` px, and the sides of a cell. */
export const roomFor = (least: number, texts: Iterable<string | null | undefined>, size = 13, sides = 26): number => { let most = 0; for (const t of texts) if (t) most = Math.max(most, widthIn(t)); return Math.max(least, Math.ceil(most * size + sides)) }

/** The width of the words of a head, in its own letter size. Its letters are bold and small, so narrow ones count less than in a number. */
const headIn = (text: string): number => [...text].reduce((n, c) => n + (/[.,:'’ |iIl]/.test(c) ? 0.3 : /[tfrj]/.test(c) ? 0.42 : /[MWmw%]/.test(c) ? 0.95 : /[A-Z]/.test(c) ? 0.75 : 0.62), 0)
/** A column is never narrower than its own head: the words, the sides of the cell, and what the head has beside its words: the arrow of the sort, the button of its menu. */
export const headRoom = <C extends { headerName?: string; width?: number; sortable?: boolean; suppressHeaderMenuButton?: boolean }>(c: C): C => (c.headerName && c.width ? { ...c, width: Math.max(c.width, Math.ceil(headIn(c.headerName) * 11.5 + 30 + (c.sortable === false ? 0 : 16) + (c.suppressHeaderMenuButton ? 0 : 24))) } : c)

interface Side { key: string; axis?: 'left' | 'right'; stack?: ReadonlyArray<{ key: string }> }
/** The numbers beside a graph have room for five figures: a side that needs more counts in thousands. */
export function thousands<R extends Record<string, unknown>>(data: readonly R[], sides: readonly Side[]): { rows: R[]; per: Record<'left' | 'right', number> } {
  const keys = (s: Side) => (s.stack?.length ? s.stack.map((x) => x.key) : [s.key]), per = { left: 1, right: 1 }
  for (const s of sides) if (data.some((r) => Math.abs(keys(s).reduce((a, k) => a + (Number(r[k]) || 0), 0)) >= 100_000)) per[s.axis ?? 'left'] = 1000
  const by = new Map(sides.flatMap((s) => keys(s).map((k) => [k, per[s.axis ?? 'left']] as const)))
  return { per, rows: per.left === 1 && per.right === 1 ? [...data] : data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' && by.has(k) ? v / by.get(k)! : v])) as R) }
}
