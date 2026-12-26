/**
 * How a budget or placement rule runs, set at the server: its level, and with it the switch inside the rule that says "ask" or
 * "do it" (`actions[0].control`). A rule whose switch says "ask" asks at every level, so for Watch and Auto the switch goes
 * first; for "Ask me" it goes last, after the level has stopped the writing. When the level is refused, the switch goes back.
 * A rule whose level is Auto goes down with the level first: its switch may be all that holds it.
 * The same steps as for a bid rule (`bid/rules/ruleApi.ts`, which knows only rules of the type `bid`).
 */
import { beltFor, LEVEL_OF, type Mode } from '../_maker/mode'
import { ruleLevel } from '../_shared/ruleBuilderSave'
import { call, type Answer } from '../dayparting/_data/api'

type Send = (method: 'GET' | 'PATCH', path: string, body?: unknown) => Promise<Answer<unknown>>
type Actions = Array<{ type?: unknown; control?: unknown }>
const OWN = new Set(['budget', 'placement'])
export async function saveMode(id: string, next: Mode, send: Send = call): Promise<{ ok: true } | { ok: false; words: string }> {
  const at = encodeURIComponent(id), read = await send('GET', `automation-rules/${at}`)
  if (!read.ok) return { ok: false, words: read.error }
  const body = read.body as { rule?: { actions?: unknown }; actions?: unknown } | null, stored = (body?.rule?.actions ?? body?.actions) as unknown, actions: Actions = Array.isArray(stored) ? stored : [], was = actions[0]?.control
  const want = OWN.has(String(actions[0]?.type ?? '')) ? beltFor(next) : null, belt = (control: unknown) => send('PATCH', `automation-rules/${at}`, { actions: actions.map((a, i) => (i ? a : { ...a, control })) })
  const rule = (body?.rule ?? body) as Parameters<typeof ruleLevel>[0] | null, down = next !== 'AUTO' && !!rule && ruleLevel(rule) === 'AUTO', opens = want === 'automate' && was !== want
  if (opens && !down) { const r = await belt(want); if (!r.ok) return { ok: false, words: r.error } }
  const level = await send('PATCH', `autonomy/rules/${at}`, { level: LEVEL_OF[next] })
  if (!level.ok) { if (opens && !down) await belt(was ?? 'manual'); return { ok: false, words: level.error } }
  if (opens && down) { const r = await belt(want); if (!r.ok) return { ok: false, words: `The mode is set, but the rule may still ask you: ${r.error}` } }
  if (want === 'manual' && was !== want) { const r = await belt(want); if (!r.ok) return { ok: false, words: `The mode is set, but the rule may still work alone: ${r.error}` } }
  return { ok: true }
}
/** Back to how it ran before. The server opens Auto only to a rule that runs, so from Off the way leads over Ask me. */
export async function backToMode(id: string, was: Mode, now: Mode, send: Send = call): Promise<{ ok: true } | { ok: false; words: string }> {
  if (was !== 'AUTO' || now !== 'OFF') return saveMode(id, was, send)
  const on = await saveMode(id, 'ASK', send); if (!on.ok) return on
  const auto = await saveMode(id, 'AUTO', send)
  return auto.ok ? auto : { ok: false, words: `It is on Ask me now, not on Auto: ${auto.words}` }
}
