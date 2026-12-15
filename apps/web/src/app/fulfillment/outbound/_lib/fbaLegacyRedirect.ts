/**
 * The FBA home (`/fulfillment/outbound/fba`, visual pass spec P2 §A1): where the old FBA automation addresses go now.
 * Framework-free, with no React and no route table: the request proxy (src/proxy.ts) runs it before any page renders
 * (the same reason as `legacyRootRedirect.ts`).
 *
 *   /fba/automation[?tab=drafts]                → /fba?view=proposals
 *   /fba/automation?tab=skus[&band=]            → /fba?view=skus[&band=]
 *   /fba/automation?tab=rules                   → /fba?view=rules
 *   /fba/automation/skus                        → /fba?view=skus
 *   /fba/automation/runs                        → /fba?view=runs
 *   /fba/automation/settings                    → /fba?view=rules&rule=settings
 *   /fba/automation/rules/new                   → /fba?view=rules&rule=new
 *   /fba/automation/drafts/<planId>             → /fba?view=shipments&plan=<planId>
 *
 * The home's own landing view is Today (FBA v3 FW-20, Owner pick FA 1): it is the one view the address leaves out.
 *
 * A view moves only once it is built in the home (`FBA_HOME_LIVE_VIEWS`): until then its old page stays (honest UI: no
 * address leads to an empty view).
 */
import { OUTBOUND_ROOT } from './outboundRoot'

export const FBA_HOME = `${OUTBOUND_ROOT}/fba`
const AUTOMATION = `${FBA_HOME}/automation`

export const FBA_HOME_VIEWS = ['today', 'shipments', 'proposals', 'skus', 'rules', 'runs'] as const
export type FbaHomeView = (typeof FBA_HOME_VIEWS)[number]
/** The views the home draws today. The unit that builds a view adds it here, in its last commit. */
export const FBA_HOME_LIVE_VIEWS: readonly FbaHomeView[] = FBA_HOME_VIEWS

/** Where an old FBA automation address goes now (workspace-free), or null to stay. `path` is workspace-free. */
export function fbaLegacyRedirect(path: string, query: URLSearchParams, live: readonly FbaHomeView[] = FBA_HOME_LIVE_VIEWS): string | null {
  const clean = path.replace(/\/+$/, '')
  if (clean !== AUTOMATION && !clean.startsWith(`${AUTOMATION}/`)) return null
  const rest = clean.slice(AUTOMATION.length)
  const to = (view: FbaHomeView | null, extra: Record<string, string | null> = {}) => {
    if (view && !live.includes(view)) return null
    const q = new URLSearchParams()
    if (view && view !== 'today') q.set('view', view)
    for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v)
    const s = q.toString()
    return s ? `${FBA_HOME}?${s}` : FBA_HOME
  }
  const draft = /^\/drafts\/([^/]+)$/.exec(rest)
  if (draft) return to('shipments', { plan: decodeURIComponent(draft[1]) })
  if (rest === '/skus') return to('skus', { sku: query.get('calc') })
  if (rest === '/runs') return to('runs')
  if (rest === '/settings') return to('rules', { rule: 'settings' })
  if (rest === '/rules/new') return to('rules', { rule: 'new' })
  if (rest === '') {
    const tab = (query.get('tab') ?? '').trim().toLowerCase()
    if (tab === 'skus') return to('skus', { band: query.get('band'), sku: query.get('calc') })
    if (tab === 'rules') return to('rules')
    return to('proposals')
  }
  return null
}
