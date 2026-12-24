/**
 * What the frame says about the platform, from reads that exist today. Pure: the words and the reads' shapes
 * (`frameFacts.vitest.test.ts`); `FrameFacts.tsx` reads them.
 *
 *   numbers   the questions that wait, for Suggestions and for each kind of rule (`/advertising/suggestions/count`)
 *   state     the switch of the Amazon automation (`/advertising/automation/state`). eBay and Claude have switches of
 *             their own; the Stop window tells about them.
 *   trust     does Nexus hold the same as Amazon (`/advertising/trust`)
 *
 * A read that failed says "not known" or nothing at all. It never looks like good news.
 */
import type { Counts } from './menu'

export interface CountAnswer { pending?: number; families?: Record<string, number> }
export function countsOf(answer: CountAnswer | null): Counts {
  if (!answer) return {}
  const n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : undefined)
  const f = answer.families ?? {}
  return { suggestions: n(answer.pending), bids: n(f.bids), budget: n(f.budget), placement: n(f.placement), 'new-keywords': n(f['new-keywords']), negatives: n(f.negatives) }
}

/** The part of `GET /advertising/automation/state` the frame reads. */
export interface AutomationState { autonomy: string; halted: boolean; haltedAt: string | null; haltReason: string | null; effectivelyStopped: boolean; degraded: boolean }
export interface StateWords { tone: 'good' | 'quiet' | 'bad'; head: string; more: string; /** The bar's button. */ stopped: boolean }

/** "10:42" today, "23 Dec" on another day. */
export function sinceWords(iso: string | null, now = new Date()): string {
  const at = iso ? new Date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  return at.toDateString() === now.toDateString()
    ? `since ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
    : `since ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}

export function stateWords(s: AutomationState | null, now?: Date): StateWords | null {
  if (!s) return null
  if (s.degraded) return { tone: 'quiet', head: 'Not known', more: 'Nexus asks first', stopped: false }
  if (s.halted) return { tone: 'bad', head: 'Stopped', more: sinceWords(s.haltedAt, now), stopped: true }
  if (s.autonomy === 'OFF') return { tone: 'quiet', head: 'Off', more: 'nothing changes by itself', stopped: false }
  if (s.effectivelyStopped) return { tone: 'bad', head: 'Stopped by the server', more: '', stopped: false }
  if (s.autonomy === 'SUGGEST') return { tone: 'good', head: 'Nexus is on', more: 'asks you first', stopped: false }
  return { tone: 'good', head: 'Nexus is on', more: 'works inside your limits', stopped: false }
}

/** The part of `GET /advertising/trust` the frame reads. */
export interface TrustAnswer {
  verdict: string
  drift?: { needsAttention?: number }
  writes?: { deadLetters?: number; stuckOverADay?: number; campaignsWithFailedWrite?: number }
  lastReconcile?: { finishedAt?: string | null } | null
}
export interface TrustWords { tone: 'good' | 'quiet' | 'bad'; text: string }

/** Only Amazon is compared today, so the words name Amazon and not "the shops". */
export function trustWords(t: TrustAnswer | null, now?: Date): TrustWords | null {
  if (!t) return null
  if (t.verdict === 'TRUSTWORTHY') return { tone: 'good', text: 'Same as at Amazon' }
  if (t.verdict === 'SETTLING') return { tone: 'quiet', text: 'Changes on their way to Amazon' }
  if (t.verdict === 'UNVERIFIED') {
    const since = sinceWords(t.lastReconcile?.finishedAt ?? null, now)
    return { tone: 'bad', text: since ? `Not compared ${since}` : 'Not compared yet' }
  }
  const drift = t.drift?.needsAttention ?? 0
  if (drift > 0) return { tone: 'bad', text: `${drift} ${drift === 1 ? 'is' : 'are'} not the same` }
  const say = (n: number | undefined, one: string, more: string) => (n ? `${n} ${n === 1 ? one : more}` : '')
  return {
    tone: 'bad',
    text: say(t.writes?.deadLetters, 'did not arrive', 'did not arrive') || say(t.writes?.campaignsWithFailedWrite, 'did not arrive', 'did not arrive')
      || say(t.writes?.stuckOverADay, 'is stuck', 'are stuck') || 'Look at what differs',
  }
}
