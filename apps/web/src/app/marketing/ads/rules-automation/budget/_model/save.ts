/**
 * Saving a budget schedule that takes campaigns out of other ones. A campaign can be in one schedule that is on, so it leaves the old one
 * first. When the new one is not saved, the campaigns go back: nobody asked for them to be in no schedule. Pure: `call` sends.
 */
import { many } from '../../../_parts/money/format'
import { isLost, lostWords } from '../../../_shared/lostWords'
import type { GiveBack } from './words'

export interface Reply { ok: boolean; status: number; body: unknown; error: string }
export type Call = (method: 'POST' | 'PATCH', path: string, body: unknown) => Promise<Reply>
/** `keep`: what stays in the old schedule; `all`: what it held before. */
export interface Move { id: string; name: string; n: number; keep: unknown[]; all: unknown[] }
export interface Saved { /** The answer of the schedule itself; null: it was not sent. */ reply: Reply | null; back: GiveBack; /** What a person has to know when it was not saved. */ words: string | null }

const at = (id: string) => `budget-schedules/${encodeURIComponent(id)}`
export async function saveSchedule(call: Call, o: { id: string | null; body: unknown; moves: readonly Move[] }): Promise<Saved> {
  let back: GiveBack = { restored: 0, kept: 0, refused: 0 }
  const sum = (body: unknown) => { const r = (body as { restore?: GiveBack | null } | null)?.restore; if (r) back = { restored: back.restored + r.restored, kept: back.kept + r.kept, refused: back.refused + r.refused } }
  const quoted = (ms: readonly Move[]) => ms.map((m) => `“${m.name}”`).join(' and ')
  /** Into the old schedules again, and what to say about it. */
  const putBack = async (ms: readonly Move[]): Promise<string> => {
    const ok: Move[] = [], no: Move[] = []
    for (const m of [...ms].reverse()) ((await call('PATCH', at(m.id), { campaigns: m.all })).ok ? ok : no).unshift(m)
    return [ok.length ? ` The campaigns are back in ${quoted(ok)}.` : '', ...no.map((m) => ` “${m.name}” did not take ${many(m.n, 'campaign')} back: ${m.n === 1 ? 'it is in no schedule now, and keeps its own budget' : 'they are in no schedule now, and keep their own budgets'}.`)].join('')
  }
  const gone: Move[] = []
  for (const m of o.moves) {
    const r = await call('PATCH', at(m.id), { campaigns: m.keep })
    // Without a clear answer they may be out of it already: this one is put back too.
    if (!r.ok) return { reply: null, back, words: `Nothing is saved: “${m.name}” ${isLost(r) ? 'did not answer when it had to let' : 'did not let'} go of ${many(m.n, 'campaign')}.${isLost(r) ? '' : ` ${r.error}`}${await putBack(isLost(r) ? [...gone, m] : gone)}` }
    gone.push(m); sum(r.body)
  }
  const reply = await call(o.id ? 'PATCH' : 'POST', o.id ? at(o.id) : 'budget-schedules', o.body)
  if (!reply.ok) return { reply, back, words: isLost(reply) ? `${lostWords()}${gone.length ? ` The campaigns left ${quoted(gone)} already.` : ''}` : !gone.length ? reply.error : `${reply.error}${await putBack(gone)}` }
  sum(reply.body)
  return { reply, back, words: null }
}
