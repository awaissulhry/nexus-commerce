'use client'

/**
 * One budget in one window: this month (or one to come), the money of each day, its campaigns with their lowest and highest
 * budget, and the months before. Everything saved here stays in Nexus.
 */
import { useMemo, useState } from 'react'
import { Moon, Search } from 'lucide-react'
import { adsMonthParts, adsMonthPlus, type AdsMonthAnswer, type AdsMonthRow } from '@nexus/shared/ads-month'
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, Field } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Tag, Toggle } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Table, Tiles } from '../../_parts/money/Fit'
import { budgetFault, centsOf, euro, euro0, many, pct, signOf } from '../../_parts/money/format'
import { EditNum } from '../../_parts/money/parts'
import { NotRead, ReadingLines } from '../../_parts/states'
import { heldSays, heldTitle } from '../../_shared/ebayMonth'
import { Planned } from '../../_parts/Planned'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { Curve, Held } from '../_parts'
import { sendSaves } from '../_data/save'
import { calendarOf, shapeOf, weightsOf } from '../_model/calendar'
import { asksWords, backWords, curveOf, dayWords, draftKey, endAt, goesOnWords, haltOf, haltWords, keptOffWords, laneTag, lineOf, monthFault, monthLong, monthName, oldLimits, pausedWhy, placeWords, saveBrands, savePlan, storedOf, willGoOver, type Limits, type MonthDraft, type MonthSave, type OldLimit, type PlanChange } from '../_model/month'
import { DaysCard, type DaysValue } from './DaysCard'
import { dayLong, STEPS, type Said } from './MonthTab'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

const text = (cents: number | null | undefined) => (cents == null ? '' : cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2))

export function MonthWindow({ m, row: r, ids, tab: t0, held, onGo, onClose, onSaved, onTab, onPaused }: { m: AdsMonthAnswer; row: AdsMonthRow; ids: readonly string[]; tab: string | null; held: string | null; onGo: (id: string) => void; onClose: () => void; onSaved: (s: Said) => void; onTab: (t: string | null) => void; onPaused?: () => void }) {
  const boxes = useBoxes(), halt = haltOf(r)
  const past = m.kind === 'past', now = m.kind === 'now', amazon = !r.standing, shut = held ?? r.noWrite, name = monthName(m.month), after = adsMonthPlus(m.month, 1), next = monthName(after, m.month), first = dayWords(after, 1)
  const tabs = [{ id: 'month', label: now ? 'This month' : past ? 'The month' : 'The plan' }, ...(amazon ? [{ id: 'days', label: 'Money for each day' }] : []), ...(past ? [] : [{ id: 'camps', label: 'Campaigns', count: r.campaigns }]), { id: 'past', label: 'Past months' }], tab = tabs.some((t) => t.id === t0) ? t0! : 'month'
  // ── what a person types; nothing is saved before "Save" ──
  const [budget, setBudget] = useState(text(r.plan.budgetCents)), [nextText, setNextText] = useState(text(r.next?.budgetCents)), [pace, setPace] = useState(r.plan.pace ?? false), [stop, setStop] = useState(r.plan.stop), [brands, setBrands] = useState(r.brands?.on ?? true), brandsNew = !!r.brands && brands !== r.brands.on
  const start = useMemo((): DaysValue => { const shape = shapeOf(r.plan.calendar, m.month, m.days); return { shape, weights: shape && shape !== 'last' ? weightsOf(shape, m.month, m.days, null, m.month) : adsMonthParts(r.plan.calendar, m.days) } }, [r.plan.calendar, m.month, m.days])
  const [days, setDays] = useState<DaysValue | null>(null), [day, setDay] = useState(Math.min(m.days, m.done + 2)), [lim, setLim] = useState<Record<string, Limits>>({}), [find, setFind] = useState(''), [status, setStatus] = useState('ENABLED'), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  const typed = centsOf(budget), typedNext = centsOf(nextText), wrong = monthFault(typed), wrongNext = monthFault(typedNext)
  const draft: MonthDraft = { [draftKey(r.id, 'budget')]: typed, [draftKey(r.id, 'pace')]: r.plan.pace === null ? null : pace, [draftKey(r.id, 'stop')]: stop }, l = lineOf(r, draft, m), was = lineOf(r, {}, m), cap = l.cap ?? 0, line = was.look.lineCents, over = was.look.overCents, slow = was.look.leftPerDayCents
  // The round number over the end of the month. At the end of a month that can be the limit of now or less: then there is nothing to raise.
  const round = line == null || typed == null || Number.isNaN(typed) ? null : Math.ceil(line / 5000) * 5000, more = round != null && round > (r.plan.budgetCents ?? 0) ? round : null, seven = endAt([was], m.days, m.done, 7)

  // ── its campaigns, only while they are looked at ──
  const from = `${m.month}-01`, to = `${m.month}-${String(Math.max(1, m.done)).padStart(2, '0')}`, looks = tab === 'camps'
  const camps = useRead<AdsManagerAnswer<AdsManagerCampaignLine>>(looks ? `manager/lines?${new URLSearchParams({ at: r.place, level: 'campaigns', ...(now && m.done ? { from, to } : {}), sort: 'spend', size: '200', sets: 'settings', status: 'on,sleeping,paused' })}` : null)
  const old = useRead<{ campaigns: OldLimit[] }>(looks && amazon ? `budget-manager/campaigns?marketplace=${encodeURIComponent(r.market)}&month=${m.month}` : null), stale = useMemo(() => oldLimits(old.data?.campaigns ?? []), [old.data])
  const limitOf = (c: AdsManagerCampaignLine): Limits => lim[c.id] ?? { min: c.settings?.minBudgetCents ?? null, max: c.settings?.maxBudgetCents ?? null }
  const setLimit = (c: AdsManagerCampaignLine, side: 'min' | 'max', v: number | null) => setLim((x) => { const next = { ...limitOf(c), [side]: v }, same = next.min === (c.settings?.minBudgetCents ?? null) && next.max === (c.settings?.maxBudgetCents ?? null), { [c.id]: _was, ...rest } = x; return same ? rest : { ...rest, [c.id]: next } })
  const faultOf = (c: AdsManagerCampaignLine, side: 'min' | 'max'): string | null => { if (!(c.id in lim)) return null; const v = limitOf(c), x = v[side]; return x == null ? null : budgetFault(x) ?? (v.min != null && v.max != null && v.min > v.max ? 'The lowest is over the highest' : null) }
  const all = camps.data?.lines ?? [], seen = all.filter((c) => (status === 'all' || (status === 'PAUSED' ? c.status === 'paused' : c.status !== 'paused')) && c.name.toLowerCase().includes(find.trim().toLowerCase())), badLimit = all.flatMap((c) => [faultOf(c, 'min'), faultOf(c, 'max')]).find(Boolean) ?? null

  // ── what changed ──
  const calendar = days ? calendarOf(days.weights, m.done, r.plan.calendar) : null
  const change: PlanChange = { ...(typed !== storedOf(r, 'budget') && !Number.isNaN(typed) ? { budgetCents: typed } : {}), ...(amazon && pace !== (r.plan.pace ?? false) ? { pace } : {}), ...(amazon && stop !== r.plan.stop ? { stop } : {}), ...(calendar ? { calendar: days!.shape === 'same' ? [] : calendar } : {}) }
  const later = now && r.next && !r.standing && typedNext !== r.next.budgetCents && !Number.isNaN(typedNext) ? { budgetCents: typedNext } : null
  const saves: MonthSave[] = [...(Object.keys(change).length ? [savePlan(r, m.month, r.plan, change, ['month'])] : []), ...(later ? [savePlan(r, after, r.next!, later, ['next'], m.month)] : []), ...(brandsNew ? [saveBrands(r, brands)] : [])], n = Object.keys(change).length + (later ? 1 : 0) + (brandsNew ? 1 : 0) + Object.keys(lim).length
  const save = async () => {
    setBusy(true); setBad(null)
    const s = await sendSaves(saves), limits = Object.entries(lim), done: Array<{ id: string; was: Limits }> = [], no: string[] = Object.values(s.results).filter((x) => !x.ok).map((x) => x.words)
    const put = (id: string, v: Limits) => call<{ ok?: boolean; error?: string }>('POST', 'budget-manager/campaign-limit', { marketplace: r.market, month: m.month, campaignId: id, minCents: v.min, maxCents: v.max })
    for (const [id, v] of limits) { const c = all.find((x) => x.id === id), a = await put(id, v); if (a.ok) done.push({ id, was: { min: c?.settings?.minBudgetCents ?? null, max: c?.settings?.maxBudgetCents ?? null } }); else no.push(`${c?.name ?? 'A campaign'}: ${a.error}`) }
    if (done.length) emitAdsChange('ads.guardrail.changed')
    setBusy(false)
    if (no.length) { setLim((x) => Object.fromEntries(Object.entries(x).filter(([id]) => !done.some((d) => d.id === id)))); setBad(no.join(' ')); if (!s.ok && !done.length) return }
    const said: Said = { tone: no.length ? 'warning' : 'success', title: no.length ? `${placeWords(r)}: a part is not saved` : `${placeWords(r)} is saved`, words: no.length ? no.join(' ') : m.engine.state === 'on' && now ? 'The helpers act in at most 30 minutes.' : 'It stays in Nexus.', back: () => { void (async () => {
      const b = await s.back(), fail = Object.values(b).filter((x) => !x.ok).map((x) => x.words)
      for (const d of done) { const a = await put(d.id, d.was); if (!a.ok) fail.push(a.error) }
      if (done.length) emitAdsChange('ads.guardrail.changed')
      onSaved(fail.length ? { tone: 'warning', title: `${placeWords(r)}: a part was not taken back`, words: fail.join(' ') } : { tone: 'success', title: `${placeWords(r)} is as before` })
    })() } }
    onSaved(said); if (!no.length) onClose()
  }
  const heldSave = busy ? 'One moment…' : boxes.why ?? wrong ?? wrongNext ?? badLimit ?? (n ? null : 'Nothing is changed')
  const title = `${placeWords(r)}, ${past || !now ? monthLong(m.month) : name}`, sub = past ? `Closed. ${r.spendCents == null ? 'No day of it was read.' : `${euro0(r.spendCents, r.currency)}${r.plan.budgetCents ? ` of ${euro0(r.plan.budgetCents, r.currency)}` : ''} were spent.`}` : !now ? `A plan. It starts on ${dayWords(m.month, 1)}.` : line == null ? 'No day of this month is read yet.' : over != null && !was.fits ? `At the speed of today it costs ${euro0(line, r.currency)}: ${euro0(over, r.currency)} over the limit.` : over == null ? `At the speed of today it costs ${euro0(line, r.currency)}. There is no limit.` : `At the speed of today it costs ${euro0(line, r.currency)}: it fits.`

  const daysOf = (value: DaysValue, shutNow: boolean) => <DaysCard m={m} row={r} budgetCents={typed != null && !Number.isNaN(typed) && typed > 0 ? typed : null} value={value} onChange={setDays} held={shutNow} day={day} onDay={setDay} />
  const switches = amazon ? <>
    <div className="ads-m-switch"><span className="t"><b>Keep the pace</b><span>{now ? 'When the month would go over, each campaign gets its part of the money that is left, by its part of the spend. Most budgets go down, some go up. Never past your lowest and highest.' : `Only for ${name}. It acts when the month would go over.`}</span></span><SegmentedControl size="sm" ariaLabel="Keep the pace" value={pace ? 'AUTO' : 'OFF'} onChange={(v) => setPace(v === 'AUTO')} options={STEPS} /></div>
    <div className="ads-m-switch"><span className="t"><b>Stop at the limit</b><span>All bids go very low until the next 1st. {r.goesOn && <b>{goesOnWords([r])} </b>}{now && ' It can come up to one day late: Amazon tells the spend of a day the next morning.'}{r.settingsLimitCents != null && !stop && <><br /><b>Off here, but your limit of {euro0(r.settingsLimitCents, r.currency)} in Ads settings stops this market too.</b> <AdsLink className="ads-link" href="/marketing/ads/settings?tab=limits">Open that limit</AdsLink></>}</span></span><Toggle checked={stop} onChange={setStop} aria-label="Stop at the limit" /></div>
    {r.brands && <div className="ads-m-switch"><span className="t"><b>Pause Brands at the limit</b><span>Very low bids do not stop Sponsored Brands, and Display that pays for views. At the limit Nexus pauses them, and switches them on again on the 1st.{r.brands.on && r.brands.campaigns > 0 && !r.brands.paused && ` Here: ${many(r.brands.campaigns, 'campaign')}.`}{!brands && r.brands.paused && <b> Off: what is paused now comes back in at most 30 minutes.</b>}{!stop && r.settingsLimitCents == null && ' It works only with “Stop at the limit”.'}</span></span><Toggle checked={brands} onChange={setBrands} aria-label="Pause Brands at the limit" /></div>}
  </> : <>
    <div className="ads-m-switch"><span className="t"><b>Keep the pace</b><span>Not on eBay: there is no engine for it yet.</span></span><Tag>Planned</Tag></div>
    <div className="ads-m-switch"><span className="t"><b>At the limit</b><span>Nexus stops in this market only: it changes nothing more there until the next 1st, or until you raise the limit. The ads go on and may cost more.</span></span><Tag>Always</Tag></div>
  </>
  const field = <Field label={r.standing ? 'Limit of every month' : `Budget of ${name}`} hint={r.standing ? 'One number for all months. Empty = no limit' : 'Empty = no limit'} error={wrong ?? undefined}><Input prefix={signOf(r.currency)} inputMode="decimal" value={budget} placeholder="Not set" onChange={(e) => setBudget(e.target.value)} /></Field>
  const footer = past || tab === 'past' || shut ? undefined : <><span className="ads-sub">{now ? 'Saved in Nexus. The helpers act in at most 30 minutes.' : `Saved in Nexus. It starts on ${dayWords(m.month, 1)}.`}</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => void save()} heldReason={heldSave}>Save</Button></>

  return (
    <BoxesOf boxes={boxes}><DetailModal open onClose={onClose} title={title} subtitle={sub} meta={<>{now ? line != null && over != null && <Tag tone={was.fits ? 'positive' : willGoOver(was) ? 'danger' : 'warning'}>{was.fits ? 'Fits' : willGoOver(was) ? 'Does not fit' : laneTag(was, m.month)!.word}</Tag> : <Tag tone={past ? 'neutral' : 'info'}>{past ? 'Closed' : 'Not started'}</Tag>}<Tag>{many(r.campaigns, 'campaign')}</Tag></>}
      nav={{ ids: [...ids], current: r.id, onGo, noun: 'budget' }} activeTab={tab} onTabChange={(t) => onTab(t === 'month' ? null : t)} tabs={tabs} footer={footer}>
      <div className="ads-col ads-gap">
        {bad && <Banner tone="danger" title="Not everything is saved">{bad}</Banner>}
        {now && halt && <Banner tone="warning" icon={<Moon size={18} aria-hidden />} title={`At its limit since ${dayLong(halt.since)}: Nexus stopped it`} action={more && !shut ? <Button size="sm" onClick={() => { setBudget(text(more)); onTab(null) }}>Raise to {euro0(more, r.currency)}</Button> : undefined}>{haltWords([r])}. {backWords(first, m.engine.state, true)} <b>{goesOnWords([r], true)}</b></Banner>}
        {now && asksWords([r]) && <Banner tone="danger" title={asksWords([r])} action={onPaused && <Button size="sm" onClick={onPaused}>{r.brands!.paused!.campaigns.length === 1 ? 'See it…' : 'See them…'}</Button>}>Amazon gave no answer, so Nexus does not know if a person switched {r.brands!.paused!.campaigns.filter((c) => c.asks).length === 1 ? 'it' : 'them'} off.</Banner>}
        {now && pausedWhy([r]) && <p className="ads-sub">{pausedWhy([r])} {onPaused && <Button size="sm" variant="link" onClick={onPaused}>{r.brands!.paused!.campaigns.length === 1 ? 'See it, and bring it back…' : 'See them, and bring them back…'}</Button>}</p>}
        {now && keptOffWords([r]) && <p className="ads-sub">{keptOffWords([r])} {onPaused && !pausedWhy([r]) && <Button size="sm" variant="link" onClick={onPaused}>{r.brands!.keptOff!.length === 1 ? 'See it…' : 'See them…'}</Button>}</p>}
        {!past && shut && <Banner tone="info" title="Only read" action={r.noWrite ? <Button size="sm" asChild><AdsLink href="/settings/advertising">Let Nexus write…</AdsLink></Button> : undefined}>{r.noWrite ? `You see the plan and the spend. Nexus cannot slow it down or stop it. ${r.noWrite}` : shut}</Banner>}
        {now && r.heldSince && <Banner tone="warning" title={`${heldTitle(r.name, 1)} since ${dayLong(r.heldSince)}`} action={more && !shut ? <Button size="sm" onClick={() => { setBudget(text(more)); onTab(null) }}>Raise to {euro0(more, r.currency)} for every month</Button> : undefined}>{heldSays(1, !!r.shopStopped)} One limit stands for every month, so a higher one counts in the next months too.</Banner>}
        {tab === 'month' && <Held on={!past && !!shut}><div className="ads-m-win2">
          <div className="ads-col ads-gap">
            {now ? <>
              <Curve data={curveOf([l], m.days, m.done)} capCents={cap} currency={r.currency} height={264} done={m.done} />
              {line != null && <p className="ads-small ads-sub">Counted from {many(was.look.readDays, 'full day')}{was.look.readDays < 8 ? ' (a week or less says little)' : ''}{was.look.readDays < m.done ? `, ${many(m.done - was.look.readDays, 'day')} not read` : ''}. A straight line says <b>{euro0(line, r.currency)}</b>.{seven != null && <> With the speed of the last 7 days: <b>{euro0(seven, r.currency)}</b>.</>}</p>}
              <Tiles size="sm" metrics={[{ label: 'Spent', value: r.spendCents == null ? '–' : euro0(r.spendCents, r.currency), hint: m.done ? `until yesterday, day ${m.done}` : 'known tomorrow' }, { label: 'Left a day', value: l.look.leftPerDayCents == null ? '–' : euro0(l.look.leftPerDayCents, r.currency), hint: l.look.perDayCents == null ? undefined : `you spend ${euro0(l.look.perDayCents, r.currency)}` }, { label: 'Ends at', value: l.look.endsCents == null ? '–' : euro0(l.look.endsCents, r.currency), hint: l.look.overCents == null ? 'no limit' : l.look.emptyDay ? `limit about ${dayWords(m.month, l.look.emptyDay)}` : `${euro0(Math.max(0, -l.look.overCents), r.currency)} under` }]} />
              {!was.fits && !shut && over != null && <div><b className="ads-h">What you can do</b><div className="ads-row" style={{ marginTop: 8 }}>{more != null && r.plan.budgetCents != null && more > r.plan.budgetCents && <Button size="sm" onClick={() => setBudget(text(more))}>Give {euro0(more - r.plan.budgetCents, r.currency)} more{r.standing && ' in every month'}</Button>}{amazon && !halt && slow != null && <Button size="sm" onClick={() => { setPace(true); setStop(true) }}>Slow down to {euro0(slow, r.currency)} a day</Button>}<Button size="sm" onClick={() => onTab('camps')}>Cut the campaigns that lose money…</Button></div></div>}
            </> : r.standing ? <p className="ads-sub">{past ? 'What the limit was in this month is not kept anywhere.' : 'On eBay one limit stands for every month: change it here, and it counts now too.'}</p> : past || l.budget ? daysOf(days ?? start, !!shut || past) : <p className="ads-sub">Type a budget first. Then you see the money for each day.</p>}
          </div>
          <div>{past ? <Tiles size="sm" metrics={[{ label: 'Budget', value: r.plan.budgetCents == null ? '–' : euro0(r.plan.budgetCents, r.currency), hint: r.plan.budgetCents == null ? 'none was stored' : undefined }, { label: 'Spent', value: r.spendCents == null ? '–' : euro0(r.spendCents, r.currency) }, ...(r.plan.budgetCents != null && r.spendCents != null ? [{ label: r.spendCents > r.plan.budgetCents ? 'Over' : 'Left', value: euro0(Math.abs(r.plan.budgetCents - r.spendCents), r.currency) }] : [])]} /> : <>
            {field}{switches}
            <div className="ads-m-switch"><span className="t"><b>Same budget every month <Planned why="Nothing copies a month today. It needs a small job on the 1st" /></b><span>On the 1st Nexus copies the budget and both helpers. Until then you copy it with the arrow to the next month.</span></span></div>
            {now && r.next && !r.standing && <Field label={`Budget of ${next}`} hint={r.next.id ? <>Its two helpers and its days: <AdsLink className="ads-link" href={`/marketing/ads/budget-manager?m=1&open=${encodeURIComponent(r.id)}`}>open {next}</AdsLink></> : `Its helpers start as in ${name}`} error={wrongNext ?? (nextText.trim() === '' && !shut ? `Not set: from ${first} nothing guards this market` : undefined)}><Input prefix={signOf(r.currency)} inputMode="decimal" value={nextText} placeholder="Not set" onChange={(e) => setNextText(e.target.value)} /></Field>}
          </>}</div>
        </div></Held>}
        {tab === 'days' && <Held on={!past && !!shut}>{daysOf(days ?? start, !!shut || past)}</Held>}
        {tab === 'camps' && <div className="ads-col">
          <p className="ads-sub">{amazon ? 'Lowest and highest budget a day. Every helper and every rule stays between them, and you are asked before you go past them.' : 'Its campaigns with what they cost. A General campaign pays a rate and has no budget.'}</p>
          {stale.size > 0 && Object.keys(lim).length === 0 && <Banner tone="warning" title={`${many(stale.size, 'old limit')} ${stale.size === 1 ? 'is' : 'are'} not in use`} action={shut ? undefined : <Button size="sm" onClick={() => setLim(Object.fromEntries(stale))}>Fill them in</Button>}>They were saved for one month only, by the old Budget Manager. Fill them in, look at them, then save.</Banner>}
          <div className="ads-row"><span className="ads-search"><Input size="sm" leadingIcon={<Search size={14} />} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search campaigns" aria-label="Search campaigns" /></span><SegmentedControl size="sm" ariaLabel="Status" value={status} onChange={setStatus} options={[{ value: 'ENABLED', label: 'Enabled' }, { value: 'PAUSED', label: 'Paused' }, { value: 'all', label: 'All' }]} />{camps.data && <span className="ads-sub">{seen.length} of {all.length}</span>}</div>
          {camps.error && !camps.data ? <NotRead what="The campaigns" onRetry={() => void camps.again()}>Their limits hold as before.</NotRead> : !camps.data ? <ReadingLines rows={6} label="the campaigns" /> : !seen.length ? <p className="ads-sub">{all.length ? 'No campaign fits.' : 'No campaign is here.'}</p> : <Table label="Campaigns" density="roomy" stackOnPhone columns={['Campaign', now && m.done ? name : '30 days', 'ACoS', 'Budget a day', ...(amazon ? ['Lowest', 'Highest'] : [])]} widths={amazon ? ['34%', '12%', '10%', '14%', '15%', '15%'] : ['46%', '18%', '14%', '22%']} align={[undefined, 'right', 'right', 'right', ...(amazon ? ['right' as const, 'right' as const] : [])]}
            rows={seen.slice(0, 100).map((c) => { const v = limitOf(c), box = (side: 'min' | 'max', w: string) => <EditNum key={side} value={v[side]} was={(side === 'min' ? c.settings?.minBudgetCents : c.settings?.maxBudgetCents) ?? null} quiet bad={faultOf(c, side)} held={shut ?? (c.access.mayWrite === 'read' ? c.access.why : null)} unit="€" currency={c.currency} w={76} label={`${w} budget of ${c.name}`} onChange={(x) => setLimit(c, side, x)} />, goal = c.settings?.targetAcosPct ?? null
              return { id: c.id, cells: [<b key="n">{c.name}</b>, euro0(c.numbers.spendCents, c.currency), c.numbers.acos == null ? (c.numbers.spendCents ? 'No sale' : '–') : <span key="a" className={goal != null && c.numbers.acos > goal ? 'ads-m-bad' : undefined}>{pct(c.numbers.acos)}{goal != null && c.numbers.acos > goal ? ', over the goal' : ''}</span>, c.settings?.budgetCents == null ? 'Pays a rate' : euro(c.settings.budgetCents, c.currency), ...(amazon ? [box('min', 'Lowest'), box('max', 'Highest')] : [])] } })} />}
          {seen.length > 100 && <p className="ads-sub">+ {seen.length - 100} more. Search for one.</p>}
        </div>}
        {tab === 'past' && <Past place={r.place} currency={r.currency} standing={r.standing} />}
      </div>
    </DetailModal></BoxesOf>
  )
}

function Past({ place, currency, standing }: { place: string; currency: string | null; standing: boolean }) {
  const read = useRead<{ items: Array<{ month: string; budgetCents: number | null; stop: boolean; spendCents: number; readDays: number; days: number }> }>(`money-pages/month/past?place=${encodeURIComponent(place)}`)
  if (read.error && !read.data) return <NotRead what="The months before" onRetry={() => void read.again()}>The numbers of this month are good.</NotRead>
  if (!read.data) return <ReadingLines rows={4} label="the months before" />
  if (!read.data.items.length) return <p className="ads-sub">No month before this one was read.</p>
  const what = (x: (typeof read.data.items)[number]) => (x.budgetCents == null ? (standing ? 'The limit of then is not kept' : 'No budget was set') : x.spendCents > x.budgetCents ? (x.stop ? 'Over the limit, the stop was on' : 'Over the limit, no stop was set') : 'Fits')
  return <Table label="Past months" density="roomy" stackOnPhone columns={['Month', 'Budget', 'Spent', 'Used', 'What happened']} align={[undefined, 'right', 'right', 'right', 'left']} widths={['20%', '15%', '15%', '12%', '38%']}
    rows={read.data.items.map((x) => ({ id: x.month, cells: [<b key="b">{monthLong(x.month)}</b>, x.budgetCents == null ? '–' : euro0(x.budgetCents, currency), euro0(x.spendCents, currency), x.budgetCents ? pct((x.spendCents / x.budgetCents) * 100) : '–', `${what(x)}${x.readDays < x.days ? `. Only ${x.readDays} of ${x.days} days were read` : ''}`] }))} />
}
