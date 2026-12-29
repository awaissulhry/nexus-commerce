/** The small words of the rule maker: one quiet line that explains, a thing Nexus keeps closed, the rule in one sentence. */
import { Fragment, type ReactNode } from 'react'
import { AlertTriangle, Info, Lock } from 'lucide-react'
import { beltFor } from './mode'
import { allGroups, makes, type Check, type DraftGroup, type RuleDraft } from './draft'
import { KINDS, OPS, PLACES, actOf, metricOf, type Kind } from './kinds'

export function Line({ children, tone, icon }: { children: ReactNode; tone?: 'warn' | 'bad'; icon?: ReactNode }) {
  return <p className={`ads-r-line${tone ? ` ${tone}` : ''}`}>{icon ?? (tone ? <AlertTriangle size={14} aria-hidden /> : <Info size={14} aria-hidden />)}<span>{children}</span></p>
}
/** Fixed by Nexus: words with a lock, not a box that looks as if it could change. */
export const Fixed = ({ children }: { children: ReactNode }) => <span className="ads-r-closed"><Lock size={13} aria-hidden />{children}</span>

/** The control a person used is gone (a check was removed, the picker closed): the keyboard goes on from this one. */
export function focusSoon(id: string, inside?: string): void {
  requestAnimationFrame(() => { const el = document.getElementById(id); (inside ? el?.querySelector<HTMLElement>(inside) : el)?.focus() })
}

export const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const listed = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)
export const placeSay = (key?: string) => PLACES.find((p) => p.key === key)?.say ?? key ?? ''
export const placeLabel = (key?: string) => PLACES.find((p) => p.key === key)?.label ?? key ?? ''

/** The value of a check in a sentence; "…" while it is not a number. */
const valueSaid = (k: Kind, c: Check, sign: string): string => {
  const v = c.value.trim(), u = metricOf(k, c.metric).unit
  return !v || !Number.isFinite(Number(v.replace(',', '.'))) ? '…' : u === 'eur' ? `${sign}${v}` : u === 'pct' ? `${v}%` : v
}
export function CheckWords({ k, checks, sign }: { k: Kind; checks: readonly Check[]; sign: string }) {
  return <>{checks.map((c, i) => {
    const m = metricOf(k, c.metric), name = m.small ?? m.label.toLowerCase(), zero = c.op === 'eq' && Number(c.value) === 0 && c.value.trim() !== ''
    const at = c.scope && c.scope !== 'campaign' && checks[i - 1]?.scope !== c.scope ? ` in ${placeSay(c.scope)}` : ''
    return <Fragment key={i}>{i > 0 && (i === checks.length - 1 ? ' and ' : ', ')}{zero ? <b>no {name}</b> : <><b>{name}</b> {OPS.find((o) => o.op === c.op)?.say ?? c.op} <b>{valueSaid(k, c, sign)}</b></>}{at}</Fragment>
  })}</>
}

const KIND_WORD = { E: 'exact', P: 'phrase', product: 'product' } as const
/** "exact", "exact and phrase": what the ad groups make or block. */
export const kindsOf = (groups: readonly DraftGroup[]): string[] => (['E', 'P', 'product'] as const).filter((x) => groups.some((g) => g.types[x])).map((x) => KIND_WORD[x])
/** Where a harvest makes its keywords: the ad groups with a tick; before there is one, the ones it does not look in. */
export function targetsOf(d: RuleDraft): DraftGroup[] {
  const all = allGroups(d)
  if (d.kind !== 'keyword-harvesting') return all
  const made = all.filter(makes)
  return made.length ? made : all.filter((g) => !g.look)
}
const LEVEL = { adgroup: '', campaign: ', in the whole campaign', both: ', also in the campaign' } as const
/** What a harvest or a negative rule does, in words. */
export function doesSaid(d: RuleDraft): string {
  if (d.kind === 'negative-targeting' && d.waste.on && d.waste.kind === 'PAUSE_KEYWORD') return 'pause our keyword and keep it paused'
  const kinds = kindsOf(targetsOf(d))
  if (d.kind === 'keyword-harvesting') return `make it ${kinds[0] === 'phrase' ? 'a' : 'an'} ${kinds.join(' and ') || '…'} keyword`
  return `block it${kinds.length ? `, ${kinds.join(' and ')}` : ''}${LEVEL[d.negationLevel]}`
}

/** The whole rule in plain words, one sentence for each part. */
export function RuleWords({ d, sign }: { d: RuleDraft; sign: string }) {
  const k = KINDS[d.kind], pauses = d.kind === 'negative-targeting' && d.waste.on && d.waste.kind === 'PAUSE_KEYWORD', thing = pauses ? 'keyword' : k.thing
  return <>{d.parts.map((p, i) => {
    const a = actOf(k, p.op), value = `${a.unit === 'eur' ? sign : ''}${p.value.trim() || '…'}`
    const does = d.closed ? d.closed.does.map((x) => (x.charAt(0).toLowerCase() + x.slice(1)).replace(/\byou\b/g, 'me')).join(' and ') || 'do what Nexus set' : k.groups ? doesSaid(d) : k.moves === 'place' ? a.words(value).replace(' it', ` ${placeSay(p.place)}`) : a.words(value)
    return (
      <p className="say" key={p.key}>{i > 0 ? (k.groups ? 'Or when' : 'Else, when') : 'When'} {/^[aeiou]/.test(thing) ? 'an' : 'a'} {thing} has <CheckWords k={k} checks={p.checks} sign={sign} />, {beltFor(d.mode) === 'manual' || (a.op === 'pauseTarget' && !d.closed) ? 'ask me to ' : ''}<b>{does}</b>.</p>
    )
  })}</>
}
