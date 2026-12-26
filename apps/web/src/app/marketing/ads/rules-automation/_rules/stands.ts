/**
 * What stands at the server at the end of a look, for the line above its results: counted from the answers, never from what was asked for.
 * "Nothing saved" is not true for a rule whose new mode was saved and whose way back was refused. Pure.
 */
import type { ReviewChange, ReviewResult } from '@/design-system/patterns'

/** `new`: the new value · `old`: the one of before · `unknown`: no clear answer came · `now`: another one, in words. */
export type Stands = 'new' | 'old' | 'unknown' | { now: string }
/** On the way back `stands` can be absent: refused, so it stands as before that press. */
export type Answer = ReviewResult & { stands?: Stands }
export type Answers = Record<string, Answer>
/** The answers of the way back over the ones of the save. */
export const afterBack = (was: Readonly<Answers>, back: Readonly<Answers>): Answers => ({ ...was, ...Object.fromEntries(Object.entries(back).map(([id, a]) => [id, { ...a, stands: a.stands ?? (a.ok ? 'old' : was[id] ? atOf(was[id]!) : 'unknown') }])) })
const atOf = (r: Answer): Stands => r.stands ?? (r.ok ? 'new' : 'old')

export interface Line { line: string; tone: 'success' | 'warning' | 'danger' }
const is = (n: number) => `${n} ${n === 1 ? 'is' : 'are'}`, rules = (n: number) => `${n} ${n === 1 ? 'rule' : 'rules'}`
/** The line of a look of rules: how each one runs now, and where one of them works (`places`: the lines of its place). Undefined: all is saved, and counting says it. */
export function rulesStand(changes: readonly ReviewChange[], results: Readonly<Answers>, places: ReadonlySet<string> = new Set()): Line | undefined {
  const told = changes.flatMap((c) => { const r = results[c.id]; return r ? [{ c, at: atOf(r), tried: !!r.verb && r.verb !== 'saved', ok: r.ok }] : [] }), modes = told.filter((x) => !places.has(x.c.id)), place = told.find((x) => places.has(x.c.id))
  if (!told.length || told.every((x) => x.at === 'new' && x.ok)) return undefined
  const n = (f: (at: Stands) => boolean) => modes.filter((x) => f(x.at)).length, fresh = n((a) => a === 'new'), old = n((a) => a === 'old'), dark = n((a) => a === 'unknown'), between = modes.flatMap((x) => (typeof x.at === 'object' ? [x.at.now] : [])), one = modes.length === 1 ? modes[0]! : null
  const parts = [fresh ? `${rules(fresh)} ${fresh === 1 ? 'has its' : 'have their'} new mode` : '', ...[...new Set(between)].map((w) => { const k = between.filter((x) => x === w).length; return `${is(k)} on ${w}` }), old ? `${fresh || between.length ? old : rules(old)} ${old === 1 ? 'is' : 'are'} as before` : ''].filter(Boolean)
  const mode = one ? (one.at === 'new' ? `The rule is on ${String(one.c.next)} now.` : one.at === 'old' ? `The rule is on ${String(one.c.now)}, as before.` : one.at === 'unknown' ? 'No clear answer came, so nobody knows how the rule runs now.' : `The rule is on ${one.at.now} now.`)
    : !modes.length ? '' : dark && !parts.length ? `Of ${rules(dark)} nobody knows how ${dark === 1 ? 'it runs' : 'they run'} now: no clear answer came.` : `${parts.join(', ')}${dark ? `, and of ${dark} nobody knows: no clear answer came` : ''}.`
  const its = modes.length > 1 && place ? `“${String(place.c.where)}”: its` : 'Its', where = !place ? '' : place.at === 'old' ? `${its} place is as before.` : place.at === 'unknown' ? `Nobody knows ${modes.length > 1 ? `where “${String(place.c.where)}” works` : 'where it works'} now.` : modes.length > 1 ? `“${String(place.c.where)}” works in its new place now.` : modes.length ? 'It works in its new place now.' : 'The rule works in its new place now.'
  return { line: [mode, where].filter(Boolean).join(' '), tone: told.every((x) => x.at === 'old') ? (told.some((x) => x.tried) ? 'success' : 'danger') : 'warning' }
}
/** The line of any other look, once a way back was refused: how many changes stand. Undefined: counting the answers says it. */
export function linesStand(changes: readonly ReviewChange[], results: Readonly<Answers>): Line | undefined {
  const told = changes.flatMap((c) => { const r = results[c.id]; return r ? [{ ok: r.ok, at: atOf(r) }] : [] }), n = (at: Stands) => told.filter((x) => x.at === at).length, old = n('old'), dark = n('unknown'), there = told.length - old - dark
  if (!told.some((x) => !x.ok && x.at !== 'old')) return undefined
  const parts = [there ? `${there} ${there === 1 ? 'change stands' : 'changes stand'} now` : '', old ? `${is(old)} as before` : ''].filter(Boolean)
  return { line: `${parts.length ? `${parts.join(', ')}${dark ? ', and of' : ''}` : 'Of'}${dark ? ` ${dark} nobody knows: no clear answer came` : ''}.`, tone: 'warning' }
}
