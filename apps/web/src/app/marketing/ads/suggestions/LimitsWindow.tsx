'use client'

/**
 * The limits of a kind, and the step of each of its rules. The bid limits of a market hold for every bid that Nexus writes (the
 * write gate); the other numbers stand in each rule, so here they are only shown. A step is saved at once, as on the page of the
 * rules; "Auto" opens its own look first.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { AdsTodayAsk, AdsTodayKind, AdsTodayKindLine, AdsTodayRule, AdsTodayStep } from '@nexus/shared/ads-today'
import { Banner, Field } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Input, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { useAdsMarketplace } from '../_shell/MarketplaceContext'
import { money } from '../campaigns/_manager/format'
import { getJson } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { NotRead } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { Table } from '../_parts/Table'
import { Planned } from '../_parts/Planned'
import { currencySymbol } from '../rules-automation/bid/_shared/format'
import { serverWords } from '../_shared/serverWords'
import { StepIs, StepPick, stepWord } from '../_today/Step'
import { KIND_LABEL } from './ask'
import { KIND_PAGE, ruleOf } from './links'
import { saveStep } from './step'
import { limitsOf, stepsWords } from './Steps'

interface Policy { grain: string; scopeId: string; minBidCents: number | null; maxBidCents: number | null }
interface Band { min: string; max: string }
const shown = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2))
/** A price a person wrote: null is "no limit". */
export function centsOf(t: string): number | null | 'bad' { const s = t.replace(/[€£$\s]/g, '').replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 'bad' }
export function bandBad(b: Band): string | null {
  const low = centsOf(b.min), high = centsOf(b.max)
  return low === 'bad' || high === 'bad' ? 'Write a price, or leave it empty' : low !== null && high !== null && low > high ? 'The lowest is over the highest' : null
}

export function LimitsWindow({ kind, onKind, kinds, error, onRetry, asks, held, onClose, onAuto, onSaid, onChanged }: {
  kind: AdsTodayKind; onKind: (k: AdsTodayKind) => void; kinds: readonly AdsTodayKindLine[] | null; error: string | null; onRetry: () => void
  /** The questions that wait: how many are over a limit. */ asks: readonly AdsTodayAsk[]
  held: string | null; onClose: () => void; onAuto: (r: AdsTodayRule, kind: AdsTodayKind) => void; onSaid: (words: string, bad?: boolean) => void; onChanged: () => void
}) {
  const { readMarkets, currencyOf } = useAdsMarketplace(), k = kinds?.find((x) => x.kind === kind) ?? null
  const [was, setWas] = useState<{ band: Record<string, Band>; goal: string } | null>(null), [band, setBand] = useState<Record<string, Band>>({}), [goal, setGoal] = useState(''), [failed, setFailed] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [no, setNo] = useState<string | null>(null)
  const markets = readMarkets.join(',')
  const read = useCallback(async () => {
    setFailed(null)
    try {
      const [p, s] = await Promise.all([getJson<{ policies?: Policy[] }>('/advertising/bid-policies'), getJson<{ defaultTargetAcosPct?: number | null }>('/advertising/automation/state')])
      const now = Object.fromEntries(markets.split(',').filter(Boolean).map((m) => { const row = p.policies?.find((x) => x.grain === 'MARKET' && x.scopeId === m); return [m, { min: shown(row?.minBidCents), max: shown(row?.maxBidCents) }] })), pct = s.defaultTargetAcosPct == null ? '' : String(s.defaultTargetAcosPct)
      setWas({ band: now, goal: pct }); setBand(now); setGoal(pct)
    } catch (e) { setFailed((e as Error).message) }
  }, [markets])
  useEffect(() => { void read() }, [read])
  const changed = useMemo(() => Object.keys(band).filter((m) => was && (band[m]!.min !== was.band[m]?.min || band[m]!.max !== was.band[m]?.max)), [band, was]), goalBad = goal.trim() !== '' && !(Number.isInteger(Number(goal)) && Number(goal) >= 1 && Number(goal) <= 500), bad = changed.some((m) => bandBad(band[m]!)) || goalBad, dirty = changed.length > 0 || (!!was && goal.trim() !== was.goal)
  const over = (m: string) => { const top = centsOf(band[m]?.max ?? ''); return typeof top === 'number' ? asks.filter((a) => a.kind === 'bid' && a.channel === 'amazon' && a.market === m && a.next?.unit === 'money' && Number(a.next.v) > top).length : 0 }

  const send = async (method: string, path: string, body?: Record<string, unknown>) => { const r = await post({ method, path: `/api/advertising/${path}`, ...(body ? { body } : {}) }), b = r.body as { error?: string }; return r.status < 300 || (method === 'DELETE' && r.status === 404) ? null : serverWords(b.error, { status: r.status }) }
  const save = async () => {
    setBusy('save'); setNo(null)
    try {
      for (const m of changed) {
        const min = centsOf(band[m]!.min) as number | null, max = centsOf(band[m]!.max) as number | null
        const why = min === null && max === null ? await send('DELETE', `bid-policies?grain=MARKET&scopeId=${m}`) : await send('PUT', 'bid-policies', { grain: 'MARKET', scopeId: m, label: `${m} market bid band`, minBidCents: min, maxBidCents: max })
        if (why) { setNo(`${marketName(m)}: ${why}`); return }
      }
      if (was && goal.trim() !== was.goal) { const why = await send('POST', 'automation/default-target-acos', { pct: goal.trim() === '' ? null : Number(goal) }); if (why) { setNo(why); return } }
      await read(); onSaid('The limits are saved. They count from the next change on.'); onChanged()
    } catch { setNo('No answer from Nexus. Look at the limits again before you save once more') } finally { setBusy(null) }
  }
  const cut = async () => { setBusy('cut'); setNo(null); try { const why = await send('POST', 'suggestions/enforce-max-bid', {}); if (why) setNo(why); else { onSaid('The questions over your highest bid ask for that bid now.'); onChanged() } } catch { setNo('No answer from Nexus') } finally { setBusy(null) } }
  const step = async (r: AdsTodayRule, next: AdsTodayStep) => {
    if (next === 'AUTO') { onAuto(r, kind); return }
    setBusy(r.id); setNo(null)
    const why = await saveStep(r, next)
    setBusy(null)
    if (why) setNo(`“${r.name}”: ${why}`); else { onSaid(`“${r.name}” is on ${stepWord(next)} now.`); onChanged() }
  }
  const page = KIND_PAGE[kind], many = Object.keys(band).reduce((n, m) => n + over(m), 0)
  return (
    <DetailModal open fixedHeight onClose={onClose} title="Limits and rules" subtitle="How far Nexus may go with each kind of change. A person can always go further by hand." activeTab={kind} onTabChange={(t) => { setNo(null); onKind(t as AdsTodayKind) }} tabs={(Object.keys(KIND_LABEL) as AdsTodayKind[]).map((id) => ({ id, label: KIND_LABEL[id] }))}
      footer={kind === 'bid' ? <><span className="ads-sub">A limit works for all rules, goals and the Brain, from the next change on.</span><span className="ads-grow" /><Button onClick={onClose}>{dirty ? 'Cancel' : 'Close'}</Button><Button variant="primary" heldReason={held ?? (bad ? 'One number is not right yet' : dirty ? null : 'Nothing is changed')} disabled={busy === 'save'} onClick={() => void save()}><Swap now={busy === 'save' ? 'Saving…' : 'Save'} all={['Saving…']} /></Button></> : <><span className="ads-sub">A step is saved as soon as you pick it. Each change is in the change log.</span><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="ads-col ads-gap">
        {no && <Banner tone="danger" title="Not saved">{no}</Banner>}
        <div className="ads-row"><h4 className="ads-h">{KIND_LABEL[kind]}: how far may Nexus go?</h4>{k && <><StepIs step={k.step} /><span className="ads-sub">{stepsWords(k)}</span></>}<span className="ads-grow" /><Planned>One step for all of them: </Planned></div>
        {kind === 'bid' && (failed ? <NotRead what="Your limits" onRetry={() => void read()}>{failed}</NotRead> : !was ? <Skeleton height={180} /> : <>
          <div className="ads-t-four">
            <Field label="Goal for the ACoS" hint="When a campaign has none of its own" error={goalBad ? 'A whole number from 1 to 500' : undefined}><Input suffix="%" inputMode="numeric" maxLength={3} value={goal} onChange={(e) => setGoal(e.target.value)} disabled={!!held} placeholder="None" /></Field>
            <Field label="Biggest step, most changes a day" hint="Each rule has its own"><span className="ads-t-stepis">{k ? limitsOf(k).filter((x) => /step|changes/.test(x)).map((x) => x.replace(/^Biggest step /, '').replace(/^Most changes a day /, '')).join(' · ') || 'No limit in a rule' : '…'}</span></Field>
            <Field label="Live bids over a limit" hint="They stay as they are"><span className="ads-t-stepis"><Planned>Pull them down</Planned></span></Field>
          </div>
          <Table label="Bid limits by market" columns={['Market', 'Lowest bid', 'Highest bid', 'Waiting questions over it']} widths={['24%', '22%', '22%', '32%']} align={[undefined, undefined, undefined, undefined]} rows={Object.keys(band).map((m) => {
            const why = bandBad(band[m]!), sign = currencySymbol(currencyOf(m) ?? 'EUR'), n = over(m), put = (x: Partial<Band>) => setBand((b) => ({ ...b, [m]: { ...b[m]!, ...x } }))
            return { id: m, cells: [<b key="b">{marketName(m)}</b>, <Input key="l" size="sm" prefix={sign} inputMode="decimal" maxLength={7} placeholder="None" disabled={!!held} value={band[m]!.min} aria-invalid={!!why || undefined} aria-label={`${marketName(m)} lowest bid`} onChange={(e) => put({ min: e.target.value })} />, <Input key="h" size="sm" prefix={sign} inputMode="decimal" maxLength={7} placeholder="None" disabled={!!held} value={band[m]!.max} aria-invalid={!!why || undefined} aria-label={`${marketName(m)} highest bid`} onChange={(e) => put({ max: e.target.value })} />, why ? <span key="n" className="ads-small ads-t-bad">{why}</span> : n ? <span key="n">{n}, to {band[m]!.max ? money(centsOf(band[m]!.max) as number, currencyOf(m)) : ''}</span> : <span key="n" className="ads-muted">None</span>] }
          })} />
          <div className="ads-row"><span className="ads-sub">Bids that are live now are not pulled in. Questions that wait can be cut to your highest bid.</span>{many > 0 && <Button size="sm" heldReason={held ?? (changed.length ? 'Save the new limit first' : null)} disabled={busy === 'cut'} onClick={() => void cut()}><Swap now={busy === 'cut' ? 'Cutting…' : `Cut ${many} to the highest bid`} all={['Cutting…']} /></Button>}</div>
          <p className="ads-sub">A product, a portfolio or a campaign may have its own limits. Then those count, not these. You set them in the Ad Manager.</p>
        </>)}
        {kind !== 'bid' && kind !== 'ai' && kind !== 'other' && k && <p className="ads-sub">{limitsOf(k).length ? <><b>The limits of its rules:</b> {limitsOf(k).join(' · ')}. </> : ''}Each rule has its own limits: open the rule to change them. <Planned>One limit for all rules: </Planned></p>}
        {kind === 'block' && <p className="ads-sub">No rule may block one of your protected words. The list stands on <AdsLink className="ads-link" href={`${KIND_PAGE.block!.href}?protected=1`}>Negative targeting</AdsLink>.</p>}
        {kind === 'ai' && <p className="ads-sub">Each goal has its own ACoS goal, lowest and highest bid, and money a day. Change them in the goal. A goal can change bids and budgets. For anything else it only writes an idea: then there is No and Quiet, but no Yes.</p>}
        {kind === 'other' && <p className="ads-sub">Claude and the helpers may only ask. What they may ask for stands in Approvals.</p>}
        <h4 className="ads-h">The {kind === 'ai' ? 'goals' : 'rules'} behind it</h4>
        {error ? <NotRead what="The rules" onRetry={onRetry}>This does not mean that none runs. {error}</NotRead> : !k ? <Skeleton height={160} /> : !k.rules.length ? <p className="ads-sub">There is none yet.</p>
          : <Table label="Rules" columns={['Rule', 'You said, 30 days', 'How far', 'Auto']} widths={['34%', '20%', '170px', undefined]} align={[undefined, undefined, undefined, undefined]} rows={k.rules.map((r) => {
            const href = ruleOf(kind, { id: r.id, ebay: r.channel === 'ebay', goal: r.from === 'goal' })
            return { id: r.id, cells: [
              <span key="b" className="ads-two-line"><b>{href ? <AdsLink className="ads-link" href={href}>{r.name}</AdsLink> : r.name}</b><em>{r.channel === 'ebay' ? 'eBay' : r.from === 'goal' ? 'AI goal' : 'Amazon'}{r.alone7d ? ` · ${r.alone7d} done alone, 7 days` : ''}</em></span>,
              r.yes + r.no ? `${r.yes} yes, ${r.no} no` : <span key="y" className="ads-muted">Nothing yet</span>,
              r.from === 'goal' ? <StepIs key="p" step={r.step} /> : <StepPick key="p" value={r.step} busy={busy === r.id} onChange={(s) => void step(r, s)} name={r.name} width={150} held={{ ...(r.closed ? { AUTO: r.closed } : {}), ...(r.channel === 'ebay' ? { WATCH: 'eBay rules have no Watch: pick Ask me' } : {}), ...(held ? { OFF: held, WATCH: held, ASK: held, AUTO: held } : {}) }} />,
              r.from === 'goal' ? <span key="o" className="ads-sub">Set it in the goal</span> : r.step === 'AUTO' ? <Tag key="o" tone="positive">Runs alone</Tag> : <span key="o" className="ads-sub">{r.closed ?? (r.step === 'OFF' ? 'Off' : 'May run alone')}</span>,
            ] }
          })} />}
        {page && <div><Button size="sm" variant="link" asChild><AdsLink href={page.href}>Open the page {page.name} <ExternalLink size={12} aria-hidden /></AdsLink></Button></div>}
      </div>
    </DetailModal>
  )
}
