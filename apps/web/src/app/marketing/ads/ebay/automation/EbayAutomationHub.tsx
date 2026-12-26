'use client'

/**
 * ER3.2 — Rules & Automation hub shell (C1: folder-per-page, file-per-tab).
 * Header + posture band + tabs; each tab owns its data. The v1 monolith
 * (EbayAutomationClient) is dissolved into tabs/ + rules/ + _lib/.
 */
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { AdsPageHeader } from '../../_shell/AdsPageHeader'
import '../ebay.css'
import { postEbayAds, getEbayAds, useWriteMode, SandboxBanner } from '../_lib'
import { PostureBand, type StatePayload } from './PostureBand'
import { RulesTab } from './tabs/RulesTab'
import { SuggestionsTab } from './tabs/SuggestionsTab'
import { AppliedTab } from './tabs/AppliedTab'
import { DriftTab } from './tabs/DriftTab'
import { Button } from '@/design-system/primitives'
import { Banner, Tabs } from '@/design-system/components'
import { StepUp, type Higher } from '../../rules-automation/_rules/StepUp'
import { ebayWrite, haltNow } from './_lib/press'

const TABS = [
  { key: 'rules', label: 'Rules' },
  { key: 'suggestions', label: 'Suggestions' },
  { key: 'applied', label: 'Applied' },
  { key: 'drift', label: 'Drift' },
]

export function EbayAutomationHub() {
  const writeMode = useWriteMode()
  // ER3.5 — digest deep links: ?tab=suggestions&highlight=<proposalId>
  const sp = useSearchParams()
  const urlTab = sp.get('tab')
  const highlightId = sp.get('highlight')
  const [tab, setTab] = useState(TABS.some((t) => t.key === urlTab) ? urlTab! : 'rules')
  const [state, setState] = useState<StatePayload | null>(null)
  const [counts, setCounts] = useState<{ suggestions: number; drift: number }>({ suggestions: 0, drift: 0 })
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [bump, setBump] = useState(0) // tabs reload when a cross-tab action lands

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(null), 5000) }, [])

  const reloadShell = useCallback(async () => {
    try {
      const [s, p, d] = await Promise.all([
        getEbayAds<StatePayload>('/automation/state'),
        getEbayAds<{ proposals: unknown[] }>('/automation/proposals?status=PENDING'),
        getEbayAds<{ drifts: unknown[] }>('/reconciliation'),
      ])
      setState(s); setCounts({ suggestions: p.proposals.length, drift: d.drifts.length })
    } catch (e) { say((e as Error).message) }
  }, [say])
  useEffect(() => { void reloadShell() }, [reloadShell, bump])

  const act = useCallback(async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try { await fn(); if (done) say(done); setBump((b) => b + 1) } catch (e) { say((e as Error).message) } finally { setBusy(false) }
  }, [say])

  // Started again, every rule on Auto works at once: that is looked at and ticked first.
  const [up, setUp] = useState<Higher | null>(null)
  const resume = () => void act(async () => {
    const now = await haltNow()
    if (now) setUp({
      id: 'ebay', name: 'eBay automation', what: 'The stop of eBay', ask: 'Start eBay again?', yes: 'Yes, start it', now: 'Stopped', next: 'Running', note: now.note, ack: 'I understand: rules on Auto change my eBay ads by themselves again.',
      save: () => ebayWrite('/automation/state', { halted: false }), back: () => ebayWrite('/automation/state', { halted: true, haltReason: now.reason ?? 'operator kill switch' }),
    })
  })

  return (
    <div className="h10-rules-page eb-root">
      <AdsPageHeader
        channel="ebay"
        title="eBay Rules & Automation"
        subtitle="Rules propose; you approve — or grant autopilot within hard margin guardrails. Everything is audited and reversible."
        markets={['EBAY_IT']} market="EBAY_IT" onMarketChange={() => {}}
        showDataSync={false} showDateRange={false}
        primaryAction={{ label: 'Evaluate now', onClick: () => void act(() => postEbayAds('/automation/evaluate', {}), 'evaluation run') }}
      />
      <SandboxBanner mode={writeMode} />

      {state?.state.halted && (
        <div className="eb-halted"><Banner tone="danger" title="Automation HALTED" action={<Button size="sm" onClick={resume}>Resume…</Button>}>{state.state.haltReason ?? 'no reason recorded'}</Banner></div>
      )}
      {up && <StepUp up={up} onChanged={() => {}} onClose={() => { setUp(null); setBump((b) => b + 1) }} />}

      <PostureBand state={state} busy={busy} act={act} />

      {/* The count keeps its own `.h10-cd-new` badge rather than the DS `count` pill: this one
          is an attention marker (blue on blue-50) and `.nds-tab-count` is a neutral grey total. */}
      <Tabs
        size="lg"
        className="eb-tabs hub"
        active={tab}
        onChange={setTab}
        tabs={TABS.map((t) => ({
          id: t.key,
          label: <>
            {t.label}
            {t.key === 'suggestions' && counts.suggestions > 0 && <span className="h10-cd-new">{counts.suggestions}</span>}
            {t.key === 'drift' && counts.drift > 0 && <span className="h10-cd-new">{counts.drift}</span>}
          </>,
        }))}
      />

      {tab === 'rules' && <RulesTab busy={busy} act={act} bump={bump} />}
      {tab === 'suggestions' && <SuggestionsTab busy={busy} act={act} bump={bump} highlightId={highlightId} />}
      {tab === 'applied' && <AppliedTab busy={busy} act={act} bump={bump} />}
      {tab === 'drift' && <DriftTab busy={busy} act={act} bump={bump} />}

      {toast && <div className="h10-am-toast" role="status">{toast}</div>}
    </div>
  )
}
