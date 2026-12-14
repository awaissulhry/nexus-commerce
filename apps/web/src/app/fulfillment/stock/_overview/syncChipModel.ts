/**
 * ISR v2 ST-2 — the header's stock sync chip (boards S01, S01c popover, S14 "Sync chip, every state"), as pure
 * functions. No React: the tests import it in Node.
 *
 * ONE state, worst first: failed > silent risk > behind > FBA read off > in step (the old SyncIndicator's order). The
 * dot takes the chip's tone (§6.2 #14: the old silent-risk chip was amber with a green dot). The popover states only
 * what the server says: no cadence is printed that the server does not send (§6.2 #14 "cadences hard-coded").
 *
 * Sources: `GET /api/stock/sync-status` (queue, FBA read, sweep, eBay, Pan-EU) and `GET /api/admin/push-health` (per
 * source; it folds into the chip's "Push health" line).
 */

export interface SyncStatus {
  amazonFbaCron: { configured: boolean; enabled: boolean; lastReconciliationAt: string | null; lastReconciliationDelta: number | null }
  panEu?: { enabledIntent: boolean; adapterWired: boolean; silentSkipRisk: boolean }
  ebay?: { credentialsConfigured: boolean; realApiEnabled: boolean; silentDriftRisk: boolean }
  reservationSweep?: { scheduled: boolean | null; lastRunAt: string | null; lastReleasedCount: number | null }
  outboundQueue: { pending: number; syncing: number; failed: number; synced: number; oldestPendingAt: string | null }
}

export interface PushHealth {
  sources: Array<{ source: 'AMAZON' | 'EBAY' | 'SHOPIFY'; status: 'live' | 'quiet' | 'silent' | 'never'; failed24h: number }>
}

export type SyncState = 'failed' | 'risk' | 'behind' | 'fbaOff' | 'inStep'
export type SyncTone = 'danger' | 'warning' | 'neutral' | 'info'

/** Pushes older than this are "behind" (the old page's 30 min). */
export const BEHIND_MS = 30 * 60_000

export interface SyncChip { state: SyncState; tone: SyncTone; words: string; risks: string[] }

const TONE: Record<SyncState, SyncTone> = { failed: 'danger', risk: 'warning', behind: 'warning', fbaOff: 'neutral', inStep: 'info' }

/** The silent risks, in words: eBay sync would fail loud; Pan-EU per-centre reads would skip silently. */
export function syncRisks(s: SyncStatus): string[] {
  const out: string[] = []
  if (s.ebay?.silentDriftRisk) out.push('eBay real API is off: eBay pushes fail')
  if (s.panEu?.silentSkipRisk) out.push('Amazon Pan-EU is on but not connected: per-centre reads skip')
  return out
}

export function syncChip(s: SyncStatus, now: number): SyncChip {
  const risks = syncRisks(s)
  const q = s.outboundQueue
  const oldest = q.oldestPendingAt ? Date.parse(q.oldestPendingAt) : NaN
  const behindMs = Number.isFinite(oldest) ? now - oldest : 0
  let state: SyncState = 'inStep'
  if (q.failed > 0) state = 'failed'
  else if (risks.length) state = 'risk'
  else if (behindMs > BEHIND_MS) state = 'behind'
  else if (s.amazonFbaCron.configured && !s.amazonFbaCron.enabled) state = 'fbaOff'
  const words = state === 'failed' ? `Stock sync · ${q.failed} failed`
    : state === 'risk' ? `Stock sync · ${risks.length} risk${risks.length === 1 ? '' : 's'}`
    : state === 'behind' ? `Stock sync · ${Math.round(behindMs / 60_000)} min behind`
    : state === 'fbaOff' ? 'Stock sync · FBA read off'
    : 'Stock sync · in step'
  return { state, tone: TONE[state], words, risks }
}

/** The phone header's short form (S01P): "Sync · 1 failed". */
export function syncShort(chip: SyncChip): string {
  return chip.words.replace(/^Stock sync/, 'Sync')
}

export interface SyncSection { title: string; line: string; tone?: 'danger' | 'warning' }

const NAMES: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify' }

/** The popover's sections (S01c), each one line. `clock` prints a time ("10:30"). */
export function syncSections(s: SyncStatus, push: PushHealth | null, now: number, clock: (iso: string) => string): SyncSection[] {
  const q = s.outboundQueue
  const oldest = q.oldestPendingAt ? Math.max(0, Math.round((now - Date.parse(q.oldestPendingAt)) / 60_000)) : null
  const queue = [
    q.failed ? `${q.failed} failed` : '0 failed',
    `${q.pending + q.syncing} waiting`,
    oldest != null && q.pending ? `oldest ${oldest} min` : '',
  ].filter(Boolean).join(' · ')
  const sections: SyncSection[] = [{ title: 'Push to channels', line: queue, tone: q.failed ? 'danger' : undefined }]
  if (push?.sources?.length) {
    const line = push.sources.map((p) => {
      const name = NAMES[p.source] ?? p.source
      if (p.failed24h > 0) return `${name} ${p.failed24h} failed`
      if (p.status === 'never') return `${name} not connected`
      if (p.status === 'silent') return `${name} silent`
      return `${name} ok`
    }).join(' · ')
    sections.push({ title: 'Push health', line, tone: push.sources.some((p) => p.failed24h > 0) ? 'warning' : undefined })
  }
  const fba = s.amazonFbaCron
  const fbaState = fba.enabled ? 'on' : fba.configured ? 'off (configured)' : 'not set up'
  sections.push({
    title: 'Amazon FBA read',
    line: [fba.lastReconciliationAt ? `last ${clock(fba.lastReconciliationAt)}` : 'never read', fbaState].join(' · '),
    tone: fba.configured && !fba.enabled ? 'warning' : undefined,
  })
  if (s.reservationSweep) {
    const r = s.reservationSweep
    const on = r.scheduled === true ? 'on' : r.scheduled === false ? 'off' : 'not reported'
    sections.push({ title: 'Reservation sweep', line: [on, r.lastRunAt ? `last ${clock(r.lastRunAt)}` : ''].filter(Boolean).join(' · ') })
  }
  if (s.ebay) {
    sections.push({
      title: 'eBay real API',
      line: s.ebay.realApiEnabled ? 'on' : s.ebay.credentialsConfigured ? 'off · eBay pushes fail loud' : 'off · not connected',
      tone: s.ebay.silentDriftRisk ? 'warning' : undefined,
    })
  }
  if (s.panEu) {
    sections.push({
      title: 'Amazon Pan-EU per centre',
      line: s.panEu.adapterWired ? 'connected' : 'not connected · per-centre numbers empty',
      tone: s.panEu.silentSkipRisk ? 'warning' : undefined,
    })
  }
  return sections
}
