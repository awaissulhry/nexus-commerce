'use client'

/**
 * ER3.2 (delta 8) — the posture band, decompressed from v1's single cramped
 * flex row into three labelled segments: Posture · Monthly ceilings · Kill
 * switch, plus the digest cross-link the critique flagged as missing.
 */
import Link from '@/lib/workspaces/Link'
import { Listbox } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import { useEffect, useRef, useState } from 'react'
import { adsMarketName } from '@nexus/shared/ads-places'
import { postEbayAds } from '../_lib'
import { AdsLink } from '../../_frame'
import { ebayMarket } from '../../_shared/ebayMarket'
import { newInMonth } from '../../_shared/ebayMonth'
import { currencySymbol } from '../../_shell/adsMarkets'
import { money } from '../../campaigns/_grid/format'
import { haltWords, ruleCurrency } from './_lib/rules'
import { pillTone } from '../../_shared/pillTone'
import { StepUp, type Higher } from '../../rules-automation/_rules/StepUp'
import { ebayWrite, pressSwitch } from './_lib/press'

export interface StatePayload {
  state: { globalMode: string; halted: boolean; haltReason: string | null }
  ceilings: Array<{ marketplace: string; mtdCents?: number; newCents?: number; capCents?: number; pct: number; halted?: boolean; since?: string | null }>
}

const MODE_HELP: Record<string, string> = {
  OFF: 'No eBay rule looks or changes anything.',
  SUGGEST: 'Every rule asks you first, also one that stands on Auto.',
  AUTO: 'Each rule works by its own step: it asks you, or it works alone inside your limits.',
}

const WORD: Record<string, string> = { OFF: 'Off', SUGGEST: 'Ask me', AUTO: 'Auto' }
export const SITES = ['EBAY_IT', 'EBAY_DE', 'EBAY_FR', 'EBAY_ES', 'EBAY_GB']
export function PostureBand({ state, busy, act, raise }: {
  state: StatePayload | null
  /** "Raise the limit" was pressed for this market: its box is picked and waits for a number. */
  raise?: { market: string; n: number } | null
  busy: boolean
  act: (fn: () => Promise<unknown>, done?: string) => Promise<void>
}) {
  const [site, pickSite] = useState('EBAY_IT'), [typed, setTyped] = useState<string | null>(null), setSite = (m: string) => { pickSite(m); setTyped(null) }
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!raise) return; pickSite(raise.market); setTyped(null) }, [raise])
  // Only when the box shows the limit of that market: a number that changes after it was selected is not selected any more, and what a
  // person types is then put behind it (70 and 90 made 7090).
  const went = useRef<unknown>(null)
  useEffect(() => { if (!raise || went.current === raise || site !== raise.market || typed !== null) return; went.current = raise; box.current?.focus(); box.current?.select() }, [raise, site, typed])
  const cap = (m: string) => { const c = state?.ceilings.find((x) => x.marketplace === m)?.capCents; return c == null ? '' : String(Math.round(c / 100)) }
  // Down goes at once. Up lets rules do more on all of eBay: that is looked at and ticked first.
  const [up, setUp] = useState<Higher | null>(null)
  const press = (m: string) => void act(async () => {
    const asks = await pressSwitch(m)
    if (asks) setUp({
      id: 'ebay', name: 'eBay automation', what: 'The switch of eBay', now: WORD[asks.up] ?? asks.up, next: WORD[m]!, note: MODE_HELP[m]!, ack: m === 'AUTO' ? 'I understand: rules on Auto change my eBay ads by themselves.' : 'I understand: rules may do more than now.',
      save: () => ebayWrite('/automation/state', { globalMode: m }), back: () => ebayWrite('/automation/state', { globalMode: asks.up }),
    })
  })
  const rose = newInMonth(state?.ceilings, ruleCurrency)
  return (
    <div className="eb-posture-band">
      {up && <StepUp up={up} onChanged={() => {}} onClose={() => { setUp(null); void act(async () => undefined) }} />}
      <section className="eb-posture-seg" aria-label="The switch of eBay">
        <h4>The switch of eBay</h4>
        <div className="eb-posture-dial">
          {(['OFF', 'SUGGEST', 'AUTO'] as const).map((m) => (
            <Button key={m} active={state?.state.globalMode === m} aria-pressed={state?.state.globalMode === m} disabled={busy || !state}
 title={MODE_HELP[m]}
 onClick={() => press(m)}>
              {WORD[m]}
            </Button>
          ))}
        </div>
        <p className="eb-posture-hint">{MODE_HELP[state?.state.globalMode ?? 'OFF']}</p>
      </section>

      <section className="eb-posture-seg" aria-label="Money of this month">
        <h4>Money of this month</h4>
        <div className="eb-posture-ceil">
          {state?.ceilings.map((cl) => { const m = ebayMarket(cl.marketplace), cur = ruleCurrency(cl.marketplace); return (
            <Pill key={cl.marketplace} tone={pillTone(cl.pct >= 80 || cl.halted ? 'warn' : 'arch')} title={cl.mtdCents == null ? 'How much of your limit the ad fees of this month are' : 'Ad fees of this month, and your limit'}>
              {adsMarketName(m)}{cl.halted ? ' stopped' : ''}{[cl.mtdCents == null || cl.capCents == null ? null : `${money(cl.mtdCents, cur)} of ${money(cl.capCents, cur)}`, cl.halted ? null : `${cl.pct}%`].filter(Boolean).map((t, i) => (i ? `, ${t}` : `: ${t}`))}
            </Pill>
          ) })}
          {state && !state.ceilings.length && <span className="eb-posture-hint">No market has a limit.</span>}
          <Listbox size="sm" width={150} ariaLabel="Market of the limit" value={site} onChange={setSite} options={SITES.map((m) => ({ value: m, label: adsMarketName(ebayMarket(m)) }))} />
          <Input ref={box} size="sm" style={{ width: 76 }} prefix={currencySymbol(ruleCurrency(site))} type="number" min={10} value={typed ?? cap(site)} onChange={(e) => setTyped(e.target.value)} aria-label={`Limit of a month, ${adsMarketName(ebayMarket(site))}`} />
          <Button size="sm" disabled={busy || !(Number(typed ?? cap(site)) >= 10)} onClick={() => void act(async () => { await postEbayAds('/automation/ceilings', { marketplace: site, monthlyCapCents: Math.round(Number(typed ?? cap(site)) * 100) }); setTyped(null) }, 'The limit is saved.')}>Save</Button>
        </div>
        {rose && <p className="eb-posture-hint">{rose}</p>}
        <p className="eb-posture-hint">At 100% Nexus stops in that market, until the 1st or a higher limit. The other markets and all ads go on. All limits of all shops: <AdsLink className="ads-link" href="/marketing/ads/budget-manager">Budget Manager</AdsLink></p>
      </section>

      <section className="eb-posture-seg" aria-label="Stop everything">
        <h4>Stop everything</h4>
        <Button disabled={busy || state?.state.halted}
 onClick={() => void act(() => postEbayAds('/automation/state', { halted: true, haltReason: 'operator kill switch' }), 'All eBay rules are stopped')}>
          Stop all eBay rules
        </Button>
        <p className="eb-posture-hint">
          {state?.state.halted ? haltWords(state.state.haltReason) : 'It stops at once. Your ads go on.'}
          {' · '}<Link href="/marketing/ads/changelog?view=weeks&chs=ebay" className="nds-btn link">The week of eBay</Link>
        </p>
      </section>
    </div>
  )
}
