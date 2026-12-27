'use client'

/**
 * Bulk operations › Automation (`/bulk-operations/automation`, AUTO-1; boards Automation-rules, Automation-approvals).
 * The area's frame (crumbs "Products › Bulk operations › Automation", the title, the subtitle with the rule counts and
 * "New rule"), then DS Tabs Rules · Listing rules (the rules of the old
 * page Products › Automation, 24 December 2026) · Runs · Waiting for approval. The address keeps the tab (`?tab=listings|runs|approvals`) and a
 * Runs filter on one rule (`?rule=<id>`).
 *
 * New rule and Edit open the rule editor (AUTO-2): `/bulk-operations/automation/new` and `/bulk-operations/automation/<id>`.
 */
import { useCallback, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Plus } from 'lucide-react'
import { Tabs, ToastProvider, tabPanelProps } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import RulesPanel from './RulesPanel'
import RunsPanel from './RunsPanel'
import ApprovalsPanel from './ApprovalsPanel'
import ListingRulesPanel from './ListingRulesPanel'
import { useListingRules } from './listingRules'
import { useApprovals, useRules } from './automationApi'
import { NEW_RULE_HREF } from './editorHref'
import { PRICE_RIGHT, automationSubtitle, tabOf, type AutomationTab } from './automationModel'
import s from './automation.module.css'

const TAB_BASE = 'automation'

export default function AutomationTabs() {
  return (
    <ToastProvider>
      <AutomationPage />
    </ToastProvider>
  )
}

function AutomationPage() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const { status, has } = useAuth()
  // Until sign-in is read the price right is unknown: the server still refuses; the page holds nothing it cannot know.
  const canPrice = status !== 'authed' || has(PRICE_RIGHT)

  const [tab, setTab] = useState<AutomationTab>(() => tabOf(params.get('tab')))
  const [ruleId, setRuleId] = useState<string | null>(() => params.get('rule'))
  const rules = useRules()
  const approvals = useApprovals()
  const listing = useListingRules()

  const address = useCallback((patch: Record<string, string | null>) => {
    const q = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(patch)) { if (v == null) q.delete(k); else q.set(k, v) }
    const qs = q.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [params, pathname, router])

  const choose = useCallback((id: string) => {
    const next = tabOf(id)
    setTab(next)
    address({ tab: next === 'rules' ? null : next, rule: next === 'runs' ? ruleId : null })
  }, [address, ruleId])

  const showRuns = useCallback((id: string | null) => {
    setRuleId(id)
    setTab('runs')
    address({ tab: 'runs', rule: id })
  }, [address])

  const ruleName = ruleId ? rules.rows?.find((r) => r.id === ruleId)?.name ?? null : null
  const waiting = approvals.rows ? approvals.rows.length : null

  return (
    <BulkOperationsFrame
      title="Automation"
      subtitle={automationSubtitle(rules.rows && listing.rows ? [...rules.rows, ...listing.rows] : null)}
      actions={(
        <div className={s.headerActions}>
          <Button asChild size="sm" variant="primary"><Link href={NEW_RULE_HREF}><Plus size={13} aria-hidden /> New rule</Link></Button>
        </div>
      )}
    >
      <div className={s.page}>
        <Tabs
          ariaLabel="Automation"
          idBase={TAB_BASE}
          tabs={[
            { id: 'rules', label: 'Rules', count: rules.rows ? rules.rows.length : null },
            { id: 'listings', label: 'Listing rules', count: listing.rows ? listing.rows.length : null },
            { id: 'runs', label: 'Runs' },
            { id: 'approvals', label: 'Waiting for approval', count: waiting },
          ]}
          active={tab}
          onChange={choose}
        />
        <div {...tabPanelProps(TAB_BASE, tab)} className={s.page}>
          {tab === 'rules' && <RulesPanel rules={rules} canPrice={canPrice} onShowRuns={showRuns} />}
          {tab === 'listings' && <ListingRulesPanel rules={listing} canPrice={canPrice} />}
          {tab === 'runs' && <RunsPanel ruleId={ruleId} ruleName={ruleName} onClearRule={() => showRuns(null)} onOpenApprovals={() => choose('approvals')} />}
          {tab === 'approvals' && <ApprovalsPanel approvals={approvals} canPrice={canPrice} />}
        </div>
      </div>
    </BulkOperationsFrame>
  )
}
