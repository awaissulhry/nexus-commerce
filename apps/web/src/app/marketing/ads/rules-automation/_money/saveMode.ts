/**
 * How a budget or placement rule runs, set at the server: its level, and with it the switch inside the rule that says "ask" or
 * "do it" (`actions[0].control`). A rule whose switch says "ask" asks at every level, so for Watch and Auto the switch goes
 * first; for "Ask me" it goes last, after the level has stopped the writing. When the level is refused, the switch goes back.
 * A rule whose level is Auto goes down with the level first: its switch may be all that holds it.
 * The same steps as for a bid rule (`bid/rules/ruleApi.ts`, which knows only rules of the type `bid`).
 */
import { beltFor, LEVEL_OF, MODE_WORD, type Mode } from '../_maker/mode'
import { asksAnyway, NO_ANSWER_BACK, restoreSteps, standsAt, storedBelt, withBelt, wordOf, type ModeBefore } from '../_rules/ruleChanges'
import type { Answers } from '../_rules/stands'
import { isLost, lostWords } from '../../_shared/lostWords'
import { ruleLevel } from '../_shared/ruleBuilderSave'
import { call, type Answer } from '../dayparting/_data/api'

type Send = (method: 'GET' | 'PATCH', path: string, body?: unknown) => Promise<Answer<unknown>>
type Actions = Array<{ type?: unknown; control?: unknown }>
const OWN = new Set(['budget', 'placement'])
export type Saved = ({ ok: true } | { ok: false; words: string; /** Nobody knows what stands there now. */ lost?: true; /** Refused in the middle, and this mode stands there. */ now?: string }) & { /** How it stood when it was read: the way back puts exactly this back. */ before?: ModeBefore }
interface Stored { actions: Actions; own: boolean; now: ModeBefore }
const gone = isLost, no = (r: Answer<unknown>, words = r.error) => ({ ok: false as const, words, ...(gone(r) ? { lost: true as const } : {}) })
async function read(id: string, send: Send): Promise<Stored | { ok: false; words: string }> {
  const r = await send('GET', `automation-rules/${encodeURIComponent(id)}`)
  if (!r.ok) return { ok: false, words: r.error }
  const body = r.body as { rule?: { actions?: unknown }; actions?: unknown } | null, rule = (body?.rule ?? body ?? {}) as Parameters<typeof ruleLevel>[0], actions: Actions = Array.isArray(rule.actions) ? (rule.actions as Actions) : []
  return { actions, own: OWN.has(String(actions[0]?.type ?? '')), now: { level: ruleLevel(rule), control: storedBelt(actions) } }
}
const setLevel = (id: string, level: string, send: Send) => send('PATCH', `autonomy/rules/${encodeURIComponent(id)}`, { level }), setSwitch = (id: string, actions: Actions, control: ModeBefore['control'], send: Send) => send('PATCH', `automation-rules/${encodeURIComponent(id)}`, { actions: withBelt(actions, control) })

export async function saveMode(id: string, next: Mode, send: Send = call): Promise<Saved> {
  const at = await read(id, send)
  if ('words' in at) return at
  const { actions, own, now: before } = at, want = own ? beltFor(next) : null, was = before.control, opens = want === 'automate' && was !== want, down = next !== 'AUTO' && before.level === 'AUTO'
  const half = (r: Answer<unknown>) => (gone(r) ? {} : { now: MODE_WORD[wordOf({ level: LEVEL_OF[next], control: was })] })
  if (opens && !down) { const r = await setSwitch(id, actions, want, send); if (!r.ok) return { ...no(r), before } }
  const level = await setLevel(id, LEVEL_OF[next], send)
  if (!level.ok) { const undone = opens && !down ? await setSwitch(id, actions, was ?? 'manual', send) : null; return { ...no(level), ...(undone && !undone.ok ? { lost: true as const } : {}), before } }
  if (opens && down) { const r = await setSwitch(id, actions, want, send); if (!r.ok) return { ok: false, words: `The mode is set, but the rule may still ask you: ${r.error}`, lost: true, ...half(r), before } }
  if (want === 'manual' && was !== want) { const r = await setSwitch(id, actions, want, send); if (!r.ok) return { ok: false, words: `The mode is set, but the rule may still work alone: ${r.error}`, lost: true, ...half(r), before } }
  return { ok: true, before }
}
/** Back to how it stood: its level and its own switch (`_rules/ruleChanges.ts`, the same steps as for a bid rule). */
export async function restoreMode(id: string, before: ModeBefore, send: Send = call): Promise<Saved> {
  const r = await read(id, send)
  if ('words' in r) return r
  let at = r.now
  for (const step of restoreSteps(before, r.now)) {
    const out = step.kind === 'belt' ? await setSwitch(id, r.actions, step.control, send) : await setLevel(id, step.level, send)
    if (!out.ok) { if (asksAnyway(step, at, wordOf(before))) break; return at === r.now ? no(out, gone(out) ? lostWords('back') : out.error) : { ...no(out, standsAt(at, wordOf(before), gone(out) ? NO_ANSWER_BACK : out.error)), ...(gone(out) ? {} : { now: MODE_WORD[wordOf(at)] }) } }
    at = step.kind === 'belt' ? { ...at, control: step.control } : { ...at, level: step.level }
  }
  return { ok: true }
}
/** Many rules, each alone. `before`: how each one stood that has the new mode, or may have it. `lost`: nobody knows how these run now. */
export async function saveMany(picks: ReadonlyArray<{ id: string; next: Mode }>, send: Send = call): Promise<{ results: Answers; before: Map<string, ModeBefore>; lost: string[] }> {
  const results: Answers = {}, before = new Map<string, ModeBefore>(), lost: string[] = []
  for (const { id, next } of picks) {
    const r = await saveMode(id, next, send)
    results[id] = r.ok ? { ok: true, words: `Saved: ${MODE_WORD[next]}` } : { ok: false, words: r.words, stands: r.now ? { now: r.now } : r.lost ? 'unknown' : 'old' }
    if (r.before && (r.ok || r.lost)) before.set(id, r.before)
    if (r.before && !r.ok && r.lost) lost.push(id)
  }
  return { results, before, lost }
}
