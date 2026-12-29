/**
 * What the Control room saves. Each switch goes where it always went: a rule through the rules (its own check at the server), a rule of
 * eBay through eBay, a helper of Nexus through its switch, the switch of a shop through that shop. Null: it worked; else why not.
 */
import type { AdsRoomHelper, AdsRoomStep } from '@nexus/shared/ads-room'
import { roomRank } from '@nexus/shared/ads-room'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { noteChange } from '../../../campaigns/_manager/read'
import { stillStopped } from '../../../_shared/ebayMonth'
import { lostWords } from '../../../_shared/lostWords'
import { serverWords } from '../../../_shared/serverWords'
import { fetchStoredRule, restoreMode, saveEbayMode, saveMode, type Outcome } from '../../_rules/ruleApi'
import type { ModeBefore } from '../../_rules/ruleChanges'
import { ruleLevel } from '../../_shared/ruleBuilderSave'
import { emitAdsChange } from '../../_shared/adsBus'
import type { Said } from './lines'
import { DIAL_WORD, SHOP, type Shop } from './model'

const LEVEL: Readonly<Record<AdsRoomStep, ModeBefore['level']>> = { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }
const NO_ANSWER = lostWords()
/** What became of a write, for a line of a look. */
export const saidOf = (out: Outcome, words: (t: string) => string = serverWords): Said => (out.ok ? null : out.lost || out.now ? { words: out.words.startsWith('No answer') ? NO_ANSWER : words(out.words), ...(out.lost ? { lost: true as const } : {}), ...(out.now ? { now: out.now } : {}) } : words(out.words))

type Switched = Pick<AdsRoomHelper, 'id' | 'key' | 'switchedAt' | 'name'>
const idOf = (h: Pick<AdsRoomHelper, 'id'>) => h.id.slice('rule:'.length)
/** One helper to another step. */
export async function saveStep(h: Switched, from: AdsRoomStep, to: AdsRoomStep): Promise<Said> {
  try {
    if (h.switchedAt === 'rule') return saidOf(await saveMode(idOf(h), to))
    if (h.switchedAt === 'ebay') return saidOf(await saveEbayMode(h.id, to))
    if (h.switchedAt !== 'engine' || !h.key) return 'It is switched on its own page'
    const up = roomRank(to) > roomRank(from)
    const sent = await sendCommand<{ error?: string }>(commandKeyFor(`engine-switch:${h.key}:${to}`), `${getBackendUrl()}/api/advertising/automation/engine-switch/${encodeURIComponent(h.key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: LEVEL[to], ...(up ? { confirm: true } : {}) }) })
    if (sent.conflict) return { words: commandConflictMessage(sent.conflict, 'switch'), lost: true }
    const no = sent.response.ok ? null : serverWords(sent.body?.error, { status: sent.response.status })
    return no && sent.response.status >= 500 ? { words: no, lost: true } : no
  } catch { return { words: NO_ANSWER, lost: true } } finally { noteChange(); emitAdsChange('ads.rule.changed') }
}

/**
 * One helper to another step, and the way back, for one line of a look. A rule goes back exactly as it stood: its level and its own switch.
 * The first memory stays: saved once more after a lost answer, the rule may stand on the new step already.
 */
export function stepWays(h: Switched, from: AdsRoomStep, to: AdsRoomStep): { save: () => Promise<Said>; back: () => Promise<Said> } {
  if (h.switchedAt !== 'rule') return { save: () => saveStep(h, from, to), back: () => saveStep(h, to, from) }
  return ruleWays(idOf(h), () => saveMode(idOf(h), to))
}
function ruleWays(id: string, save: () => Promise<Outcome & { before?: ModeBefore }>): { save: () => Promise<Said>; back: () => Promise<Said> } {
  let before: ModeBefore | undefined
  const told = async (work: () => Promise<Outcome>): Promise<Said> => { try { return saidOf(await work()) } catch { return { words: NO_ANSWER, lost: true } } finally { noteChange(); emitAdsChange('ads.rule.changed') } }
  return {
    save: () => told(async () => { const out = await save(); if (out.ok || out.lost || out.now) before ??= out.before; return out }),
    back: () => told(async () => (before ? restoreMode(id, before) : { ok: false, words: 'What it was is not known: pick its step again' })),
  }
}
/** Into the archive and out of it, for one line of a look. A rule keeps its own switch in there; it comes back at Off, so its level is remembered here. */
export function shelfWays(h: Switched & Pick<AdsRoomHelper, 'job'>): { save: () => Promise<Said>; back: () => Promise<Said> } {
  let level: ModeBefore['level'] | undefined
  return {
    save: async () => { if (!level) { try { level = ruleLevel(await fetchStoredRule(idOf(h))) } catch { return NO_ANSWER } } return shelve(h) },
    back: async () => { const no = await shelve(h, true); if (no || !level || level === 'OFF') return no; try { return saidOf(await restoreMode(idOf(h), { level })) } catch { return { words: NO_ANSWER, lost: true } } finally { noteChange(); emitAdsChange('ads.rule.changed') } },
  }
}

/** `reads`: what a good answer itself says against it. */
async function send(path: string, body: unknown, reads: (answer: { halted?: boolean; haltReason?: string | null } | null) => string | null = () => null): Promise<string | null> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), b = (await r.json().catch(() => null)) as { error?: string; halted?: boolean; haltReason?: string | null } | null
    return r.ok ? reads(b) : serverWords(b?.error, { status: r.status })
  } catch { return NO_ANSWER } finally { noteChange() }
}
export const saveDial = (shop: Shop, to: 'OFF' | 'ASK' | 'AUTO'): Promise<string | null> => (shop === 'amazon' ? send('advertising/automation/autonomy', { level: DIAL_WORD[to] }) : send('ebay-ads/automation/state', { globalMode: DIAL_WORD[to] }))
const STEP: Readonly<Record<string, AdsRoomStep>> = { OFF: 'OFF', SUGGEST: 'ASK', AUTO: 'AUTO' }
/** A shop to another step. `up`: nothing was sent, it would do more than what stands at the server now, and nobody ticked that (`sure`). */
export async function putDial(shop: Shop, to: 'OFF' | 'ASK' | 'AUTO', sure: boolean): Promise<{ up: AdsRoomStep } | string | null> {
  if (!sure && to !== 'OFF') {
    const read = await fetch(`${getBackendUrl()}/api/${shop === 'amazon' ? 'advertising' : 'ebay-ads'}/automation/state`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { autonomy?: string; state?: { globalMode?: string } } | null
    const now = STEP[(shop === 'amazon' ? read?.autonomy : read?.state?.globalMode) ?? '']
    if (!now) return 'The switch could not be read, so nothing was sent. Try again in a minute'
    if (roomRank(to) > roomRank(now)) return { up: now }
  }
  return saveDial(shop, to)
}
export const haltShop = (shop: Shop, halted: boolean): Promise<string | null> => {
  const reason = `${SHOP[shop]} stopped in the Control room`
  return shop === 'ebay' ? send('ebay-ads/automation/state', { halted, ...(halted ? { haltReason: reason } : {}) }, halted ? undefined : stillStopped) : halted ? send('advertising/automation/halt', { reason }) : send('advertising/automation/resume', {})
}
/** The same work as its next look, once, now. It is started, not done: the answer comes in "Last runs". */
export const runNow = (job: string): Promise<string | null> => send(`sync-logs/cron/${encodeURIComponent(job)}/trigger`, {})
/** A rule of eBay looks now, once. */
export const lookNowEbay = (ruleId: string): Promise<string | null> => send('ebay-ads/automation/evaluate', { ruleId })

const SHELF: Readonly<Partial<Record<AdsRoomHelper['job'], string>>> = { bids: 'bid-rules', budgets: 'money-pages/rules/budget', places: 'money-pages/rules/placement', harvest: 'harvest/rules', blocks: 'waste/rules' }
/** Why a helper cannot go to the archive here; null: it can. */
export const archiveHeld = (h: Pick<AdsRoomHelper, 'kind' | 'channel' | 'job'>): string | null => (h.kind !== 'rule' ? 'Only a rule can go to the archive' : h.channel === 'ebay' ? 'A rule of eBay is deleted on its own page' : SHELF[h.job] ? null : 'Archive is planned for this kind. Put it on Off')
/** Into the archive, or back out of it: then it is Off. */
export const shelve = (h: Pick<AdsRoomHelper, 'id' | 'job'>, back = false): Promise<string | null> => (SHELF[h.job] ? send(`advertising/${SHELF[h.job]}/${encodeURIComponent(h.id.slice('rule:'.length))}/${back ? 'unarchive' : 'archive'}`, {}) : Promise.resolve('Archive is planned for this kind'))
