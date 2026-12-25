'use client'

/** The windows of Alerts & health: one alert with its choices · everything that can be repaired · when to warn me · what pulls the health down · bids low, or back. */
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, VolumeX } from 'lucide-react'
import type { AdsTodayAlert, AdsTodayAlertLine, AdsTodayChoice, AdsTodayHold, AdsTodayLimit, AdsTodayTrouble } from '@nexus/shared/ads-today'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, KeyValue, Menu, Modal, Timeline } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, RadioCard, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { AdsLink, channelName } from '../_frame'
import { dayWords, money, percent, whenCap } from '../campaigns/_manager/format'
import type { Step } from '../campaigns/_manager/changes'
import { post, type Outcome } from '../campaigns/_manager/send'
import { DoneFoot, Leave, OnTheWay, outcomeWords, PastLimits, Results, useFlow } from '../campaigns/_manager/windows/flow'
import { Go } from '../campaigns/_manager/parts'
import { waitWords } from '../_parts/stopTime'
import { Swap } from '../_parts/Swap'
import { Table } from '../_parts/Table'
import { serverWords } from '../_shared/serverWords'
import { Planned } from '../_today/Step'
import { valueWords } from '../_today/values'
import { atOnce, blockHref, HOLD, inAll, limitOf, limitText, LIMITS, MORE_HEAD, moneyOf, nextWords, pageOf, repairWords, sinceOf, stockWords, textOf, titleOf, TROUBLE, whereOf, whyHref, writes, type healthOf } from './alert'
import { stepsOf } from './repair'

export type Mark = (state: 'seen' | 'quiet' | 'fixed' | 'open', alerts: readonly AdsTodayAlert[], days?: number | null, note?: string) => Promise<string | null>
/** Repaired as soon as one of its changes went; not repaired any more when all of them were stopped or taken back. */
export function markOf(o: readonly Outcome[]): 'fixed' | 'open' | null {
  if (o.some((x) => x.state === 'on_its_way' || x.state === 'saved')) return 'fixed'
  return o.some((x) => x.state === 'stopped' || x.state === 'back') ? 'open' : null
}
const DAY_CHART = { cost: 'Ads cost', sales: 'Sales', acos: 'ACoS', clicks: 'Clicks', rate: 'Rate', fees: 'Ad fees' } as const
export const chartWords = (a: AdsTodayAlert): string => (a.chart ? DAY_CHART[a.chart.what] : '')
export const chartFormat = (a: AdsTodayAlert) => (v: number): string => (a.chart?.what === 'acos' || a.chart?.what === 'rate' ? percent(v, 0) : a.chart?.what === 'clicks' ? String(Math.round(v)) : money(Math.round(v), a.currency, true))
const heldLine = (l: AdsTodayAlertLine, c: AdsTodayChoice, currency: string | null) => [valueWords(l.now, currency), <b key="n">{valueWords(l.next, currency)}</b>, ...(c.more ? [valueWords(l.more, currency)] : [])]

/** The lines of a repair with a tick each. */
export function Lines({ a, c, off, onOff, label = 'What changes' }: { a: AdsTodayAlert; c: AdsTodayChoice; off: ReadonlySet<string>; onOff: (ids: readonly string[], off: boolean) => void; label?: string }) {
  const all = c.lines.every((l) => !off.has(l.id)), some = c.lines.some((l) => !off.has(l.id)), words = c.repair === 'bids_low' || c.repair === 'give_back' ? ['Bids now', c.repair === 'give_back' ? 'Back to' : 'New'] : ['Now', 'New']
  return <div className="ads-col">
    {c.lines.length > 1 && <Checkbox checked={all} ref={(el) => { if (el) el.indeterminate = some && !all }} onChange={(e) => onOff(c.lines.map((l) => l.id), !e.target.checked)} label={all ? `All ${c.lines.length} picked` : `Pick all ${c.lines.length}`} />}
    <Table label={label} columns={['Pick', 'What', ...words, ...(c.more ? [MORE_HEAD[c.more]] : [])]} widths={['52px', '44%']} align={[undefined, undefined, 'right', 'right', 'right']} rows={c.lines.slice(0, 200).map((l) => ({ id: l.id, cells: [
      <Checkbox key="c" checked={!off.has(l.id)} aria-label={`Pick ${l.name}`} onChange={(e) => onOff([l.id], !e.target.checked)} />,
      <span key="w" className="ads-two-line"><b>{l.campaign && l.campaign.id === l.id ? <AdsLink className="ads-link" href={`/marketing/ads/${a.channel === 'ebay' ? 'ebay/' : ''}campaigns/${encodeURIComponent(l.id)}`}>{l.name}</AdsLink> : l.name}</b>{l.campaign && l.campaign.id !== l.id && l.campaign.name !== l.name && <em>{l.campaign.name}</em>}</span>, ...heldLine(l, c, a.currency)] }))} />
  </div>
}
export const flip = (s: ReadonlySet<string>, ids: readonly string[], put: boolean): Set<string> => { const n = new Set(s); for (const id of ids) { if (put) n.add(id); else n.delete(id) } return n }
const NONE: ReadonlySet<string> = new Set()

export function AlertWindow({ a, days, ids, pick, held, test, onGo, onClose, onMark, onLimits }: { a: AdsTodayAlert; days: number; ids: readonly string[]; /** The choice that a button of the list opened it with. */ pick: string | null; held: string | null; test: boolean; onGo: (id: string) => void; onClose: () => void; onMark: Mark; onLimits: () => void }) {
  const [tab, setTab] = useState('do'), [at, setAt] = useState(0), [off, setOff] = useState<ReadonlySet<string>>(NONE), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null)
  const flow = useFlow((o) => { const m = markOf(o); if (m) void onMark(m, [a], null, m === 'fixed' ? repairWords(a, c).label : undefined) }, test)
  useEffect(() => { setAt(Math.max(0, a.choices.findIndex((c) => c.repair === pick))); setOff(NONE); setTab('do'); setNo(null) }, [a.id, pick]) // eslint-disable-line react-hooks/exhaustive-deps
  const c = a.choices[at] ?? { repair: 'look' as const, more: null, lines: [], held: null }, words = repairWords(a, c), lines = c.lines.filter((l) => !off.has(l.id)), steps = useMemo(() => (writes(c) ? stepsOf(a, c, lines) : []), [a, c, off]), once = atOnce(a, c), done = flow.phase === 'done', m = moneyOf(a) // eslint-disable-line react-hooks/exhaustive-deps
  const say = async (state: 'seen' | 'quiet', d: number | null) => { setBusy(true); const why = await onMark(state, [a], d); setBusy(false); if (why) setNo(why); else onClose() }
  return (<>
    <DetailModal open onClose={onClose} title={titleOf(a)} subtitle={textOf(a)} nav={done || flow.phase === 'sending' ? undefined : { ids, current: a.id, onGo, noun: 'alert' }} activeTab={done ? undefined : tab} onTabChange={setTab}
      meta={<><Tag tone={a.serious ? 'danger' : 'warning'}>{a.serious ? 'Serious' : 'To look at'}</Tag><Tag>{TROUBLE[a.trouble]}</Tag><Tag>{channelName(a.channel, [])} · {whereOf(a)}</Tag><Tag>{sinceOf(a, days)}</Tag></>}
      actions={<>{(a.trouble === 'sales_drop' || a.trouble === 'spend_jump') && <Button size="sm" asChild><AdsLink href={whyHref(a)}>Why did it change?</AdsLink></Button>}<Button size="sm" asChild><AdsLink href={pageOf(a)}>Open the page <ArrowUpRight size={13} aria-hidden /></AdsLink></Button></>}
      tabs={done ? undefined : [{ id: 'do', label: 'What to do' }, { id: 'what', label: 'What happened' }, { id: 'before', label: 'Earlier' }]}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <>
        <Menu triggerProps={{ className: 'nds-btn', disabled: busy || !!held }} label={<><VolumeX size={14} aria-hidden /> Quiet</>} items={[{ id: '7', label: 'Quiet for 7 days', onSelect: () => void say('quiet', 7) }, { id: 'x', label: 'Quiet for good', onSelect: () => void say('quiet', null) }, { id: 's', separator: true }, { id: 'l', label: 'Change this limit…', onSelect: onLimits }]} />
        <Button heldReason={held} disabled={busy} onClick={() => void say('seen', null)}>I have seen it</Button><span className="ads-grow" />
        <OnTheWay flow={flow} all={steps.length} />{writes(c) && flow.phase !== 'sending' && <span className="ads-sub">{lines.length} of {c.lines.length} picked</span>}
        {flow.phase === 'sending' && <Leave flow={flow} onClose={onClose}>Close</Leave>}
        {c.repair === 'block' ? <Button variant="primary" asChild><AdsLink href={blockHref(a)}>Choose the searches</AdsLink></Button> : c.repair === 'look' ? <Button variant="primary" asChild><AdsLink href={pageOf(a)}>Open the page</AdsLink></Button>
          : <Go variant="primary" busy={flow.phase === 'sending'} heldReason={held ?? c.held ?? (steps.length ? null : 'Pick at least one line')} onClick={() => flow.start(steps)}><Check size={14} aria-hidden /> {lines.length === c.lines.length ? words.label : repairWords(a, { ...c, lines }).label}</Go>}</>}>
      {done ? <Results outcomes={flow.outcomes} noun="What" /> : <>
        {no && <Banner tone="danger" title="Not saved">{no}</Banner>}
        {tab === 'do' && <div className="ads-col ads-gap">
          {a.choices.length > 1 && <div className={a.choices.length > 2 ? 'ads-three' : 'ads-two'}>{a.choices.map((x, i) => { const w = repairWords(a, x); return <RadioCard key={x.repair} name="repair" checked={at === i} selected={at === i} onChange={() => { setAt(i); setOff(NONE) }} title={<>{w.label}{i === 0 && <> <Tag tone="info">Our pick</Tag></>}</>} description={w.says} /> })}</div>}
          {a.choices.length === 1 && <p className="ads-t-words">{words.says}</p>}
          {writes(c) && <p className="ads-sub">{test ? 'Test mode: it is saved in Nexus, and nothing goes to the shop.' : c.repair === 'month_more' || c.repair === 'drift_keep' ? 'It stays in Nexus. You can change it again at any time.' : once ? <>Sent at once. You can take it back. <Planned>{waitWords()} to stop it: </Planned></> : `After your press it waits ${waitWords()}. In that time you can stop all of it with one press.`}</p>}
          {writes(c) ? <Lines a={a} c={c} off={off} onOff={(list, put) => setOff((s) => flip(s, list, put))} /> : a.campaigns.length > 0 && <Table label="Its campaigns" columns={['Campaign']} rows={a.campaigns.slice(0, 50).map((x) => ({ id: x.id, cells: [<AdsLink key="l" className="ads-link" href={`/marketing/ads/${a.channel === 'ebay' ? 'ebay/' : ''}campaigns/${encodeURIComponent(x.id)}`}>{x.name}</AdsLink>] }))} />}
        </div>}
        {tab === 'what' && <div className="ads-col ads-gap">
          <KeyValue columns={3} items={[{ label: 'It costs', value: `${m.sum}${m.under ? ` ${m.under}` : ''}` }, { label: 'Where', value: `${channelName(a.channel, [])} · ${whereOf(a)}` }, { label: 'Campaigns', value: String(a.campaigns.length || '–') }]} />
          {a.chart ? <Table label="Day by day" columns={['Day', chartWords(a), ...(a.chart.limit != null ? ['The limit'] : [])]} align={[undefined, 'right', 'right']} rows={a.chart.days.map((d, i) => { const v = a.chart!.values[i], bad = a.chart!.limit != null && v != null && v > a.chart!.limit; return { id: d, cells: [dayWords(d), v == null ? '–' : <b key="v" className={bad ? 'ads-t-bad' : undefined}>{chartFormat(a)(v)}</b>, ...(a.chart!.limit != null ? [chartFormat(a)(a.chart!.limit!)] : [])] } }).reverse()} /> : <p className="ads-sub">There are no numbers day by day for this one.</p>}
        </div>}
        {tab === 'before' && <Timeline label="Earlier" steps={[...(a.mark ? [{ key: 'm', label: a.mark.state === 'seen' ? `${a.mark.by ?? 'Somebody'} has seen it` : a.mark.state === 'fixed' ? `Repaired by ${a.mark.by ?? 'somebody'}` : `Put on quiet by ${a.mark.by ?? 'somebody'}`, tone: 'neutral' as const, when: whenCap(a.mark.at) }] : []), { key: 'a', label: a.since ? 'It is like this since then' : `Nexus sees it in the numbers of ${days} days`, tone: a.serious ? 'danger' as const : 'warning' as const, when: a.since ? whenCap(a.since) : 'now' }]} />}
      </>}
    </DetailModal>
    <PastLimits flow={flow} />
  </>)
}

/** Every line that "Repair all" would send. What goes at once stands apart, without a tick from the start. */
export function RepairAll({ alerts, held, test, onClose, onMark }: { alerts: readonly AdsTodayAlert[]; held: string | null; test: boolean; onClose: () => void; onMark: Mark }) {
  const all = useMemo(() => alerts.flatMap((a) => { const c = inAll(a); return c ? [{ a, c, once: atOnce(a, c) }] : [] }), []) // eslint-disable-line react-hooks/exhaustive-deps -- what stood there when it opened
  const key = (a: AdsTodayAlert, id: string) => `${a.id}|${id}`
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set(all.filter((x) => x.once).flatMap((x) => x.c.lines.map((l) => key(x.a, l.id)))))
  const picked = all.map((x) => ({ ...x, lines: x.c.lines.filter((l) => !off.has(key(x.a, l.id))) })), steps: Step[] = picked.flatMap((x) => stepsOf(x.a, x.c, x.lines)), left = alerts.filter((a) => !all.some((x) => x.a.id === a.id)), done = useMemo(() => new Map(picked.map((x) => [x.a.id, x])), [off]) // eslint-disable-line react-hooks/exhaustive-deps
  const flow = useFlow((o) => { for (const x of done.values()) { const m = markOf(o.filter((y) => y.step.id.startsWith(`${x.a.id}:`))); if (m) void onMark(m, [x.a], null, m === 'fixed' ? repairWords(x.a, x.c).label : undefined) } }, test)
  const group = (once: boolean) => { const mine = all.filter((x) => x.once === once); return mine.length > 0 && (
    <section className="ads-col ads-gap"><div className="ads-row"><h4 className="ads-h">{once ? 'These go at once' : `These wait ${waitWords()}`}</h4>{once && <Tag tone="warning">Goes at once</Tag>}<span className="ads-sub">{once ? 'Nothing can stop them, so they wait here for a tick of their own. You can take them back.' : 'They leave together, and one press stops all of them.'}</span></div>
      {mine.map(({ a, c }) => <div key={a.id} className="ads-t-all"><div className="ads-t-allhead"><b>{titleOf(a)}</b><span className="ads-sub">{repairWords(a, c).label}. {channelName(a.channel, [])} gets it.</span></div><Lines a={a} c={c} label={titleOf(a)} off={new Set(c.lines.filter((l) => off.has(key(a, l.id))).map((l) => l.id))} onOff={(ids, put) => setOff((s) => flip(s, ids.map((id) => key(a, id)), put))} /></div>)}</section>) }
  return (<>
    <Modal className="am-win" open onClose={onClose} size="xl" title={flow.phase === 'done' ? outcomeWords(flow.outcomes) : `Repair ${all.length} of ${alerts.length}`} subtitle={flow.phase === 'done' ? undefined : 'Every line that is sent, and where it goes. Take a tick away where you do not agree.'}
      footer={flow.phase === 'done' ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><span className="ads-sub">{steps.length} of {all.reduce((n, x) => n + x.c.lines.length, 0)} lines picked</span><OnTheWay flow={flow} all={steps.length} /><span className="ads-grow" /><Leave flow={flow} onClose={onClose} /><Go variant="primary" busy={flow.phase === 'sending'} heldReason={held ?? (steps.length ? null : 'Pick at least one line')} onClick={() => flow.start(steps)}><Check size={14} aria-hidden /> Send {steps.length}</Go></>}>
      {flow.phase === 'done' ? <Results outcomes={flow.outcomes} noun="What" /> : <div className="ads-col ads-gap">{group(false)}{group(true)}
        {left.length > 0 && <Banner tone="info" title={`${left.length} ${left.length === 1 ? 'is' : 'are'} not in it`}>{left.slice(0, 8).map(titleOf).join('. ')}{left.length > 8 ? ' …' : '.'} {left.some((a) => a.trouble === 'month_budget') ? 'Slowing down a market is your own choice: open its alert. ' : ''}The others need a look of yours.</Banner>}</div>}
    </Modal>
    <PastLimits flow={flow} />
  </>)
}

export function AlertSettings({ limits, error, held, onRetry, onClose, onSaved }: { limits: readonly AdsTodayLimit[] | null; error: string | null; held: string | null; onRetry: () => void; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState<Record<string, string>>({}), [on, setOn] = useState<Record<string, boolean>>({}), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), was = (t: AdsTodayTrouble) => limits?.find((l) => l.trouble === t)
  const rows = LIMITS.map((l) => { const w = was(l.trouble), box = l.say.includes('n'), t = text[l.trouble] ?? limitText(l, w?.n ?? null), n = box ? limitOf(l, t) : null; return { l, box, t, on: on[l.trouble] ?? w?.on ?? true, bad: box && n === null, n, changed: !!w && ((on[l.trouble] !== undefined && on[l.trouble] !== w.on) || (box && n !== w.n)) } }), changed = rows.filter((r) => r.changed), bad = rows.some((r) => r.bad && r.on)
  const save = async () => {
    setBusy(true); setNo(null)
    try { const { status, body } = await post({ method: 'PUT', path: '/api/advertising/today/limits', body: { limits: changed.map((r) => ({ trouble: r.l.trouble, on: r.on, n: r.bad ? was(r.l.trouble)?.n ?? null : r.n })) } }); if (status < 300) { onSaved(); onClose() } else setNo(serverWords((body as { error?: string }).error, { status })) } catch { setNo('No answer from Nexus') } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="xl" title="When to warn me" subtitle="Your own limits, for all products and markets. They change nothing at the shops." footer={<><span className="ads-sub">{changed.length ? `${changed.length} changed` : ''}</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={held ?? (bad ? 'One number is not right yet' : changed.length ? null : 'Nothing is changed')} onClick={() => void save()}><Swap now={busy ? 'Saving…' : 'Save'} all={['Saving…']} /></Button></>}>
      <div className="ads-col ads-gap">
        {no && <Banner tone="danger" title="Not saved">{no}</Banner>}
        {error ? <Banner tone="danger" title="Your limits could not be read" action={<Button size="sm" onClick={onRetry}>Try again</Button>}>{error}</Banner> : !limits ? <Skeleton height={320} /> : (['Money', 'Products', 'eBay', 'Nexus'] as const).map((g) => <section key={g}><h4 className="ads-h">{g}</h4><ul className="ads-t-short words ads-t-cols2">{rows.filter((r) => r.l.group === g).map(({ l, box, t, on: is, bad: wrong }) => <li key={l.trouble}>
          <Toggle checked={is} disabled={!!held} onChange={() => setOn((x) => ({ ...x, [l.trouble]: !is }))} aria-label={TROUBLE[l.trouble]} />
          <span className="nm"><b>{TROUBLE[l.trouble]}</b><span className="ads-t-say">{l.say.map((w, i) => (w === 'n' ? <span key={i} className="ads-t-inl"><Input size="xs" inputMode="decimal" maxLength={6} disabled={!is || !!held} aria-label={`${TROUBLE[l.trouble]}: the limit`} aria-invalid={(wrong && is) || undefined} title={wrong ? `From ${l.min} to ${l.max}` : undefined} value={t} prefix={l.unit?.before} suffix={l.unit?.after} onChange={(e) => setText((x) => ({ ...x, [l.trouble]: e.target.value }))} /></span> : <span key={i}>{w} </span>))}</span>{box && wrong && is && <em className="ads-t-bad">A number from {l.min} to {l.max}</em>}</span></li>)}</ul></section>)}
        <Banner tone="info" title="How you hear about it">Today the bell rings when Nexus stops or a helper fails. <Planned>These alerts in the bell, a short message at 07:30, e-mail for serious ones: </Planned></Banner>
      </div>
    </Modal>
  )
}

export function ScoreWindow({ h, onClose }: { h: NonNullable<ReturnType<typeof healthOf>>; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} size="lg" title={`Health: ${h.now} of 100`} subtitle="Over 80 is good, under 50 is bad. Here is what pulls it down." footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className="ads-col ads-gap">
        {h.unread.length > 0 && <Banner tone="warning" title="This number is too good">Not read: {h.unread.join(', ')}. Its troubles are not in the number.</Banner>}
        <Waterfall label="What pulls the health down" format={(v) => String(v)} steps={[{ id: 's', kind: 'start', label: 'All is well', amount: 100, tone: 'info' }, ...h.pulls.map((p) => ({ id: p.id, kind: 'step' as const, label: `${p.n} ${p.label}`, amount: -p.loss, note: `${p.each} points each, at most ${p.most}.${p.note ? ` ${p.note}` : ''}` })), { id: 't', kind: 'total', label: 'Health now', amount: h.now }]} />
        <p className="ads-sub">One trouble counts once, however many campaigns it has. It is a count, not a promise. What stands on quiet, or was repaired, does not pull it down.</p>
      </div>
    </Modal>
  )
}

/** Put the bids of a product very low, or give them back: only the campaigns that sell nothing else are ticked. */
export function HoldWindow({ h, alert, held, test, onClose, onMark }: { h: AdsTodayHold; /** The alert that carries its lines. */ alert: AdsTodayAlert; held: string | null; test: boolean; onClose: () => void; onMark: Mark }) {
  const back = h.trouble === 'back', c = alert.choices.find((x) => x.repair === (back ? 'give_back' : 'bids_low'))!, [off, setOff] = useState<ReadonlySet<string>>(NONE), lines = c.lines.filter((l) => !off.has(l.id)), steps = stepsOf(alert, c, lines), done = (o: readonly Outcome[]) => { const m = markOf(o); if (m) void onMark(m, [alert], null, m === 'fixed' ? repairWords(alert, c).label : undefined) }, flow = useFlow(done, test)
  return (<>
    <Modal className="am-win" open onClose={onClose} size="xl" title={flow.phase === 'done' ? outcomeWords(flow.outcomes) : back ? 'Give the bids back' : 'Put the bids very low'} subtitle={flow.phase === 'done' ? undefined : back ? 'The product is back in stock, but these bids stayed low.' : 'The ads stay on and cost almost nothing. Nexus never pauses them.'}
      footer={flow.phase === 'done' ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><span className="ads-sub">{back ? <>Sent at once. <Planned>{waitWords()} to stop it: </Planned></> : 'Low bids go at once, without waiting.'}</span><span className="ads-grow" /><Leave flow={flow} onClose={onClose} /><Go variant="primary" busy={flow.phase === 'sending'} heldReason={held ?? (steps.length ? null : 'Pick at least one line')} onClick={() => flow.start(steps)}><Check size={14} aria-hidden /> {repairWords(alert, { ...c, lines }).label}</Go></>}>
      {flow.phase === 'done' ? <Results outcomes={flow.outcomes} noun="Campaign" /> : <div className="ads-col ads-gap">
        <KeyValue columns={3} items={[{ label: h.product.name, value: <Tag tone={HOLD[h.trouble].tone}>{HOLD[h.trouble].word}</Tag> }, { label: 'Stock', value: stockWords(h) }, { label: 'Next delivery', value: nextWords(h) }]} />
        <Lines a={alert} c={c} off={off} onOff={(ids, put) => setOff((s) => flip(s, ids, put))} label="Bids" />
        {back ? <Banner tone="info" title="Why did they stay low?">{h.lowBy ? `“${h.lowBy}”` : 'The stop for sold-out products'} puts bids low. <Planned>Giving them back by itself when stock returns: </Planned></Banner> : h.campaigns > c.lines.length ? <p className="ads-sub">{h.campaigns - c.lines.length} more campaigns also sell other products: they are left alone.</p> : null}
      </div>}
    </Modal>
    <PastLimits flow={flow} />
  </>)
}
