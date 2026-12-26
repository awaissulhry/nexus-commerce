/**
 * What the Control room saves. Each switch goes where it always went: a rule through the rules (its own check at the server), a rule of
 * eBay through eBay, a helper of Nexus through its switch, the switch of a shop through that shop. Null: it worked; else why not.
 */
import type { AdsRoomHelper, AdsRoomStep } from '@nexus/shared/ads-room'
import { roomRank } from '@nexus/shared/ads-room'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { noteChange } from '../../../campaigns/_manager/read'
import { serverWords } from '../../../_shared/serverWords'
import { backToMode, saveEbayMode, saveMode, type Outcome } from '../../_rules/ruleApi'
import { emitAdsChange } from '../../_shared/adsBus'
import type { Said } from './lines'
import { DIAL_WORD, SHOP, type Shop } from './model'

const LEVEL: Readonly<Record<AdsRoomStep, string>> = { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }
const NO_ANSWER = 'Nexus did not answer. Look at the page again before you press once more'
/** What became of a write, for a line of a look. */
export const saidOf = (out: Outcome, words: (t: string) => string = serverWords): Said => (out.ok ? null : out.lost ? { words: out.words.startsWith('No answer') ? NO_ANSWER : words(out.words), lost: true } : words(out.words))

/** One helper to another step. `back`: it goes back to what it was, so a rule may go over "Ask me" to Auto. */
export async function saveStep(h: Pick<AdsRoomHelper, 'id' | 'key' | 'switchedAt' | 'name'>, from: AdsRoomStep, to: AdsRoomStep, back = false): Promise<Said> {
  try {
    if (h.switchedAt === 'rule') { const id = h.id.slice('rule:'.length); return saidOf(back ? await backToMode(id, to, from) : await saveMode(id, to)) }
    if (h.switchedAt === 'ebay') return saidOf(await saveEbayMode(h.id, to))
    if (h.switchedAt !== 'engine' || !h.key) return 'It is switched on its own page'
    const up = roomRank(to) > roomRank(from)
    const sent = await sendCommand<{ error?: string }>(commandKeyFor(`engine-switch:${h.key}:${to}`), `${getBackendUrl()}/api/advertising/automation/engine-switch/${encodeURIComponent(h.key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: LEVEL[to], ...(up ? { confirm: true } : {}) }) })
    if (sent.conflict) return { words: commandConflictMessage(sent.conflict, 'switch'), lost: true }
    const no = sent.response.ok ? null : serverWords(sent.body?.error, { status: sent.response.status })
    return no && sent.response.status >= 500 ? { words: no, lost: true } : no
  } catch { return { words: NO_ANSWER, lost: true } } finally { noteChange(); emitAdsChange('ads.rule.changed') }
}

async function send(path: string, body: unknown): Promise<string | null> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), b = (await r.json().catch(() => null)) as { error?: string } | null
    return r.ok ? null : serverWords(b?.error, { status: r.status })
  } catch { return NO_ANSWER } finally { noteChange() }
}
export const saveDial = (shop: Shop, to: 'OFF' | 'ASK' | 'AUTO'): Promise<string | null> => (shop === 'amazon' ? send('advertising/automation/autonomy', { level: DIAL_WORD[to] }) : send('ebay-ads/automation/state', { globalMode: DIAL_WORD[to] }))
export const haltShop = (shop: Shop, halted: boolean): Promise<string | null> => {
  const reason = `${SHOP[shop]} stopped in the Control room`
  return shop === 'ebay' ? send('ebay-ads/automation/state', { halted, ...(halted ? { haltReason: reason } : {}) }) : halted ? send('advertising/automation/halt', { reason }) : send('advertising/automation/resume', {})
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
