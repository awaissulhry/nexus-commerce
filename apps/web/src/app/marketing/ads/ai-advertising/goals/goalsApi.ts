/** What the page AI Advertising › Goals sends. A step of a goal is a setting of Nexus: it is saved at once, nothing goes to the shop, and it can be put back at once. */
import { plainly, send } from '../../rules-automation/_searches/requests'
import type { Answer, RowSaid } from '../../rules-automation/_searches/useActs'
import { MODE, modeRequest, type GoalDoing } from './goalWords'

/** One after the other: two goals can share a campaign. */
async function each<R extends { id: string }>(rows: readonly R[], of: (r: R) => { path: string; body: object; method: 'POST' | 'PATCH' }, words: (r: R) => string): Promise<Answer> {
  const said: Record<string, RowSaid> = {}
  for (const r of rows) { const q = of(r), a = plainly(await send(q.path, q.body, undefined, q.method)); said[r.id] = a.ok ? { ok: true, words: words(r) } : { ok: false, words: a.words } }
  return { rows: said, queued: [], codes: [] }
}
export const setModes = (rows: readonly GoalDoing[], to: (r: GoalDoing) => 'OFF' | 'ASK'): Promise<Answer> => each(rows, (r) => ({ ...modeRequest(r, to(r)), method: 'PATCH' }), (r) => MODE[to(r)])
export const archiveGoals = (rows: readonly GoalDoing[]): Promise<Answer> => each(rows, (r) => ({ path: `/api/advertising/ai-goals/${encodeURIComponent(r.ref)}/archive`, body: {}, method: 'POST' }), () => 'Archived')
export const restoreGoals = (rows: readonly GoalDoing[]): Promise<Answer> => each(rows, (r) => ({ path: `/api/advertising/ai-goals/${encodeURIComponent(r.ref)}/restore`, body: {}, method: 'POST' }), () => 'Back, and off')
export const saveLimits = (r: GoalDoing, change: object): Promise<Answer> => each([r], () => ({ path: `/api/advertising/ai-goals/${encodeURIComponent(r.ref)}`, body: change, method: 'PATCH' }), () => 'Saved')
