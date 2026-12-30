'use client'

/**
 * Budget Manager, the one page for the money of the ads: the month (by market, product, portfolio, channel), the campaigns
 * and their limits, shared money, and who moved it. The part, the month and the open window live in the address.
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleHelp, RefreshCw, Undo2 } from 'lucide-react'
import { adsMonthPlus, isAdsMonth, type AdsMonthAnswer } from '@nexus/shared/ads-month'
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, Tabs } from '@/design-system/components'
import { Button, Tag, ToolbarButton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import '../_parts/parts.css'
import '../rules-automation/dayparting/hours.css'
import './manager.css'
import { AdsPage, ChannelMark, useWhere } from '../_frame'
import { Card } from '../_parts/Card'
import { Table } from '../_parts/money/Fit'
import { euro, euro0, many } from '../_parts/money/format'
import { useLeave } from '../_parts/money/parts'
import { NotRead, ReadingLines } from '../_parts/states'
import { emitAdsChange, useAdsSync } from '../rules-automation/_shared/adsBus'
import { useRead } from '../rules-automation/dayparting/_data/api'
import { hasPaused, monthLong, monthName, sumWords, withoutMoney } from './_model/month'
import { hourWords } from './_parts'
import { MonthTab, type Said } from './_month/MonthTab'
import { WithoutMoney } from './_month/WithoutMoney'

// The month stands first; the other parts, and the windows, come when they are asked for.
const later = <P extends object>(load: () => Promise<React.ComponentType<P>>, rows = 8) => dynamic(load, { ssr: false, loading: () => <ReadingLines rows={rows} label="the page" /> }), quiet = <P extends object>(load: () => Promise<React.ComponentType<P>>) => dynamic(load, { ssr: false })
const OtherMonth = later(() => import('./_month/OtherMonth').then((m) => m.OtherMonth)), CampaignsTab = later(() => import('./_camps/CampaignsTab').then((m) => m.CampaignsTab)), PoolsTab = later(() => import('./_pools/PoolsTab').then((m) => m.PoolsTab)), MovesTab = later(() => import('./_moves/MovesTab').then((m) => m.MovesTab))
const MonthWindow = quiet(() => import('./_month/MonthWindow').then((m) => m.MonthWindow)), HelpWindow = quiet(() => import('./_month/Engine').then((m) => m.HelpWindow)), EarlyWindow = quiet(() => import('./_month/Engine').then((m) => m.EarlyWindow)), GiveBack = quiet(() => import('./_camps/GiveBack').then((m) => m.GiveBack)), PausedWindow = quiet(() => import('./_month/PausedWindow').then((m) => m.PausedWindow))

const PATH = '/marketing/ads/budget-manager', PARTS = ['month', 'campaigns', 'pools', 'moves'] as const, AHEAD = 12, LOOK_ONLY = 'You may look, not change'
/** Words of the address that belong to one part or one month: they go when a person opens another. */
const OWN = ['open', 't', 'win', 'market', 'f', 'by', 'who', 'days', 'view', 'of', 'f.pace', 'f.stop', 'f.m', 'f.who', 'f.p', 'f.po', 'f.st'] as const

export function BudgetManager() {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), budgets = usePermission('ads.budgets.edit'), campaigns = usePermission('ads.campaigns.manage'), held = budgets ? null : LOOK_ONLY
  // A campaign and its bids are another right than a budget of a month; a change is taken back with the right to change the campaign.
  const heldCamps = budgets && campaigns ? null : LOOK_ONLY
  const q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params]), tab = PARTS.find((t) => t === q.get('tab')) ?? 'month', asked = q.get('m')
  const put = useCallback((next: Record<string, string | null>) => {
    // The bar "Where" writes its own part of the address: only these words change here.
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) }
    const text = p.toString()
    router.replace(`${PATH}${text ? `?${text}` : ''}`, { scroll: false })
  }, [router])
  const now = useRead<AdsMonthAnswer>('money-pages/month', { every: 300_000 }), wanted = asked && isAdsMonth(asked) && asked !== now.data?.month ? asked : null, other = useRead<AdsMonthAnswer>(wanted ? `money-pages/month?month=${wanted}` : null, { keep: false }), read = wanted ? other : now, m = read.data
  const pools = useRead<{ pools: Array<{ campaigns: Array<{ channel: string; market: string | null }> }> }>(m ? 'money-pages/pools' : null), counts = { campaigns: now.data ? now.data.rows.filter((r) => !r.tag && where.has(r.channel, r.market)).reduce((a, r) => a + r.withBudget, 0) : undefined, pools: pools.data?.pools.filter((p) => !p.campaigns.length || p.campaigns.some((c) => where.has(c.channel, c.market))).length }
  const again = useCallback(() => { void now.again(); void pools.again(); if (wanted) void other.again() }, [now.again, other.again, pools.again, wanted])
  useAdsSync(['ads.budget.changed', 'ads.guardrail.changed', 'ads.bid.changed'], again)
  const [dirty, setDirty] = useState(0), leave = useLeave(dirty), [said, setSaid] = useState<Said | null>(null), [readAt, setReadAt] = useState<string | null>(null)
  useEffect(() => { if (m) setReadAt(new Date().toISOString()) }, [m])

  const clean = Object.fromEntries(OWN.map((k) => [k, null])), go = (next: Record<string, string | null>) => leave.guard(() => { setSaid(null); put({ ...clean, ...next }) })
  const here = now.data?.month ?? null, at = wanted ?? here, before = at && adsMonthPlus(at, -1), after = at && adsMonthPlus(at, 1), first = now.data?.firstMonth ?? null, last = here && adsMonthPlus(here, AHEAD), older = !!(before && first && before >= first), later1 = !!(after && last && after <= last), open = (x: string) => go({ m: x === here ? null : x, tab: null })
  const nav = at && <span className="ads-m-monthnav"><ToolbarButton size="sm" icon={<ChevronLeft size={15} />} label={older ? `Open ${monthLong(before!)}` : 'No older month'} disabled={!older} onClick={() => open(before!)} /><b>{monthLong(at)}</b><ToolbarButton size="sm" icon={<ChevronRight size={15} />} label={later1 ? `Open ${monthLong(after!)}` : 'No later month'} disabled={!later1} onClick={() => open(after!)} />{wanted && <Button size="sm" onClick={() => open(here!)}>This month</Button>}</span>
  const near = m ? m.rows.filter((r) => where.has(r.channel, r.market)) : [], blind = withoutMoney((now.data ?? m)?.rows ?? []), row = tab === 'month' && m && !blind && q.get('open') ? near.find((r) => r.id === q.get('open')) ?? null : null
  // Google and Meta alone: Nexus reads what they cost, and cannot set their budgets.
  const looks = where.ready && where.list.state === 'read' && !where.has('AMAZON') && !where.has('EBAY'), props = { q, put, held, onDirty: setDirty }

  return (
    <AdsPage title="Budget Manager" subtitle="How much your ads may cost this month, who spends it, and who moves it." where
      actions={<>{nav}<ToolbarButton size="sm" icon={<RefreshCw size={15} />} label={`Read again${readAt ? `. Last read ${hourWords(readAt)}` : ''}`} onClick={() => { again(); emitAdsChange('ads.budget.changed') }} /><Button size="sm" onClick={() => put({ win: 'help' })}><CircleHelp size={13} aria-hidden /> How it works</Button></>}>
      <Tabs size="lg" overflow="scroll" ariaLabel="Parts of the Budget Manager" active={tab} onChange={(t) => go({ tab: t === 'month' ? null : t })} tabs={[{ id: 'month', label: wanted ? monthName(wanted, here ?? wanted) : 'This month' }, { id: 'campaigns', label: 'Campaigns', count: counts.campaigns }, { id: 'pools', label: 'Shared money', count: counts.pools }, { id: 'moves', label: 'Who moved it' }]} />
      {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)} action={said.back ? <Button size="sm" onClick={() => { const back = said.back!; setSaid(null); back() }}><Undo2 size={13} aria-hidden /> Take back</Button> : undefined}>{said.words}</Banner>}
      {!where.ready ? <ReadingLines rows={8} label="the budgets" /> : blind && tab !== 'moves' && !looks ? (m ? <WithoutMoney key={tab} tab={tab} rows={near} onPaused={(id) => put({ win: 'paused', market: id })} /> : <ReadingLines rows={8} label="the budgets" />) : tab === 'pools' ? <PoolsTab {...props} /> : tab === 'moves' ? <MovesTab {...props} held={campaigns ? null : LOOK_ONLY} /> : looks ? <OnlyLook /> : tab === 'campaigns' ? <CampaignsTab key={JSON.stringify(where.query)} {...props} held={heldCamps} />
        : read.error && !m ? <NotRead what="The budgets of the month" onRetry={again}>They are as before, and the two helpers go on.</NotRead> : !m ? <ReadingLines rows={8} label="the budgets" />
        : m.kind === 'now' ? <MonthTab answer={m} read={read} {...props} say={setSaid} /> : <OtherMonth key={m.month} answer={m} read={read} now={now} {...props} />}
      {read.error && m && tab === 'month' && <p className="ads-small ads-sub" role="status">The newest numbers could not be read. These are from {hourWords(readAt)}.</p>}
      {row && m && <MonthWindow key={`${m.month}|${row.id}`} m={m} row={row} ids={near.map((r) => r.id)} tab={q.get('t')} held={held} onGo={(id) => put({ open: id })} onTab={(t) => put({ t })} onClose={() => put({ open: null, t: null })} onSaved={(s) => { setSaid(s); put({ open: null, t: null }); again() }} onPaused={() => put({ open: null, t: null, win: 'paused', market: row.id })} />}
      {q.get('win') === 'help' && <HelpWindow onClose={() => put({ win: null })} />}
      {q.get('win') === 'msg' && <EarlyWindow onClose={() => put({ win: null })} />}
      {q.get('win') === 'give' && m && !blind && <GiveBack rows={near.filter((r) => (q.get('market') ?? '').split(',').includes(r.id))} held={heldCamps} onChanged={again} onClose={() => put({ win: null, market: null })} />}
      {q.get('win') === 'paused' && m && <PausedWindow waits={m.engine.state === 'stopped'} rows={near.filter((r) => hasPaused(r) && (!q.get('market') || (q.get('market') ?? '').split(',').some((x) => x === r.id || x === r.market)))} held={campaigns ? null : LOOK_ONLY} onChanged={again} onClose={() => put({ win: null, market: null })} />}
      {leave.window}
    </AdsPage>
  )
}

function OnlyLook() {
  const where = useWhere(), read = useRead<AdsManagerAnswer<AdsManagerCampaignLine>>(`manager/lines?${new URLSearchParams({ ...where.query, level: 'campaigns', sort: 'spend', size: '100', sets: 'settings', status: 'on,sleeping,paused' })}`)
  const names = [where.has('GOOGLE') && 'Google', where.has('META') && 'Meta'].filter(Boolean).join(' and ') || 'These channels', lines = read.data?.lines ?? [], sums = new Map<string, number>(); for (const t of read.data?.totals ?? []) if (t.currency && t.numbers.spendCents != null) sums.set(t.currency, (sums.get(t.currency) ?? 0) + t.numbers.spendCents)
  const total = sumWords([...sums].map(([currency, cents]) => ({ currency, cents }))), day = sumWords([...sums].map(([currency, cents]) => ({ currency, cents: cents / 30 })))
  return <Card title={`${names} keep${names === 'Google' || names === 'Meta' ? 's its own budgets' : ' their own budgets'}`} sub="Nexus only reads them. Change a budget there, and you see it here a day later." right={<Button size="sm" onClick={() => where.set({ channels: ['AMAZON', 'EBAY'], markets: null, places: null })}>Show Amazon and eBay</Button>}>
    {read.error && !read.data ? <NotRead what="Their campaigns" onRetry={() => void read.again()}>They go on as before.</NotRead> : !read.data ? <ReadingLines rows={5} label="their campaigns" /> : !lines.length ? <p className="ads-sub">Nexus knows no campaign there.</p>
      : <Table label={`Campaigns of ${names}`} density="roomy" stackOnPhone columns={['Campaign', 'Runs', 'Budget a day', 'Spent, 30 days', 'A day', 'Clicks']} widths={['36%', '12%', '14%', '14%', '12%', '12%']} align={[undefined, undefined, 'right', 'right', 'right', 'right']} rows={[
        ...lines.map((l) => ({ id: l.key, cells: [<span className="ads-m-rn" key="n"><ChannelMark channel={l.channel.toLowerCase()} size={18} /><b>{l.name}</b></span>, <Tag key="r" tone={l.status === 'paused' ? 'neutral' : 'positive'}>{l.status === 'paused' ? 'Paused' : 'On'}</Tag>, l.settings?.budgetCents ? euro(l.settings.budgetCents, l.currency) : <span key="b" className="ads-muted">Not told</span>, euro0(l.numbers.spendCents, l.currency), l.numbers.spendCents == null ? '–' : euro(Math.round(l.numbers.spendCents / 30), l.currency), l.numbers.clicks?.toLocaleString('en-GB') ?? '–'] })),
        ...(sums.size ? [{ id: 'sum', tone: 'total' as const, cells: ['Together', '', '', total, day, ''] }] : []),
      ]} />}
    {read.data && read.data.page.lines > lines.length && <p className="ads-sub">The {lines.length} that cost most stand here, of {many(read.data.page.lines, 'campaign')}. All: in the Ad Manager.</p>}
  </Card>
}
