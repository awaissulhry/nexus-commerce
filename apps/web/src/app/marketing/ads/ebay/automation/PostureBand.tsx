'use client'

/**
 * ER3.2 (delta 8) — the posture band, decompressed from v1's single cramped
 * flex row into three labelled segments: Posture · Monthly ceilings · Kill
 * switch, plus the digest cross-link the critique flagged as missing.
 */
import Link from '@/lib/workspaces/Link'
import { Button, Input, Pill } from '@/design-system/primitives'
import { useEffect, useState } from 'react'
import { postEbayAds, eurC } from '../_lib'
import { pillTone } from '../../_shared/pillTone'
import { lostWords } from '../../_shared/lostWords'
import type { Said } from '../../rules-automation/_rules/inOrder'
import { StepUp } from '../../rules-automation/_rules/StepUp'

export interface StatePayload {
  state: { globalMode: string; halted: boolean; haltReason: string | null }
  ceilings: Array<{ marketplace: string; mtdCents?: number; capCents?: number; pct: number }>
}

const MODE_HELP: Record<string, string> = {
  OFF: 'Engine dormant — nothing evaluates',
  SUGGEST: 'Proposals only — autopilot rules downgrade to suggestions',
  AUTO: 'Rule modes decide — PROPOSE suggests, AUTOPILOT applies within guardrails',
}

const RANK = ['OFF', 'SUGGEST', 'AUTO'], WORD: Record<string, string> = { OFF: 'Off', SUGGEST: 'Suggest', AUTO: 'Auto' }
export function PostureBand({ state, busy, act }: {
  state: StatePayload | null
  busy: boolean
  act: (fn: () => Promise<unknown>, done?: string) => Promise<void>
}) {
  const [capInput, setCapInput] = useState('300')
  useEffect(() => {
    const cap = state?.ceilings.find((c) => c.marketplace === 'EBAY_IT')
    if (cap?.capCents != null) setCapInput(String(Math.round(cap.capCents / 100)))
  }, [state])

  // Down goes at once. Up lets rules do more on all of eBay: that is looked at and ticked first.
  const [up, setUp] = useState<string | null>(null), now = state?.state.globalMode
  const to = async (m: string): Promise<Said> => { try { await postEbayAds('/automation/state', { globalMode: m }); return null } catch (e) { return e instanceof TypeError ? { words: lostWords(), lost: true } : (e as Error).message } }
  return (
    <div className="eb-posture-band">
      {up && now !== undefined && <StepUp onChanged={() => {}} onClose={() => { setUp(null); void act(async () => undefined) }} up={{
        id: 'ebay', name: 'eBay automation', what: 'The switch of eBay', now: WORD[now] ?? now, next: WORD[up]!, note: MODE_HELP[up]!, ack: up === 'AUTO' ? 'I understand: rules on Auto change my eBay ads by themselves.' : 'I understand: rules may do more than now.',
        save: () => to(up), back: () => to(now),
      }} />}
      <section className="eb-posture-seg" aria-label="Posture">
        <h4>Posture</h4>
        <div className="eb-posture-dial">
          {(['OFF', 'SUGGEST', 'AUTO'] as const).map((m) => (
            <Button key={m} active={state?.state.globalMode === m} aria-pressed={state?.state.globalMode === m} disabled={busy || !state}
 title={MODE_HELP[m]}
 onClick={() => (now !== undefined && RANK.indexOf(m) > RANK.indexOf(now) ? setUp(m) : void act(() => postEbayAds('/automation/state', { globalMode: m }), `mode → ${m}`))}>
              {m === 'OFF' ? 'Off' : m === 'SUGGEST' ? 'Suggest' : 'Auto'}
            </Button>
          ))}
        </div>
        <p className="eb-posture-hint">{MODE_HELP[state?.state.globalMode ?? 'OFF']}</p>
      </section>

      <section className="eb-posture-seg" aria-label="Monthly ceilings">
        <h4>Monthly ceilings</h4>
        <div className="eb-posture-ceil">
          {state?.ceilings.map((cl) => (
            <Pill tone={pillTone(cl.pct >= 80 ? 'warn' : 'arch')} title="MTD attributed ad fees vs the monthly cap (General has no native cap — this is it)">
              {cl.marketplace.replace('EBAY_', '')}: {eurC(cl.mtdCents)} / {eurC(cl.capCents)} · {cl.pct}%
            </Pill>
          ))}
          <label className="eb-posture-caplbl">EBAY_IT €
            <Input style={{ width: 76 }} fieldClassName="eb-gap-l" type="number" min={10} value={capInput} onChange={(e) => setCapInput(e.target.value)} aria-label="EBAY_IT monthly ceiling, euros" />
          </label>
          <Button size="sm" disabled={busy}
 onClick={() => void act(() => postEbayAds('/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: Math.round(Number(capInput) * 100) }), 'ceiling saved')}>
            Save
          </Button>
        </div>
        <p className="eb-posture-hint">Attributed fees month-to-date; automation halts at 100%.</p>
      </section>

      <section className="eb-posture-seg" aria-label="Kill switch">
        <h4>Kill switch</h4>
        <Button disabled={busy || state?.state.halted}
 onClick={() => void act(() => postEbayAds('/automation/state', { halted: true, haltReason: 'operator kill switch' }), 'HALTED')}>
          ⛔ Halt everything
        </Button>
        <p className="eb-posture-hint">
          {state?.state.halted ? `Halted — ${state.state.haltReason ?? 'no reason recorded'}` : 'Stops every rule and pending apply instantly.'}
          {' · '}<Link href="/marketing/ads/changelog?view=weeks&chs=ebay" className="nds-btn link">Weekly digest →</Link>
        </p>
      </section>
    </div>
  )
}
