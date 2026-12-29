'use client'

/** AI › Spend: the limits, what AI cost for each use, the listings that cost the most, and the last questions. Read again every 30 seconds. */
import { useMemo } from 'react'
import { Banner, EmptyState, ProgressBar } from '@/design-system/components'
import { Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { productStudioPath } from '@/lib/products/studio-path'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { useRead } from '../../channels/_lib/api'
import { agoWords, count, momentWords, plural } from '../../channels/_lib/words'
import { SetCard, settingsStyles as s } from '../_shell/SettingsShell'
import { partStyles as p } from '../_parts/Lines'
import { limitWords, serviceWord, spendRows, stepWords, tokens, usd, useWords, type Named, type Posture, type RollupRow, type SpendRow, type Summary, type TopRow } from './aiModel'
import { NotRead } from './parts'
import c from './ai.module.css'

const EVERY = 30_000
interface Asked { id: string; provider: string; model: string; feature: string | null; inputTokens: number; outputTokens: number; costUSD: number; latencyMs: number | null; ok: boolean; errorMessage: string | null; createdAt: string }
const none = <span className={p.quiet}>—</span>
const bill = (row: RollupRow | null) => (row ? <>{usd(row.costUSD)} <span className={p.sub}>{count(row.calls)}×</span></> : none)
const spend = (head: string, name: (row: SpendRow) => string): PlainColumn<SpendRow>[] => [
  { id: 'name', head, grow: 1.4, min: 180, by: name, phone: 'title', draw: (r) => <b title={r.name}>{name(r)}</b> },
  { id: 'week', head: 'Last 7 days', width: 150, number: true, by: (r) => r.week?.costUSD ?? 0, draw: (r) => bill(r.week) },
  { id: 'month', head: 'Last 30 days', width: 150, number: true, by: (r) => r.month?.costUSD ?? 0, draw: (r) => bill(r.month) },
  { id: 'tokens', head: 'Tokens, 30 days', grow: 1, min: 170, number: true, help: 'A token is a piece of a word: what AI read, and what it wrote', by: (r) => (r.month ? r.month.inputTokens + r.month.outputTokens : null), draw: (r) => (r.month ? `${tokens(r.month.inputTokens)} read, ${tokens(r.month.outputTokens)} written` : none) },
]
const TOP: PlainColumn<TopRow>[] = [
  { id: 'product', head: 'Product', grow: 1.6, min: 220, phone: 'title', by: (r) => r.productName ?? r.productSku, draw: (r) => <span className={p.name}>{r.productId ? <Link className={c.link} href={productStudioPath(r.productId)}>{r.productName ?? r.productSku ?? 'A product without a name'}</Link> : <b>A product that is gone</b>}<span className={`${p.sub} ${p.mono}`}>{r.productSku}</span></span> },
  { id: 'step', head: 'Listing', width: 120, by: (r) => stepWords(r.status), draw: (r) => stepWords(r.status) },
  { id: 'channels', head: 'Channels', width: 92, number: true, by: (r) => r.channels, draw: (r) => r.channels },
  { id: 'asked', head: 'Questions', width: 98, number: true, by: (r) => r.aiCalls, draw: (r) => count(r.aiCalls) },
  { id: 'cost', head: 'AI cost', width: 110, number: true, first: 'desc', by: (r) => r.aiCostUSD, draw: (r) => usd(r.aiCostUSD) },
  { id: 'saved', head: 'Time saved', width: 130, number: true, help: 'A guess: minutes for each channel, in the money of an hour of work', by: (r) => (r.minutesSaved > 0 ? r.timeSavedUSD : null), draw: (r) => (r.minutesSaved > 0 ? <>{usd(r.timeSavedUSD)} <span className={p.sub}>{count(Math.round(r.minutesSaved))} min</span></> : none) },
  { id: 'roi', head: 'Worth', width: 90, number: true, help: 'Time saved for each dollar of AI', by: (r) => r.roi, draw: (r) => (r.roi === null ? none : `${r.roi >= 100 ? Math.round(r.roi) : r.roi.toFixed(1)}×`) },
]

export function Spend({ names }: { names: readonly Named[] }) {
  const services = useRead<{ killSwitch?: boolean; providers: Array<{ name: string; configured: boolean; defaultModel: string }> }>('/ai/providers', EVERY), limits = useRead<Posture>('/ai/usage/budget-posture', EVERY)
  const week = useRead<Summary>('/ai/usage/summary?days=7', EVERY), month = useRead<Summary>('/ai/usage/summary?days=30', EVERY), asked = useRead<{ rows: Asked[] }>('/ai/usage/recent?limit=50', EVERY)
  const top = useRead<{ rows: TopRow[]; rates: { hourlyUSD: number; minutesPerChannel: number }; totals: { aiCostUSD: number; timeSavedUSD: number } }>('/ai/usage/top-wizards?days=30&limit=10', EVERY)
  const uses = useMemo(() => week.data && month.data && spendRows(week.data.byFeature, month.data.byFeature), [week.data, month.data]), makers = useMemo(() => week.data && month.data && spendRows(week.data.byProvider, month.data.byProvider), [week.data, month.data])
  const useColumns = useMemo(() => spend('What for', (r) => useWords(r.name, names)), [names]), makerColumns = useMemo(() => spend('Service', (r) => serviceWord(r.name)), [])
  const last = useMemo<PlainColumn<Asked>[]>(() => [
    { id: 'when', head: 'When', width: 130, by: (r) => r.createdAt, first: 'desc', draw: (r) => <span title={momentWords(new Date(r.createdAt), new Date())}>{agoWords(new Date(r.createdAt), new Date())}</span> },
    { id: 'for', head: 'What for', grow: 1.2, min: 170, phone: 'title', by: (r) => useWords(r.feature, names), draw: (r) => <b>{useWords(r.feature, names)}</b> },
    { id: 'model', head: 'Service and model', grow: 1.2, min: 190, by: (r) => `${r.provider} ${r.model}`, draw: (r) => <>{serviceWord(r.provider)} <span className={`${p.sub} ${p.mono}`}>{r.model}</span></> },
    { id: 'tokens', head: 'Tokens', width: 180, number: true, by: (r) => r.inputTokens + r.outputTokens, draw: (r) => `${tokens(r.inputTokens)} read, ${tokens(r.outputTokens)} written` },
    { id: 'cost', head: 'Cost', width: 110, number: true, by: (r) => r.costUSD, draw: (r) => usd(r.costUSD) },
    { id: 'took', head: 'Took', width: 80, number: true, by: (r) => r.latencyMs, draw: (r) => (r.latencyMs === null ? none : `${(r.latencyMs / 1000).toFixed(1)} s`) },
    { id: 'ok', head: 'Answer', width: 130, by: (r) => Number(!r.ok), phone: 'aside', draw: (r) => <span title={r.errorMessage ?? undefined}><Pill size="sm" dot tone={r.ok ? 'success' : 'danger'}>{r.ok ? 'Came' : 'Did not come'}</Pill></span> },
  ], [names])
  const l = limits.data, problem = week.error ?? month.error
  const cards = l ? [{ id: 'day', label: 'Last 24 hours', spent: l.current.perDay, calls: l.current.perDayCalls, limit: l.limits.perDayUSD, warned: l.hitWarn === 'per_day' }, { id: 'month', label: 'Last 30 days', spent: l.current.perMonth, calls: l.current.perMonthCalls, limit: l.limits.perMonthUSD, warned: l.hitWarn === 'per_month' }] : null
  const spentEmpty = problem ? <EmptyState title="The costs could not be read" description={problem} /> : <EmptyState title="No question in the last 30 days" />
  return (
    <div id="set-spend" className={c.stack}>
      {(services.data?.killSwitch || l?.killSwitch) && <Banner tone="danger" title="AI is switched off">No question leaves Nexus now. It is switched off on the server: ask the person who runs Nexus to switch it on. The numbers below stay.</Banner>}
      <div className={c.three}>
        {limits.error && !l ? <NotRead what="The limits" read={limits} /> : !cards ? <><Skeleton height={120} /><Skeleton height={120} /></> : cards.map((one) => { const said = limitWords(one.spent, one.limit, one.warned); return (
          <SetCard key={one.id} title={one.label} used={plural(one.calls, 'question')}>
            <strong className={c.big}>{usd(one.spent)}</strong>
            {said.percent !== null && <ProgressBar ariaLabel={`${one.label}: part of the limit`} value={said.percent} tone={said.tone === 'danger' ? 'missing' : said.tone === 'warning' ? 'partial' : 'complete'} />}
            <p className={said.tone === 'danger' ? `${s.note} ${p.bad}` : said.tone === 'warning' ? `${s.note} ${p.warn}` : s.note}>{said.words}</p>
          </SetCard>
        ) })}
        <SetCard title="AI services" used="Keys and limits are set on the server, by the person who runs Nexus">
          {services.error && !services.data && <NotRead what="The services" read={services} />}
          <ul className={s.lines}>{services.data?.providers.map((one) => <li key={one.name}><span><b>{serviceWord(one.name)}</b><small className={p.mono}>{one.defaultModel}</small></span><Pill size="sm" dot tone={one.configured ? 'success' : 'warning'}>{one.configured ? 'Connected' : 'No key'}</Pill></li>)}</ul>
          {l && <p className={s.note}>One question may cost {l.limits.perCallUSD > 0 ? usd(l.limits.perCallUSD) : 'any amount'}, one new listing {l.limits.perWizardUSD > 0 ? usd(l.limits.perWizardUSD) : 'any amount'}.</p>}
        </SetCard>
      </div>
      <section className={c.part} aria-label="What AI cost"><h3>What AI cost {month.data && <small className={p.count}>{usd(month.data.totals.costUSD)} in 30 days, {usd(week.data?.totals.costUSD ?? 0)} of it in the last 7</small>}</h3>
        <PlainList label="Cost for each use" noun={['use', 'uses']} rows={problem ? [] : uses} rowId={(r) => r.name} columns={useColumns} oneLine empty={spentEmpty} />
        {(makers?.length ?? 0) > 1 && <PlainList label="Cost for each service" noun={['service', 'services']} rows={makers} rowId={(r) => r.name} columns={makerColumns} oneLine empty={spentEmpty} />}
      </section>
      {top.error && !top.data && <NotRead what="The listings" read={top} />}
      {!!top.data?.rows.length && <section className={c.part} aria-label="Listings that cost the most AI"><h3>Listings that cost the most AI <small className={p.count}>last 30 days: {usd(top.data.totals.aiCostUSD)} for AI, about {usd(top.data.totals.timeSavedUSD)} of time saved</small></h3>
        <PlainList label="Listings that cost the most AI" noun={['listing', 'listings']} rows={top.data.rows} rowId={(r) => r.wizardId ?? `${r.productId}`} columns={TOP} empty={null} />
        <p className={s.note}>Time saved is a guess: {top.data.rates.minutesPerChannel} minutes for each channel, at {usd(top.data.rates.hourlyUSD)} an hour. Only listings that were sent count.</p>
      </section>}
      <section className={c.part} aria-label="The last questions"><h3>The last questions</h3>
        <PlainList label="The last questions" noun={['question', 'questions']} rows={asked.error && !asked.data ? [] : asked.data?.rows ?? null} rowId={(r) => r.id} columns={last} oneLine size={25} empty={asked.error ? <EmptyState title="The questions could not be read" description={asked.error} /> : <EmptyState title="No question yet" />} />
      </section>
    </div>
  )
}
