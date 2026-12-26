'use client'

/**
 * Alerts & health: what goes wrong with the ads on Amazon and eBay, what it costs, and the button that repairs it. One alert holds
 * all campaigns with the same trouble of one product or market. Below: the products whose ads wait for stock or the buy box, and the
 * helpers of Nexus. Each part is read on its own, and one that did not answer says so: it is never "all is well".
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { BellRing, CalendarClock, Check, CheckCircle2, CircleAlert, CircleCheckBig, Mail, SlidersHorizontal, Undo2, VolumeX } from 'lucide-react'
import type { AdsTodayAlert, AdsTodayAlerts, AdsTodayHealth, AdsTodayHelper, AdsTodayLimit, AdsTodayMarked } from '@nexus/shared/ads-today'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { Banner, EmptyState, MetricStrip, Thumbnail } from '@/design-system/components'
import { FilterBar } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, AdsPage, useWhere } from '../_frame'
import { useFrameFacts } from '../_frame/FrameFacts'
import { sinceWords } from '../_frame/frameFacts'
import { StopWindow } from '../_frame/StopWindow'
import '../campaigns/_manager/manager.css'
import { count, dayWords, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { Card } from '../_parts/Card'
import { NotRead, ReadingLines } from '../_parts/states'
import { Table } from '../_parts/Table'
import { whereAsked } from '../_parts/whereAsked'
import { serverWords } from '../_shared/serverWords'
import { StepIs, stepWord } from '../_today/Step'
import { useAddress } from '../_today/useAddress'
import { listOf, plural, sumWords } from '../_today/values'
import { AlertRow } from './AlertRow'
import { healthOf, healthWords, HOLD, inAll, nextWords, stockWords, titleOf, TROUBLE } from './alert'
import { AlertSettings, AlertWindow, HoldWindow, RepairAll, ScoreWindow, type Mark } from './windows'
import { NotDone } from '../_parts/NotDone'

const RULES = '/marketing/ads/rules-automation', SHOWN = 10
const HELPER_HREF: Readonly<Record<string, string>> = { rules: `${RULES}/automations`, hourly: `${RULES}/dayparting`, brain: `${RULES}/bid`, budget: '/marketing/ads/budget-manager', ebay: '/marketing/ads/ebay/automation', goals: '/marketing/ads/ai-advertising', judge: '/marketing/ads/suggestions?view=alone', brake: `${RULES}/control-room?tab=limits`, send: '/marketing/ads/changelog?went=bad' }
const HELPER_SAYS: Readonly<Record<string, string>> = { rules: 'Bids, budgets, places, words', hourly: 'Every 15 minutes', brain: 'Bids of its own campaigns', budget: 'Every 30 minutes', ebay: 'Once a day', goals: 'Every 15 minutes', judge: 'Did a change help? Once a day', brake: 'Stops all when changes or spend jump', send: 'Every minute' }
/** What is wrong with a helper, in words; null: nothing. */
export function troubleWords(h: Pick<AdsTodayHelper, 'trouble'>): string | null {
  const [what, n] = (h.trouble ?? '').split(':')
  return !what ? null : what === 'not_arrived' ? `${n} ${n === '1' ? 'change' : 'changes'} did not arrive in 7 days` : what === 'stopped' ? 'Stopped now, with all of Nexus' : what === 'failed' ? 'Its last look failed' : what === 'late' ? 'It is late: it did not look when it should' : what === 'never' ? 'It never looked yet' : 'It has trouble'
}
type View = 'open' | 'quiet' | 'fixed'

export function Health() {
  const [q, put] = useAddress(), where = useWhere(), facts = useFrameFacts(), amazon = whereAsked('amazon', where), ebay = whereAsked('ebay', where), ready = where.ready && where.list.state !== 'reading'
  const mayCampaigns = usePermission('ads.campaigns.manage'), mayRules = usePermission('ads.automation.manage'), held = mayCampaigns ? null : 'Needs the permission to change campaigns', heldRules = mayRules ? null : 'Needs the permission to change ads automation'
  const days = (['7', '14', '30'].includes(q.get('days') ?? '') ? q.get('days')! : '7') as '7' | '14' | '30', view: View = q.get('view') === 'quiet' || q.get('view') === 'fixed' ? (q.get('view') as View) : 'open', win = q.get('win'), openId = q.get('open')
  const read = useRead<AdsTodayAlerts>(`/advertising/today/alerts?days=${days}`), healthRead = useRead<AdsTodayHealth>('/advertising/today/health'), limitsRead = useRead<{ limits: AdsTodayLimit[] }>(win === 'settings' ? '/advertising/today/limits' : null), bar = useRead<AdsTopBar>('/advertising/top-bar'), test = bar.data?.channels.amazon?.testMode === true
  const health = healthRead.data, [starting, setStarting] = useState(false), halted = facts.state?.halted === true

  // ── what a person says about an alert: it stays in its place until the next reading ──
  const [marks, setMarks] = useState<Record<string, AdsTodayAlert['mark']>>({}), [no, setNo] = useState<string | null>(null)
  useEffect(() => setMarks({}), [read.at])
  const mark: Mark = useCallback(async (state, alerts, d = null, note) => {
    try {
      const { status, body } = await post({ method: 'POST', path: '/api/advertising/today/marks', body: { state, days: d, items: alerts.map((a) => ({ key: a.id, trouble: a.trouble, title: titleOf(a).slice(0, 400), note: note ?? null, moneyCents: a.moneyCents, currency: a.currency })) } })
      if (status >= 300) { const why = serverWords((body as { error?: string }).error, { status }); setNo(why); return why }
      setNo(null); setMarks((m) => ({ ...m, ...Object.fromEntries(alerts.map((a) => [a.id, state === 'open' ? null : { state, until: null, by: 'you', at: new Date().toISOString() }])) }))
      return null
    } catch { const why = 'No answer from Nexus. Look at the list again'; setNo(why); return why }
  }, [])

  // ── the list ──
  const here = useCallback((a: Pick<AdsTodayAlert, 'channel' | 'market'>) => { const w = a.channel === 'ebay' ? ebay : amazon; return w.on && (a.market === null || !w.markets || w.markets.includes(a.market)) }, [amazon.on, ebay.on, amazon.markets?.join(), ebay.markets?.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => (read.data?.alerts ?? []).filter(here).map((a) => (a.id in marks ? { ...a, mark: marks[a.id]! } : a)), [read.data, here, marks])
  // The server's own mark decides who stands in the list; a mark given now leaves the row in its place.
  const listed = useMemo(() => all.filter((a) => { const was = read.data!.alerts.find((x) => x.id === a.id)!.mark; return !was || was.state === 'seen' }), [all, read.data]), open = listed.filter((a) => !a.mark || a.mark.state === 'seen')
  const [kind, setKind] = useState<string[]>(q.get('kind') ? q.get('kind')!.split(',') : []), [sev, setSev] = useState<string[]>([]), [many, setMany] = useState(SHOWN)
  const fit = useCallback((a: AdsTodayAlert) => (!kind.length || kind.includes(a.trouble)) && (!sev.length || sev.includes(a.serious ? 'serious' : 'look')), [kind, sev]), rows = listed.filter(fit), left = open.filter(fit), repairs = left.filter(inAll), unmarked = left.filter((a) => !a.mark)
  const one = openId ? all.find((a) => a.id === openId) ?? null : null, goneId = !!openId && !one && !!read.data, score = healthOf(read.data ? { ...read.data, alerts: all } : null, health), hold = win?.startsWith('hold-') ? health?.holds?.find((h) => h.product.id === win.slice(5)) ?? null : null
  const holdAlert = hold ? read.data?.alerts.find((a) => a.product?.id === hold.product.id && a.trouble === (hold.trouble === 'back' ? 'still_low' : 'sold_out')) ?? null : null
  const quiet = read.data?.quiet ?? [], fixed = read.data?.fixed ?? [], cost = left.filter((a) => a.moneyCents).map((a) => ({ cents: a.moneyCents!, currency: a.currency })), kinds = [...new Set(listed.map((a) => a.trouble))]
  const wide = where.choice.channels === null && where.choice.markets === null && where.choice.places === null, to = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start' }), fine = health?.helpers?.filter((h) => !h.trouble).length ?? 0, noRules = !!health?.rules && health.rules.steps.AUTO === 0
  const lineOf = (x: AdsTodayMarked, tone: 'success' | undefined, icon: ReactNode, says: string, verb: string) => <li key={x.id}><span className="ads-t-tone" data-tone={tone}>{icon}</span><span className="nm"><b>{x.title || TROUBLE[x.trouble]}</b><em>{says}</em></span><span className="vl"><b>{x.moneyCents ? sumWords([{ cents: x.moneyCents, currency: x.currency }]) : ''}</b></span><Button size="sm" heldReason={held} onClick={() => void wake(x)}>{verb}</Button></li>
  const wake = async (x: AdsTodayMarked) => { try { const { status, body } = await post({ method: 'POST', path: '/api/advertising/today/marks', body: { state: 'open', items: [{ key: x.key }] } }); if (status < 300) read.again(); else setNo(serverWords((body as { error?: string }).error, { status })) } catch { setNo('No answer from Nexus') } }

  return (
    <AdsPage where title="Alerts & health" subtitle="What goes wrong, what it costs, and the button that repairs it." actions={<Button size="sm" onClick={() => put({ win: 'settings' }, true)}><SlidersHorizontal size={13} aria-hidden /> When to warn me…</Button>}>
      {halted && <Banner tone="danger" title={`Everything is stopped ${sinceWords(facts.state!.haltedAt)}`} action={<Button size="sm" onClick={() => setStarting(true)}>Start again</Button>}>Nexus repairs nothing alone now. Your own repairs still work.</Banner>}
      {test && <Banner tone="warning" title="Test mode: nothing goes to Amazon">A repair is only written down, so that you can try everything.</Banner>}
      {no && <NotDone title="Not saved" words={no} onDismiss={() => setNo(null)} />}
      {goneId && <Banner tone="info" title="This alert is over" onDismiss={() => put({ open: null })}>It is not true any more, or it is older than the days you look at.</Banner>}
      <MetricStrip minTileWidth={200} metrics={[
        { label: 'Need a repair', value: read.data ? unmarked.length : read.error ? '–' : '…', accent: 'var(--nds-danger)', hint: read.data ? (unmarked.length ? `${unmarked.filter((a) => a.serious).length} serious, ${unmarked.filter((a) => !a.serious).length} to look at` : read.data.unread.length ? 'Not all of it was read' : 'Nothing is wrong') : read.error ? 'Could not be read' : 'Reading…', onClick: () => to('alerts') },
        { label: 'Money they cost', value: read.data ? (cost.length ? `About ${sumWords(cost)}` : '–') : read.error ? '–' : '…', accent: 'var(--nds-warning)', hint: read.data && !cost.length ? 'Nothing that can be counted' : 'If nobody does anything. Lost sales are not in it', onClick: () => to('alerts') },
        { label: 'Stock and buy box', value: health ? (health.holds ? (health.holds.length ? plural(health.holds.length, 'product') : 'Fine') : '–') : healthRead.error ? '–' : '…', accent: 'var(--nds-primary)', hint: health?.holds ? (health.holds.length ? `${plural(health.holds.filter((h) => h.trouble === 'sold_out').length, 'product')} sold out, ${health.holds.filter((h) => h.trouble === 'back').length} may have the bids back` : 'Every product with ads can be sold') : health || healthRead.error ? 'Could not be read' : 'Reading…', onClick: () => to('stock') },
        { label: 'Helpers of Nexus', value: health?.helpers ? `${fine} of ${health.helpers.length} fine` : health || healthRead.error ? '–' : '…', accent: 'var(--nds-success)', hint: health?.helpers ? troubleWords(health.helpers.find((h) => h.trouble) ?? { trouble: null }) ?? 'All of them work' : health || healthRead.error ? 'Could not be read' : 'Reading…', onClick: () => to('helpers') },
        { label: 'Health', value: score && (health || healthRead.error) ? `${score.now} of 100` : read.error ? '–' : '…', accent: 'var(--nds-warning)', hint: score && (health || healthRead.error) ? (score.unread.length ? 'Too good: not all was read. What is in it?' : score.now === 100 ? 'Good' : `${healthWords(score.now)}. What pulls it down?`) : read.error ? 'No reading: the alerts are missing' : 'Reading…', onClick: () => { if (score) put({ win: 'score' }, true) } },
      ]} />
      {read.error && !read.data ? <NotRead what="The alerts" onRetry={() => read.again()}>This does not mean that all is fine. Your ads go on as before. {read.error}</NotRead> : !read.data || !ready ? <ReadingLines rows={8} label="the alerts" /> : (
        <section className="ads-t-inbox" id="alerts" aria-label="Alerts">
          <div className="tools">
            <SegmentedControl size="sm" ariaLabel="Show" value={view} onChange={(v) => put({ view: v === 'open' ? null : v })} options={[{ value: 'open', label: `To repair ${open.filter((a) => !a.mark).length}` }, { value: 'quiet', label: `Quiet ${quiet.length}` }, { value: 'fixed', label: `Repaired ${fixed.length}` }]} />
            <SegmentedControl size="sm" ariaLabel="Look back" value={days} onChange={(v) => put({ days: v === '7' ? null : v })} options={[{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }]} />
            {view === 'open' && <FilterBar layout="chips" dimensions={[{ key: 'kind', label: 'Kind', kind: 'multiselect', value: kind, onChange: setKind, options: kinds.map((k) => ({ value: k, label: TROUBLE[k], count: listed.filter((a) => a.trouble === k).length })) }, { key: 'sev', label: 'How serious', kind: 'multiselect', value: sev, onChange: setSev, options: [{ value: 'serious', label: 'Serious', count: listed.filter((a) => a.serious).length }, { value: 'look', label: 'To look at', count: listed.filter((a) => !a.serious).length }] }]} activeCount={Number(kind.length > 0) + Number(sev.length > 0)} onClear={() => { setKind([]); setSev([]) }} />}
            <span className="ads-grow" />
            {view === 'open' && repairs.length > 1 && <Button variant="primary" heldReason={held} onClick={() => put({ win: 'all' }, true)}><Check size={14} aria-hidden /> {repairs.length === left.length ? `Repair all ${repairs.length}…` : `Repair ${repairs.length} of ${left.length}…`}</Button>}
          </div>
          {read.data.unread.length > 0 && <div className="ads-t-pad"><NotRead what={listOf(read.data.unread).replace(/^./, (x) => x.toUpperCase())} onRetry={() => read.again()}>Its troubles are not in this list. This does not mean that there are none.</NotRead></div>}
          {view === 'open' && (rows.length ? <>{rows.slice(0, many).map((a) => <AlertRow key={a.id} a={a} days={Number(days)} held={held} test={test} onOpen={(pick) => put({ open: a.id, pick }, true)} onMark={mark} onLimits={() => put({ win: 'settings' }, true)} />)}
            <div className="ads-t-note">{rows.length > many && <Button size="sm" onClick={() => setMany(many + SHOWN)}>Show {Math.min(SHOWN, rows.length - many)} more of {rows.length}</Button>}<span>{days === '7' ? <>You look at 7 days. <Button size="xs" variant="link" onClick={() => put({ days: '30' })}>Look back 30 days</Button> to see small sums that add up.</> : <>With {days} days you also see small sums that add up. <Button size="xs" variant="link" onClick={() => put({ days: null })}>Back to 7 days</Button></>}</span><span>Read {whenCap(read.data.at)}: {count(read.data.looked.campaigns)} campaigns, {count(read.data.looked.products)} products.</span></div></>
            : <EmptyState icon={<CircleCheckBig size={28} aria-hidden />} title={kind.length + sev.length ? 'No alert of this kind now' : read.data.unread.length ? 'No alert in what was read' : wide ? 'Nothing is wrong' : 'Nothing is wrong here'} description={kind.length + sev.length ? 'Take the choice away, or look back 14 or 30 days.' : `Nexus looked at ${count(read.data.looked.campaigns)} campaigns and ${count(read.data.looked.products)} products.${wide ? '' : ` Other places have ${read.data.alerts.filter((a) => !a.mark && !here(a)).length} alerts.`}`} action={kind.length + sev.length ? <Button size="sm" onClick={() => { setKind([]); setSev([]) }}>Show all alerts</Button> : wide ? <Button size="sm" onClick={() => put({ win: 'settings' }, true)}>When to warn me…</Button> : <Button size="sm" onClick={where.clear}>Show all places</Button>} />)}
          {view === 'quiet' && (quiet.length ? <ul className="ads-t-short ads-t-pad">{quiet.map((x) => lineOf(x, undefined, <VolumeX size={16} aria-hidden />, `${x.until ? `Quiet until ${dayWords(x.until.slice(0, 10))}` : 'Quiet for good'}, by ${x.by ?? 'somebody'}`, 'Wake it up'))}</ul> : <EmptyState title="Nothing is on quiet" description="An alert that you put on quiet waits here until its day, or until you wake it up." />)}
          {view === 'fixed' && (fixed.length ? <ul className="ads-t-short ads-t-pad">{fixed.map((x) => lineOf(x, 'success', <Check size={16} aria-hidden />, `Repaired by ${x.by ?? 'somebody'}, ${whenCap(x.at)}${x.note ? `: ${x.note}` : ''}`, 'Look again'))}</ul> : <EmptyState title="Nothing repaired in 30 days" description="What you repair from this page stands here. After 3 days the alert comes back if it is still true." />)}
        </section>)}
      {noRules && <Banner tone="warning" title="No rule works for you now" action={<Button size="sm" asChild><AdsLink href={`${RULES}/control-room`}>Look at the rules</AdsLink></Button>}>{plural(health!.rules!.steps.ASK, 'rule')} ask you, {health!.rules!.steps.WATCH} only watch and {health!.rules!.steps.OFF} are off. So Nexus sees the troubles above, but repairs nothing alone.</Banner>}
      <div id="stock">{healthRead.error || (health && !health.holds) ? <NotRead what="Stock and buy box" onRetry={() => healthRead.again()}>This does not mean that every product can be sold. {health ? 'The alerts above are fine.' : healthRead.error}</NotRead> : !health ? <ReadingLines rows={4} label="stock and buy box" />
        : <Card title="Stock and buy box" sub={health.holds!.length ? 'Products whose ads should wait, may come back, or could help to sell old stock. Stock is one for all channels and markets.' : 'Every product with ads can be sold: it has stock and the buy box. No bid is held low for it.'}>
          {health.holds!.length > 0 && <Table label="Stock and buy box" columns={['Product', 'Trouble', 'Stock', 'Next delivery', 'Its ads now', '']} widths={['32%', '13%', '15%', '12%', '15%', '13%']} align={[undefined, undefined, undefined, undefined, undefined, 'right']} rows={health.holds!.map((h) => {
            const has = read.data?.alerts.some((a) => a.product?.id === h.product.id && a.trouble === (h.trouble === 'back' ? 'still_low' : 'sold_out'))
            return { id: h.product.id, cells: [
              <span key="p" className="ads-t-kindcell"><Thumbnail src={h.product.image} alt="" hoverPreview={false} /><span className="ads-two-line"><b>{h.product.name}</b>{h.product.sku && <em>{h.product.sku}</em>}</span></span>, <Tag key="t" tone={HOLD[h.trouble].tone}>{HOLD[h.trouble].word}</Tag>, stockWords(h), nextWords(h),
              <span key="a" className="ads-two-line"><b>{plural(h.campaigns, 'campaign')}</b><em>{h.only === h.campaigns ? 'They sell nothing else' : `${h.only} sell nothing else`}</em><em>{h.low ? `${h.low} held very low${h.lowBy ? ` by “${h.lowBy}”` : ''}` : 'Nobody holds them low'}</em></span>,
              h.trouble === 'sold_out' && has ? <Button key="b" size="sm" onClick={() => put({ win: `hold-${h.product.id}` }, true)}>Put bids low…</Button> : h.trouble === 'back' && has ? <Button key="b" size="sm" variant="tonal" onClick={() => put({ win: `hold-${h.product.id}` }, true)}><Undo2 size={13} aria-hidden /> Give back…</Button> : <Button key="b" size="sm" asChild><AdsLink href={`/marketing/ads/campaigns?product=${encodeURIComponent(h.product.id)}`}>Look at its ads</AdsLink></Button>,
            ] }
          })} />}
        </Card>}</div>
      <div className="ads-t-split helpers">
        <Card id="helpers" title="The helpers of Nexus" right={<Button size="sm" variant="link" asChild><AdsLink href={`${RULES}/control-room`}>Control room</AdsLink></Button>} sub={health?.rules ? <>{health.rules.steps.AUTO} rules work alone, {health.rules.steps.ASK} ask you, {health.rules.steps.WATCH} only watch, {health.rules.steps.OFF} are off. In 30 days <b>{count(health.rules.looks)}</b> looks{health.rules.failed ? `, ${count(health.rules.failed)} of them failed` : ', and none failed'}.</> : health || healthRead.error ? 'The rules could not be read.' : undefined}>
          {health?.helpers ? <div className="ads-t-helpers">{health.helpers.map((h) => { const wrong = troubleWords(h); return <div className="ads-t-helper" key={h.id} data-ok={!wrong}><div className="h">{wrong ? <CircleAlert size={16} aria-label="Has trouble" /> : <CheckCircle2 size={16} aria-label="Works" />}<b><AdsLink href={HELPER_HREF[h.id] ?? RULES}>{h.name}</AdsLink></b><span title={stepWord(h.step)}><StepIs step={h.step} /></span></div><em>{wrong ? <span className="ads-t-bad">{wrong}. <AdsLink className="ads-link" href={HELPER_HREF[h.id] ?? RULES}>Look</AdsLink></span> : HELPER_SAYS[h.id] ?? ''}</em><dl><dt>Last look</dt><dd>{h.lastAt ? whenCap(h.lastAt) : 'Never'}</dd><dt>Next, about</dt><dd>{h.nextAt ? whenCap(h.nextAt) : '–'}</dd><dt>Changes today</dt><dd><b>{count(h.today)}</b></dd></dl></div> })}</div>
            : health || healthRead.error ? <NotRead what="The helpers" onRetry={() => healthRead.again()}>This does not mean that all of them work.</NotRead> : <Skeleton height={240} />}
        </Card>
        <Card title="How you hear about it" sub="Nobody must open this page to know." right={<Button size="sm" onClick={() => put({ win: 'settings' }, true)}>Limits…</Button>}>
          <ul className="ads-t-short words">
            <li><BellRing size={16} aria-hidden /><span className="nm"><b>Bell in Nexus</b><em>When Nexus stops or a helper fails. These alerts follow</em></span><Tag tone="positive">On</Tag></li>
            <li><CalendarClock size={16} aria-hidden /><span className="nm"><b>Short message at 07:30</b><em>What needs you, on one screen</em></span><Tag>Planned</Tag></li>
            <li><Mail size={16} aria-hidden /><span className="nm"><b>E-mail</b><em>Only serious ones</em></span><Tag>Planned</Tag></li>
            <li><CalendarClock size={16} aria-hidden /><span className="nm"><b>Every Monday</b><em>The week in short, Amazon and eBay</em></span><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?view=weeks">Read</AdsLink></Button></li>
          </ul>
          {fixed.length > 0 && <><h4 className="ads-h">Repaired lately</h4><ul className="ads-t-short words">{fixed.slice(0, 3).map((x) => <li key={x.id}><Check size={15} aria-hidden /><span className="nm"><b>{x.title}</b><em>By {x.by ?? 'somebody'}, {whenCap(x.at)}</em></span></li>)}</ul></>}
        </Card>
      </div>
      {one && <AlertWindow a={one} days={Number(days)} ids={(rows.some((a) => a.id === one.id) ? rows : all).map((a) => a.id)} pick={q.get('pick')} held={held} test={test} onGo={(id) => put({ open: id, pick: null })} onClose={() => put({ open: null, pick: null })} onMark={mark} onLimits={() => put({ open: null, pick: null, win: 'settings' })} />}
      {win === 'all' && read.data && <RepairAll alerts={left} held={held} test={test} onClose={() => put({ win: null })} onMark={mark} />}
      {win === 'settings' && <AlertSettings limits={limitsRead.data?.limits ?? null} error={limitsRead.error} held={heldRules} onRetry={() => limitsRead.again()} onClose={() => put({ win: null })} onSaved={() => { read.again(); healthRead.again() }} />}
      {win === 'score' && score && <ScoreWindow h={score} onClose={() => put({ win: null })} />}
      {hold && holdAlert && <HoldWindow h={hold} alert={holdAlert} held={held} test={test} onClose={() => put({ win: null })} onMark={mark} />}
      {starting && <StopWindow mode="start" onClose={() => setStarting(false)} onDone={facts.readState} />}
    </AdsPage>
  )
}
