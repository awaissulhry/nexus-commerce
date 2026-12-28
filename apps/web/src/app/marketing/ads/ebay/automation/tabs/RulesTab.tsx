'use client'

/**
 * ER3.2 (delta 2) — glass-box rule cards: the trigger/action/guardrails that
 * v1 hid inside JSON render as sentences, with scope pill, last-run stats and
 * a row menu (Edit · Duplicate · Run now · Delete). Rule click = edit route.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from '@/lib/workspaces/navigation'
import { MoreHorizontal } from 'lucide-react'
import { postEbayAds, getEbayAds } from '../../_lib'
import { type AutomationRule, conditionSentence, actionSentence, ruleCurrency, scopeLabel } from '../_lib/rules'
import { pressRule } from '../_lib/press'
import { Button, Pill, Toggle } from '@/design-system/primitives'
import type { BidMode } from '../../../rules-automation/bid/rules/bidRulesModel'
import { EBAY_ID } from '../../../rules-automation/_rules/ebayRules'
import { saidOf } from '../../../rules-automation/_rules/inOrder'
import { saveEbayMode } from '../../../rules-automation/_rules/ruleApi'
import { higher, StepUp, type Higher } from '../../../rules-automation/_rules/StepUp'

function RuleMenu({ rule, busy, onRun, onDelete }: { rule: AutomationRule; busy: boolean; onRun: () => void; onDelete: () => void }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <span className="eb-rule-menu" ref={ref}>
      <Button size="sm" aria-label={`Actions for ${rule.name}`} onClick={() => setOpen((o) => !o)}><MoreHorizontal size={14} /></Button>
      {open && (
        <span className="h10-statusmenu eb-statusfix">
          <button type="button" onClick={() => { setOpen(false); router.push(`/marketing/ads/ebay/automation/rules/${rule.id}`) }}>Edit…</button>
          <button type="button" onClick={() => { setOpen(false); router.push(`/marketing/ads/ebay/automation/rules/new?from=${rule.id}`) }}>Copy…</button>
          <button type="button" disabled={busy || !rule.enabled} title={rule.enabled ? undefined : 'Switch the rule on first: a rule that is off does not look'} onClick={() => { setOpen(false); onRun() }}>Look now</button>
          <button type="button" className="danger" disabled={busy} onClick={() => { setOpen(false); onDelete() }}>Delete…</button>
        </span>
      )}
    </span>
  )
}

export function RulesTab({ busy, act, bump }: { busy: boolean; act: (fn: () => Promise<unknown>, done?: string) => Promise<void>; bump: number }) {
  const router = useRouter()
  const [rules, setRules] = useState<AutomationRule[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<AutomationRule | null>(null)

  const reload = useCallback(async () => {
    try { setRules((await getEbayAds<{ rules: AutomationRule[] }>('/automation/rules')).rules); setError(null) }
    catch (e) { setError((e as Error).message) }
  }, [])
  useEffect(() => { void reload() }, [reload, bump])
  /** Down goes at once; up only after the look and its tick. */
  const [up, setUp] = useState<Higher | null>(null)
  const press = (r: AutomationRule, change: Parameters<typeof pressRule>[1]) => void act(async () => {
    const asks = await pressRule(r.id, change), to = async (m: BidMode) => saidOf(await saveEbayMode(`${EBAY_ID}${r.id}`, m))
    if (asks) { const { now, next } = asks.up; setUp({ ...higher(r, now, next), save: () => to(next), back: () => to(now) }) }
  })

  if (error) return <div className="nds-card h10-cardstack" style={{ padding: 24 }}><p className="eb-be-hint">The rules could not be read. {error}</p></div>
  if (rules == null) return <div className="nds-card h10-cardstack" style={{ padding: 24 }}><p className="eb-be-hint">Loading rules…</p></div>

  return (
    <div className="nds-card h10-cardstack" style={{ padding: '6px 0' }}>
      {up && <StepUp up={up} onChanged={() => void reload()} onClose={() => setUp(null)} />}
      <div className="eb-rules-toolbar">
        <span className="eb-be-hint">{rules.length} rule{rules.length === 1 ? '' : 's'}. All conditions of a rule must fit at once. For “one or the other”, copy the rule.</span>
        <span style={{ flex: 1 }} />
        <Button variant="primary" size="sm" onClick={() => router.push('/marketing/ads/ebay/automation/rules/new')}>New rule</Button>
      </div>
      {rules.length === 0 ? (
        <div style={{ padding: '28px 18px', textAlign: 'center' }}>
          <p className="eb-empty-note">No rule yet. There are 6 ready ones: the rate goes down when it costs too much, never over what a sale earns, take out clicks without a sale, back in stock, stop a keyword that only costs, lower the bid of one nobody presses. They come switched off, and they ask you first.</p>
     <Button variant="primary" disabled={busy} onClick={() => void act(() => postEbayAds('/automation/presets/starter-pack', {}), '6 ready rules are here. All are off.')}>Bring the 6 ready rules</Button>
     <Button style={{ marginLeft: 8 }} onClick={() => router.push('/marketing/ads/ebay/automation/rules/new')}>New rule…</Button>
        </div>
      ) : rules.map((r) => {
        const last = r.executions?.[0]
        return (
          <div key={r.id} className="eb-rule-card">
            <div className="eb-rule-head">
              <Toggle
                checked={r.enabled}
                disabled={busy}
                aria-label={r.enabled ? `Switch ${r.name} off` : `Switch ${r.name} on`}
                onChange={() => press(r, { enabled: !r.enabled })}
              />
              <Button variant="link" inline className="eb-rule-name" onClick={() => router.push(`/marketing/ads/ebay/automation/rules/${r.id}`)} title="Open the rule">{r.name}</Button>
              <Pill
                tone={r.mode === 'AUTOPILOT' ? 'success' : 'neutral'}
                pressed={r.mode === 'AUTOPILOT'}
                disabled={busy}
                title="Press to change it. On Auto it works alone inside your limits, while the switch of eBay stands on Auto too"
                // A rule that is off only learns which step it will have: switching it on asks.
                onClick={() => press(r, { mode: r.mode === 'AUTOPILOT' ? 'PROPOSE' : 'AUTOPILOT' })}
              >
                {r.mode === 'AUTOPILOT' ? 'Auto' : 'Ask me'}
              </Pill>
              <Pill tone="neutral" title={r.scope?.campaignIds?.length ? 'It looks only at the campaigns you picked' : 'It looks at every campaign of this kind'}>{scopeLabel(r)}</Pill>
              <span className="eb-chip">{r.trigger.scope === 'CPS_AD' ? 'Rates of listings' : 'Keywords'}</span>
              {r.version != null && <span className="eb-chip" title="Each change of the rule is kept: you can bring an older one back in its window, under “History”">version {r.version}</span>}
              <span style={{ flex: 1 }} />
              <RuleMenu rule={r} busy={busy}
                onRun={() => void act(async () => {
                  const rep = await postEbayAds<{ evaluated: number; matched: number; proposed: number; applied: number }>('/automation/evaluate', { ruleId: r.id })
                  return rep
                }, `“${r.name}” looked.`)}
                onDelete={() => setConfirmDelete(r)} />
            </div>
            <p className="eb-rule-sentence">
              <b>When</b> {r.trigger.all.map((c) => conditionSentence(c, ruleCurrency(r.marketplace))).join(', and ')}: <b>{actionSentence(r.action)}</b>. Then it waits {r.cooldownHours} hours.
            </p>
            <p className="eb-rule-last">
              {last ? `Last look: ${last.evaluated} looked at, ${last.matched} fit, ${last.proposed} asked, ${last.applied} done${last.ruleVersion != null ? `, with version ${last.ruleVersion}` : ''}` : 'It never looked'}
              {r.lastEvaluatedAt && ` · ${new Date(r.lastEvaluatedAt).toLocaleString('en-GB')}`}
            </p>
            {confirmDelete?.id === r.id && (
              <p className="eb-rule-confirm" role="alert">
                Delete “{r.name}”? What it did goes with it. Its questions stay.
                <Button size="sm" disabled={busy} onClick={() => setConfirmDelete(null)}>Cancel</Button>
                <Button variant="danger" size="sm" disabled={busy}
 onClick={() => { setConfirmDelete(null); void act(() => postEbayAds(`/automation/rules/${r.id}`, {}, 'DELETE'), 'The rule is deleted.') }}>
                  Delete
                </Button>
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
