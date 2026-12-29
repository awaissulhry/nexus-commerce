/**
 * 3A (Owner decided 2026-10-06) — HIS limits warn, they never block his own edits.
 *
 * When a person's write goes past one of his own limits (a campaign's bid or budget limit, a bid policy, a spend
 * ceiling, the daily budget-move limit, the per-change value cap, his CPC ceiling) the API answers 409 with
 * `needsConfirmation: { limits }` and writes nothing. The screen shows the warning with "Send anyway"; sending the same
 * body again with `confirmOwnLimits: true` goes through, and the action log records "sent past <limit> by <person>".
 * Amazon's own limits are never in this list: those stay refusals.
 *
 * One dialog for every screen: `SendAnywayHost` (mounted once in the ads layout) answers `askSendAnyway`. Asks that
 * arrive together (a modal adding ten keywords, a bulk edit) are shown as ONE dialog and get one answer. With no host
 * mounted the answer is "no", so nothing is ever sent past a limit without the person seeing it.
 */

import type { Queued } from '../_parts/stopTime'

export interface OwnLimitLine { limit: string; reason: string }

/** The limits a write waits on, from its answer; null when it does not wait on any. Pure. */
export function readNeedsConfirmation(status: number, body: unknown): OwnLimitLine[] | null {
  if (status !== 409) return null
  const nc = (body as { needsConfirmation?: { limits?: unknown } } | null)?.needsConfirmation
  if (!nc || !Array.isArray(nc.limits)) return null
  return nc.limits
    .filter((l): l is OwnLimitLine => !!l && typeof (l as OwnLimitLine).reason === 'string')
    .map((l) => ({ limit: String(l.limit ?? ''), reason: l.reason }))
}

/** Changes of the same press that went already, while this question waits. `stopped` is called when the person stopped them there; `was`: which of them (none named: all). */
export interface Gone { /** One for each change that can still be stopped. */ queued: Queued[]; /** How many went, also those that nothing can stop. */ n: number; stopped: (was?: (q: Queued) => boolean, /** The lines of the change log that went back with it: Nexus had only saved them. */ tookBack?: ReadonlySet<string>) => void }
/** What the dialog shows: every limit, once, how many changes wait, and what went already. */
export interface SendAnywayAsk { changes: number; limits: OwnLimitLine[]; gone?: Gone[]; /** It is a way back: old values that are past a limit now. Their money, when it is the same one for all. */ back?: { currency: string | null } }
export type SendAnywayAsker = (ask: SendAnywayAsk) => Promise<boolean>

let asker: SendAnywayAsker | null = null
/** The host registers itself (and null when it unmounts). */
export function setSendAnywayAsker(next: SendAnywayAsker | null): void {
  asker = next
}

let batch: { changes: number; limits: OwnLimitLine[]; gone: Gone[]; waiters: Array<(yes: boolean) => void> } | null = null
/** The question that stands. A second one waits for its answer: drawn over the first, it would leave that one without any. */
let stands: Promise<unknown> = Promise.resolve()
const inTurn = (ask: SendAnywayAsk): Promise<boolean> => { const said = stands.then(() => (asker ? asker(ask) : false)).catch(() => false); stands = said; return said }

/** Ask once for every write that waits at the same moment. Resolves false without a host. */
export function askSendAnyway(limits: OwnLimitLine[], changes = 1, gone?: Gone): Promise<boolean> {
  if (!asker) return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    if (!batch) {
      batch = { changes: 0, limits: [], gone: [], waiters: [] }
      const open = batch
      // Writes started together answer within a few milliseconds of each other: one dialog for all of them.
      setTimeout(() => {
        batch = null
        const seen = new Set<string>()
        const unique = open.limits.filter((l) => (seen.has(l.reason) ? false : (seen.add(l.reason), true)))
        void inTurn({ changes: open.changes, limits: unique, ...(open.gone.length ? { gone: open.gone } : {}) }).then((yes) => { for (const w of open.waiters) w(yes) })
      }, 40)
    }
    batch.changes += changes
    batch.limits.push(...limits)
    if (gone?.n) batch.gone.push(gone)
    batch.waiters.push(resolve)
  })
}

/** The same question about old values that go back (`askedBack.ts`). `went`: how many of the same press went back already. */
export function askBackAnyway(limits: readonly OwnLimitLine[], changes: number, currency: string | null, went = 0): Promise<boolean> {
  if (!asker) return Promise.resolve(false)
  return inTurn({ changes, limits: [...new Map(limits.map((l) => [l.reason, l])).values()], back: { currency }, ...(went ? { gone: [{ n: went, queued: [], stopped: () => {} }] } : {}) })
}

/** The body sent again after "Send anyway". Pure. */
export const confirmed = <B extends Record<string, unknown>>(body: B): B & { confirmOwnLimits: true } => ({ ...body, confirmOwnLimits: true })

/** What a write that waited and was not sent says. Pure. */
export function notSentPastLimits(limits: OwnLimitLine[]): string {
  return `Not sent — it goes past your own limits: ${limits.map((l) => l.reason).join('; ')}. Choose "Send anyway" to send it.`
}
