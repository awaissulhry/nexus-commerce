import type { ScopeBarItem, ScopeBarReadiness } from '@/design-system/patterns/ScopeBar'

export const SHARED_SUMMARY = 'Each channel has its own dot'

/**
 * R-53 — the Shared product carries only its own few required fields (R-10), so its own percentage says nothing about
 * whether anything can publish, and one red channel made it red (2026-12-24: the Owner saw every dot red). Its dot is
 * hollow: each channel has its own. Only its OWN facts change that: a blocked shared fact, a failed save or a check that
 * could not run speak for themselves.
 */
export function sharedReadiness(own: ScopeBarItem['readiness'], saveFailed: boolean): ScopeBarItem['readiness'] {
  if (own === 'loading' || !own) return own
  if (saveFailed || own.state === 'blocked' || own.detail?.action) return own
  const readiness: ScopeBarReadiness = { pct: null, state: 'absent', summary: SHARED_SUMMARY,
    detail: { headline: `${SHARED_SUMMARY}.`, notes: ['Each channel decides whether it can publish.', ...(own.state === 'warn' && own.detail ? [own.detail.headline, ...(own.detail.items ?? []).map(item => item.text)] : [])] } }
  return readiness
}
