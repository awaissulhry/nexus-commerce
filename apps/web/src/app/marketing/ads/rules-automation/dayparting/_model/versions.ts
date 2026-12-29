/** The saved versions of a plan, and what changed from one to the next, in words. Pure. */
import { changedHours, weekOf } from './week'

export interface Version { id: string; name: string; windows: unknown; defaultTargetKey: string | null; campaignCount: number; enabled: boolean; createdAt: string; who?: string | null }

const n = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`
/** `older`: the version before it; undefined for the first one. `levelName`: a level's name from its key. */
export function whatChanged(v: Version, older: Version | undefined, levelName: (key: string) => string): string {
  if (!older) return `The first version kept, ${n(v.campaignCount, 'campaign')}`
  const out: string[] = [], a = weekOf(older.windows), b = weekOf(v.windows), hours = changedHours(a, b)
  if (hours) {
    const now = new Set<string>(), days = new Set<number>()
    b.forEach((r, d) => r.forEach((k, h) => { if (k !== a[d]![h]) { now.add(k); days.add(d) } }))
    out.push(`${n(hours, 'hour')}${now.size === 1 ? ` to ${[...now][0] ? `“${levelName([...now][0]!)}”` : 'all other hours'}` : days.size === 1 ? ' on one day' : ''}`)
  }
  if ((v.defaultTargetKey ?? '') !== (older.defaultTargetKey ?? '')) out.push(`all other hours: ${v.defaultTargetKey ? `“${levelName(v.defaultTargetKey)}”` : 'nothing'}`)
  const more = v.campaignCount - older.campaignCount
  if (more) out.push(`${n(Math.abs(more), 'campaign')} ${more > 0 ? 'added' : 'taken out'}`)
  if (v.enabled !== older.enabled) out.push(v.enabled ? 'turned on' : 'turned off')
  if (v.name !== older.name) out.push(`new name, before “${older.name}”`)
  const said = out.join(' · ')
  return said ? said[0]!.toUpperCase() + said.slice(1) : 'Saved again'
}
