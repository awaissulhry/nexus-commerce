'use client'

/**
 * ER3.2 — Rules & Automation hub shell (C1: folder-per-page, file-per-tab).
 * Header + posture band + tabs; each tab owns its data. The v1 monolith
 * (EbayAutomationClient) is dissolved into tabs/ + rules/ + _lib/.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import '../ebay.css'
import { postEbayAds, getEbayAds, useWriteMode, SandboxBanner } from '../_lib'
import { PostureBand, type StatePayload } from './PostureBand'
import { RulesTab } from './tabs/RulesTab'
import { DriftTab } from './tabs/DriftTab'
import { Button } from '@/design-system/primitives'
import { Banner, Tabs } from '@/design-system/components'
import { AdsLink, AdsPage } from '../../_frame'
import { RefreshCw } from 'lucide-react'
import { StepUp, type Higher } from '../../rules-automation/_rules/StepUp'
import { ebayWrite, haltNow, startEbay } from './_lib/press'
import { haltWords } from './_lib/rules'
import { ebayMarket } from '../../_shared/ebayMarket'
import { heldMarkets, heldOf, heldSays, heldTitle } from '../../_shared/ebayMonth'
import { CLEARLY_UNDER, limitRose, roseWords } from '@nexus/shared/ads-ebay-stop'

const TABS = [
  { key: 'rules', label: 'Rules' },
  { key: 'drift', label: 'Changed at eBay' },
]

export function EbayAutomationHub() {
  const writeMode = useWriteMode()
  const sp = useSearchParams()
  const urlTab = sp.get('tab')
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
      is: { save: 'Running', back: 'Stopped again' }, save: startEbay, back: () => ebayWrite('/automation/state', { halted: true, haltReason: now.reason ?? 'operator kill switch' }),
    })
  })

  const held = heldOf(state?.ceilings), names = heldMarkets(state?.ceilings), [raise, setRaise] = useState<{ market: string; n: number } | null>(null), isNew = held.some((c) => c.mtdCents != null && c.capCents != null && limitRose({ mtdCents: c.mtdCents, newCents: c.newCents, capCents: c.capCents }))
  // Another page sent the person here to raise a limit: the pointer goes into that box, once the limits are read (the box is full then).
  const wants = sp.get('raise'), wanted = held.find((c) => ebayMarket(c.marketplace) === ebayMarket(wants ?? '')) ?? held[0], went = useRef<string | null>(null)
  useEffect(() => { if (!wants || !wanted || went.current === wants) return; went.current = wants; setRaise({ market: wanted.marketplace, n: 1 }) }, [wants, wanted])
  return (
    <AdsPage title="eBay rules" subtitle="A rule asks you, or works alone inside your limits. You see each change, and you can take it back." actions={<Button size="sm" onClick={() => void act(() => postEbayAds('/automation/evaluate', {}), 'The rules looked.')} title="Every rule that is on looks now. One on Auto may change your ads"><RefreshCw size={13} aria-hidden /> Look now</Button>}>
    <div className="h10-rules-page eb-root">
      <SandboxBanner mode={writeMode} />

      {state?.state.halted && (
        <div className="eb-halted"><Banner tone="danger" title="All eBay rules are stopped" action={<Button size="sm" onClick={resume}>Start again…</Button>}>{haltWords(state.state.haltReason)}</Banner></div>
      )}
      {names && (
        <div className="eb-halted"><Banner tone="warning" title={heldTitle(names, held.length)} action={<Button size="sm" onClick={() => setRaise((r) => ({ market: held[0]!.marketplace, n: (r?.n ?? 0) + 1 }))}>Raise the limit…</Button>}>{heldSays(held.length, !!state?.state.halted)}{roseWords(isNew)}{held.some((c) => c.pct < 100) && ` eBay corrected a sum down: when it stays under ${CLEARLY_UNDER * 100}% of its limit, the market starts by itself the next day.`}</Banner></div>
      )}
      {up && <StepUp up={up} onChanged={() => {}} onClose={() => { setUp(null); setBump((b) => b + 1) }} />}

      <PostureBand state={state} busy={busy} act={act} raise={raise} />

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
            {t.key === 'drift' && counts.drift > 0 && <span className="h10-cd-new">{counts.drift}</span>}
          </>,
        }))}
      />

      {/* The questions of these rules, and what became of a yes, stand with all other questions. */}
      <p className="nds-field-hint">{counts.suggestions > 0 ? `${counts.suggestions} ${counts.suggestions === 1 ? 'question waits' : 'questions wait'} for a yes or no. ` : 'No question waits. '}<AdsLink href="/marketing/ads/suggestions?chs=ebay">Open Suggestions</AdsLink>{' · '}<AdsLink href="/marketing/ads/suggestions?chs=ebay&view=you">Done by you</AdsLink></p>

      {tab === 'rules' && <RulesTab busy={busy} act={act} bump={bump} />}
      {tab === 'drift' && <DriftTab busy={busy} act={act} bump={bump} />}

      {toast && <div className="h10-am-toast" role="status">{toast}</div>}
    </div>
    </AdsPage>
  )
}
