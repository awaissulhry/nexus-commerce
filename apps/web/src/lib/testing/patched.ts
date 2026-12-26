/** What is different in the second of two answers: keys that are gone, values that are others, and the parts that have a difference in them. */
export interface Patch { gone?: string[]; is?: unknown; in?: Record<string, Patch> }

export function patchOf(a: unknown, b: unknown): Patch | undefined {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined
  const both = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object'
  if (!both(a) || !both(b) || Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== (b as unknown as unknown[]).length) || Object.keys(b).some((k) => !(k in a))) return { is: b }
  const gone = Object.keys(a).filter((k) => !(k in b)), inside = Object.fromEntries(Object.keys(b).flatMap((k) => { const p = patchOf(a[k], b[k]); return p ? [[k, p]] : [] }))
  return { ...(gone.length ? { gone } : {}), ...(Object.keys(inside).length ? { in: inside } : {}) }
}
export function patched(a: unknown, p: Patch | undefined): unknown {
  if (!p) return a
  if ('is' in p) return p.is
  const out = (Array.isArray(a) ? [...a] : { ...(a as object) }) as Record<string, unknown>
  for (const k of p.gone ?? []) delete out[k]
  for (const [k, x] of Object.entries(p.in ?? {})) out[k] = patched(out[k], x)
  return out
}
