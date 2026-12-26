/**
 * "Stop all": one press that uses the three stops that exist today, and "Start" that lifts them. Pure words and rules
 * (`stopAll.vitest.test.ts`) and the calls.
 *
 *   Amazon   POST /advertising/automation/halt · resume       the account's stop, as in the Control room
 *   eBay     POST /ebay-ads/automation/state { halted }       the kill switch of the eBay rules page. It also holds a
 *                                                             person's own eBay changes.
 *   Claude   POST /claude/pause · resume                      changes that run by rule wait for a person
 *
 * Nothing here is a new switch, and no level is changed: what was on Auto is on Auto again after Start.
 */
import { claudeApi } from '@/app/settings/ai/claude/claudeApi'
import { getBackendUrl } from '@/lib/backend-url'
import type { AutomationState } from './frameFacts'

export type SwitchId = 'amazon' | 'ebay' | 'claude'
export const SWITCHES: readonly SwitchId[] = ['amazon', 'ebay', 'claude']
export const SWITCH_NAME: Readonly<Record<SwitchId, string>> = { amazon: 'Amazon', ebay: 'eBay', claude: 'Claude' }
export const STOP_REASON = 'Stopped with Stop all'

export const STOPS_NOW: ReadonlyArray<readonly [string, string]> = [
  ['Rules, goals and the Brain', 'No new bids, budgets, places, words'],
  ['Hourly plans', 'No push. The places stay as they are now'],
  ['eBay, all of it', 'Rates and bids stay as they are. You cannot change them either until Start'],
  ['Questions of your rules', 'You can say no. A yes needs Start first'],
  ['Claude', 'Can look, cannot change by itself'],
  ['Changes of Nexus on their way', 'Not sent'],
]
export const GOES_ON: ReadonlyArray<readonly [string, string]> = [
  ['Bids that go down', '“Min bid” hours and a used-up month may still lower bids. They come back after you press Start'],
  ['Helpers that only look', 'They read and compare. They change nothing'],
  ['You, on Amazon', 'Your own changes still work'],
]

const LEVEL: Readonly<Record<string, string>> = { OFF: 'Off', SUGGEST: 'Ask me', AUTO: 'Auto' }

/** One switch as the Start window shows it. */
export interface SwitchNow {
  id: SwitchId
  /** null: it could not be read. */
  stopped: boolean | null
  /** What Start does with it, or what it is now. */
  words: string
  /** Start lifts this stop. */
  starts: boolean
}

export interface EbayState { globalMode: string; halted: boolean; haltReason: string | null; haltedBy?: string | null }
/** A stop the eBay month limit made: pressing Start would only spend past the limit until the next check. */
const ceilingStop = (s: EbayState) => (s.haltedBy ?? '').startsWith('auto:') || /spend ceiling/i.test(s.haltReason ?? '')
const why = (reason: string | null | undefined) => (reason && reason !== STOP_REASON ? ` It was stopped because: ${reason}.` : '')

export function switchesNow(read: { amazon: AutomationState | null; ebay: EbayState | null; claude: { paused: boolean; reason: string | null } | null }): SwitchNow[] {
  const { amazon: a, ebay: e, claude: c } = read
  const unread = (id: SwitchId): SwitchNow => ({ id, stopped: null, words: 'Could not be read. It stays as it is', starts: false })
  return [
    !a || a.degraded ? unread('amazon')
      : a.halted ? { id: 'amazon', stopped: true, starts: true, words: `${LEVEL[a.autonomy] ?? a.autonomy}, as before the stop.${why(a.haltReason)}` }
        : { id: 'amazon', stopped: false, starts: false, words: `Not stopped. It is on ${LEVEL[a.autonomy] ?? a.autonomy}` },
    !e ? unread('ebay')
      : e.halted && ceilingStop(e) ? { id: 'ebay', stopped: true, starts: false, words: 'Stays stopped: the money of the month is used up. You start it in the eBay rules' }
        : e.halted ? { id: 'ebay', stopped: true, starts: true, words: `${LEVEL[e.globalMode] ?? e.globalMode}, as before the stop.${why(e.haltReason)}` }
          : { id: 'ebay', stopped: false, starts: false, words: `Not stopped. It is on ${LEVEL[e.globalMode] ?? e.globalMode}` },
    !c ? unread('claude')
      : c.paused ? { id: 'claude', stopped: true, starts: true, words: `Each kind as before the stop.${why(c.reason)}` }
        : { id: 'claude', stopped: false, starts: false, words: 'Not stopped' },
  ]
}

async function send<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${getBackendUrl()}/api/${path}`, body === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = (await r.json().catch(() => null)) as { error?: string } | null
  if (!r.ok) throw new Error(r.status === 403 ? 'you may not do this' : answer?.error ?? `no answer (${r.status})`)
  return answer as T
}

const STOP: Readonly<Record<SwitchId, () => Promise<unknown>>> = {
  amazon: () => send('advertising/automation/halt', { reason: STOP_REASON }),
  ebay: () => send('ebay-ads/automation/state', { halted: true, haltReason: STOP_REASON }),
  claude: () => claudeApi.pause(STOP_REASON),
}
const START: Readonly<Record<SwitchId, () => Promise<unknown>>> = {
  amazon: () => send('advertising/automation/resume', {}),
  ebay: () => send('ebay-ads/automation/state', { halted: false }),
  claude: () => claudeApi.resume(),
}

export interface Failed { id: SwitchId; why: string }
/** All at once: one that fails never holds the others back. What failed comes back with its reason, for another try. */
export async function press(what: 'stop' | 'start', ids: readonly SwitchId[]): Promise<Failed[]> {
  const calls = what === 'stop' ? STOP : START
  const done = await Promise.allSettled(ids.map((id) => calls[id]()))
  return done.flatMap((d, i) => (d.status === 'rejected' ? [{ id: ids[i]!, why: d.reason instanceof TypeError ? 'Nexus gave no answer' : d.reason instanceof Error ? d.reason.message.replace(/\.$/, '') : String(d.reason) }] : []))
}

/**
 * The three switches, read when the Start window opens and never by the frame itself: the eBay read also checks the
 * month limit and stops eBay when it is used up (`checkSpendCeilings`), so it is not a read to repeat on every page.
 */
export async function readSwitches(): Promise<SwitchNow[]> {
  const or = <T,>(p: Promise<T>) => p.catch(() => null)
  const [amazon, ebay, claude] = await Promise.all([
    or(send<AutomationState>('advertising/automation/state')),
    or(send<{ state: EbayState }>('ebay-ads/automation/state').then((a) => a.state)),
    or(claudeApi.rules().then((r) => ({ paused: r.autonomy.paused, reason: r.autonomy.reason ?? null }))),
  ])
  return switchesNow({ amazon, ebay, claude })
}
