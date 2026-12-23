import type { PortalBand } from '../../shell/frame'
import { recordHref } from '../orders/model'
import type { Claim } from './api'
import { claimsHref, stateTone } from './model'
import type { ClaimWords } from './words'

/** The head of each claim page: the two lists of a supplier's work as tabs, and one claim with its answer on hand (on a phone above the bottom bar). */

/** Which list stands beside the claims: a supplier's orders, a workshop's jobs, or none for who keeps only the papers or the quality. */
export type WorkList = 'orders' | 'jobs'
export const workListOf = (permissions: readonly string[]): WorkList | null => (permissions.includes('portal.purchaseOrders.view') ? 'orders' : permissions.includes('portal.jobs.view') ? 'jobs' : null)

/** The two lists side by side; the number is what waits for them. */
export const workTabsOf = (input: { readonly t: ClaimWords['t']; readonly prefix: string; readonly list: WorkList; readonly active: WorkList | 'claims'; readonly waiting: number }): NonNullable<PortalBand['tabs']> => ({
  label: input.t(`tabs.label.${input.list}`),
  active: input.active,
  items: [
    { id: input.list, label: input.t(`tabs.${input.list}`), href: `${input.prefix}/${input.list}` },
    { id: 'claims', label: input.t('tabs.claims'), href: claimsHref(input.prefix), ...(input.waiting > 0 ? { count: input.waiting } : {}) },
  ],
})

export function claimBandOf(input: { readonly words: ClaimWords; readonly prefix: string; readonly claim: Claim | null; readonly mayOpenOrders: boolean; /** An answer waits to go, or is on its way. */ readonly answered?: boolean; readonly onAnswer?: () => void }): PortalBand {
  const { words, prefix, claim } = input
  const { t } = words
  const back = { href: claimsHref(prefix), label: t('list.title') }
  if (!claim) return { back }
  const waits = claim.state === 'WAITS_YOU' && claim.canAnswer && !input.answered
  return {
    title: t('claim.title', { number: claim.number }),
    back,
    status: { label: t(`state.${claim.state}`), tone: stateTone(claim.state) },
    actions: waits ? [{ id: 'answer', label: t('answer.go'), variant: 'primary', onClick: () => input.onAnswer?.() }] : [],
    more: claim.order && input.mayOpenOrders ? [{ id: 'order', label: t('claim.openOrder', { number: claim.order.number }), href: recordHref(prefix, claim.order.id) }] : [],
    ask: { type: 'SupplierClaim', id: claim.id, label: claim.number },
  }
}
