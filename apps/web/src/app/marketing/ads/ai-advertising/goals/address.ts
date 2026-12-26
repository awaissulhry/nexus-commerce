/**
 * The address of AI Advertising › Goals:
 *
 *   open=<goal>  its window, gtab=now|waiting|built|did|limits     plan=<plan>  the goal of a plan (a link from the change log)
 *   state=runs,draft,part   mode=OFF,ASK,AUTO   want=<aim>,…   kind=own|shared   q=<words>   asks=1  every question of the goals
 *
 * The page before had `goal=`, `status=`, `target=`, and `mode=` for the kind of the budget; the makers still link with `goal=`. Pure.
 */
const STATE: Readonly<Record<string, string>> = { Enabled: 'runs', 'Not launched': 'draft', Draft: 'draft' }, KIND: Readonly<Record<string, string>> = { STRICT: 'own', SHARED: 'shared' }

export function fromOld(p: URLSearchParams): URLSearchParams {
  const n = new URLSearchParams(p), move = (from: string, to: string, say: (v: string) => string | undefined) => { const v = n.get(from); if (v === null) return; n.delete(from); const now = say(v); if (now && !n.has(to)) n.set(to, now) }
  move('goal', 'open', (v) => v)
  move('status', 'state', (v) => STATE[v])
  move('target', 'want', (v) => v)
  if (KIND[n.get('mode') ?? '']) move('mode', 'kind', (v) => KIND[v])
  // The list keeps its own order and page now.
  for (const k of ['sort', 'dir', 'p']) n.delete(k)
  return n
}
export const listIn = (q: URLSearchParams, key: string): string[] => (q.get(key) ?? '').split(',').filter(Boolean)
