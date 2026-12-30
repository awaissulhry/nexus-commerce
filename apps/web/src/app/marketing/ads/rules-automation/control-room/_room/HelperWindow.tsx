'use client'

/** One helper in one window: What it does · Last looks · What it changed · Limits. The same shape for a rule and a helper of Nexus. */
import { Swap } from '../../../_parts/Swap'
import { useMemo, useState, type ReactNode } from 'react'
import { Archive, CheckCircle2, Circle, CircleSlash2, LockKeyhole, Pencil, Play, ShieldAlert, TriangleAlert, Zap } from 'lucide-react'
import type { AdsRoom, AdsRoomHelper, AdsRoomOne, AdsRoomRun, AdsRoomStep } from '@nexus/shared/ads-room'
import { nowOf, roomRank } from '@nexus/shared/ads-room'
import type { AdsTodayLog } from '@nexus/shared/ads-today'
import { Banner, Disclosure, KeyValue, Modal } from '@/design-system/components'
import { DetailModal, type DetailNav, type ReviewConflict } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Skeleton, Tag, Tooltip } from '@/design-system/primitives'
import { PercentStepper } from '../../../_parts/PercentStepper'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, marketName } from '../../../_frame'
import { whenCap } from '../../../campaigns/_manager/format'
import { NotRead } from '../../../_parts/states'
import { Table } from '../../../_parts/Table'
import { Wraps } from '../../../_parts/Wraps'
import { raiseHref } from '../../../_shared/ebayMonth'
import { plainWords } from '../../../_shared/serverWords'
import { changeWords, titleOf, underOf, whyOf, WENT } from '../../../_today/change'
import { plural } from '../../../_today/values'
import { call, useRead } from '../../dayparting/_data/api'
import type { StoredRule } from '../../_rules/ruleSettings'
import { WhereBoxes } from '../../_rules/RuleParts'
import { coverOf, pickedIn, sameWhere, whereOf, whereOpen, type WhereDraft } from '../../_rules/where'
import type { ScopeOptionsAnswer } from '../../_shared/scopeFilter/scopeFilterModel'
import '../../_rules/rules.css'
import { asksHref } from './Helpers'
import { helperLines, LIMIT, limitTyped, saidLimit, whereSaid } from './helperLines'
import { ADS_ROOM_STEPS, closedWords, ENGINE, heldWords, limitHeldWords, LIMITS, logOf, mayPick, nameOf, NOT_TAKEN, runSays, SAYS, SHOP, told, TROUBLE, underName, WORD } from './model'
import { LookAndSave, type LookLine } from './LookAndSave'
import { archiveHeld, lookNowEbay, runNow } from './saves'
import { NEEDS_MONEY } from '../../../_shared/whole'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

export const HELPER_TABS = ['what', 'runs', 'did', 'limits'] as const
export type HelperTab = (typeof HELPER_TABS)[number]
const typedOf = (value: number | string | null, unit: string): string => (value === null ? '' : unit === 'money' ? (Number(value) / 100).toFixed(2) : String(value))
const RESULT: Readonly<Record<AdsRoomRun['result'], { word: string; tone: 'positive' | 'danger' | 'neutral' | 'info' }>> = { done: { word: 'Done', tone: 'positive' }, failed: { word: 'Failed', tone: 'danger' }, nothing: { word: 'Changed nothing', tone: 'neutral' }, running: { word: 'It looks now', tone: 'info' } }
const took = (ms: number | null): string => (ms === null ? '' : ms < 1000 ? 'under 1 s' : ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function HelperWindow({ h, room, step: drafted, nav, tab, onTab, held, heldRun, onClose, onArchive, onSaved }: {
  h: AdsRoomHelper; room: AdsRoom; /** What was picked in the list and is not saved. */ step: AdsRoomStep; nav: DetailNav; tab: HelperTab; onTab: (t: HelperTab) => void
  held: string | null; /** Why it cannot be started by hand. */ heldRun: string | null; onClose: () => void; onArchive: () => void; onSaved: (steps: readonly string[]) => void
}) {
  const seesMoney = usePermission(FIELDS.financialsAdspendView)
  const one = useRead<AdsRoomOne>(`room/helper?id=${encodeURIComponent(h.id)}`, { keep: false }), log = logOf(h), did = useRead<AdsTodayLog>(tab === 'did' && log.exact ? `today/log?${log.query}&per=20` : null, { keep: false })
  const rule = h.kind === 'rule' && h.channel === 'amazon', ruleId = h.id.slice(h.id.indexOf(':') + 1), whereHere = rule && h.job !== 'harvest', stored = useRead<{ rule: StoredRule }>(whereHere ? `automation-rules/${encodeURIComponent(ruleId)}` : null, { keep: false }), options = useRead<ScopeOptionsAnswer>(whereHere && tab === 'what' ? 'scope-options' : null)
  const [step, setStep] = useState(drafted), [order, setOrder] = useState<number | null>(null), [where, setWhere] = useState<WhereDraft | null>(null), [typed, setTyped] = useState<Readonly<Record<string, string>>>({}), [look, setLook] = useState(false), [run, setRun] = useState(false), [ran, setRan] = useState(false)
  const o = one.data, name = nameOf(h), dial = room[h.channel], now = nowOf(h, step, dial), holds = heldWords(now, h.channel, step), shut = closedWords(h.closed, h), under = underName(h, room.campaigns, !!dial?.stopped), picked = stored.data ? pickedIn(stored.data.rule) : []
  const was = useMemo(() => (stored.data && options.data ? whereOf(stored.data.rule, options.data) : null), [stored.data, options.data]), cover = options.data && (where ?? was) ? coverOf((where ?? was)!, picked, options.data) : null, moved = !!(was && where && !sameWhere(was, where)), can = h.steps.length > 0

  // ── what is changed and not saved ──
  const limits = (o?.limits ?? []).filter((l) => l.key in typed && typedOf(l.value, l.unit) !== typed[l.key]!.trim()), wrong = limits.find((l) => limitTyped(typed[l.key]!, l.unit) === undefined), n = (step !== h.step ? 1 : 0) + (order !== null && order !== h.order ? 1 : 0) + (moved ? 1 : 0) + limits.length
  const boxes = useBoxes(), why = held ?? (boxes.why ? boxes.why : n === 0 ? 'Nothing is changed yet' : wrong ? `“${LIMIT[wrong.key]?.name ?? wrong.key}” needs a number` : where && whereOpen(where) ? 'Pick where it may act first' : moved && cover?.hit === 0 ? 'The place it may act in has 0 campaigns. Pick another one' : null)
  const lines = (): LookLine[] => helperLines({ h, name, dial, step, order, limits: limits.map((l) => ({ now: l, next: limitTyped(typed[l.key]!, l.unit) ?? null })), place: moved && was && where && options.data ? { was, next: where, options: options.data, hit: cover?.hit ?? null } : null })
  /** All that is about to be written is read again: somebody else may have changed it a minute ago. */
  const check = async (): Promise<ReviewConflict[] | string> => {
    const [a, mine, place] = await Promise.all([call<AdsRoom>('GET', 'room/helpers'), limits.length ? call<AdsRoomOne>('GET', `room/helper?id=${encodeURIComponent(h.id)}`) : null, moved ? call<{ rule: StoredRule }>('GET', `automation-rules/${encodeURIComponent(ruleId)}`) : null]), x = a.body?.helpers.find((y) => y.id === h.id), bad = [a, mine, place].find((y) => y && (!y.ok || !y.body))
    if (bad) return bad.error || NOT_TAKEN
    if (!x) return 'It is not there any more'
    const at = place?.body && options.data ? whereOf(place.body.rule, options.data) : null
    return [
      ...(x.step !== h.step ? [{ label: name, was: WORD[h.step], now: WORD[x.step] }] : []), ...(order !== null && x.order !== h.order ? [{ label: 'Its place in the order', was: String(h.order), now: String(x.order) }] : []),
      ...(at && was && options.data && !sameWhere(at, was) ? [{ label: 'Where it may act', was: whereSaid(was, options.data), now: whereSaid(at, options.data) }] : []),
      ...limits.flatMap((l) => { const n = mine?.body?.limits.find((y) => y.key === l.key), w = LIMIT[l.key]!; return n && n.value !== l.value ? [{ label: w.name, was: saidLimit(l.value, l.unit, w.none), now: saidLimit(n.value, n.unit, w.none) }] : [] }),
    ]
  }

  // ── the tabs ──
  const seg = <SegmentedControl size="sm" ariaLabel={`Step of ${name}`} value={step} disabled={!!held} onChange={(v) => setStep(v as AdsRoomStep)} options={ADS_ROOM_STEPS.map((s) => ({ value: s, label: WORD[s], ...(mayPick(h, s) || s === h.step ? {} : { disabled: true, title: shut?.why }) }))} />
  const what = (
    <div className="ads-cr-two">
      <div className="ads-cr-box">
        <section><h4>How far it may go</h4>
          {h.switchedAt === 'fixed' ? <p className="ads-check"><LockKeyhole size={14} aria-hidden /><span><b>Always on.</b> It protects you, so nobody can switch it off.</span></p>
            : !can ? <p className="say"><b>{WORD[step]}.</b> It is switched on its own page.{h.href && <> <AdsLink className="ads-link" href={h.href}>Go there</AdsLink></>}</p>
              : <><span className="ads-cr-seg">{held ? <Tooltip label={held} portal><span tabIndex={0}>{seg}</span></Tooltip> : seg}</span><p className="say">{SAYS[step]}{step === 'AUTO' && h.perDay != null ? `, at most ${plural(h.perDay, 'change')} a day` : ''}.</p>{shut && <p className="ads-check"><LockKeyhole size={14} aria-hidden /><span>{shut.why}</span></p>}{h.closed?.why === 'no_words' && <span><Button size="sm" asChild><AdsLink href="/marketing/ads/rules-automation/negative-targeting?protected=1">Protect my words</AdsLink></Button></span>}</>}</section>
        {o?.proof && h.closed?.why !== 'person_decides' && h.closed?.why !== 'no_words' && h.closed?.why !== 'said' && !(step === 'AUTO' && h.step === 'AUTO') && <section><h4>{h.ready ? 'Ready for Auto' : 'Auto opens when all three are true'}</h4>
          <div className="ads-cr-gate"><Test v={o.proof.days} max={o.proof.daysNeeded} w="days old" /><Test v={o.proof.checks} max={o.proof.checksNeeded} w="looks" /><Test v={o.proof.finds} max={o.proof.findsNeeded} w={o.proof.finds === 1 || o.proof.findsNeeded === 1 ? 'find' : 'finds'} /></div>
          {o.proof.other.length > 0 && <p className="ads-check warn"><TriangleAlert size={14} aria-hidden /><span>Also missing: {o.proof.other.map((x) => plainWords(x)).join(', ')}.</span></p>}
          {h.ready ? step !== 'AUTO' && <span><Button size="sm" heldReason={held} onClick={() => setStep('AUTO')}><Zap size={13} aria-hidden /> Put it on Auto</Button></span> : <p className="say ads-muted">Days on Watch count too. After that you decide: nothing goes to Auto by itself.</p>}</section>}
        {rule && <section><h4>Who wins</h4><div className="ads-cr-order"><PercentStepper size="sm" min={1} max={999} disabled={!!held} value={order ?? h.order ?? 100} onChange={setOrder} aria-label="Its place in the order" /><span>When two rules want the same thing, the lower number goes first. 100 is normal.</span></div></section>}
      </div>
      <div className="ads-cr-box">
        <section><h4>Where it may act</h4>
          {whereHere ? stored.error || options.error ? <NotRead what="Where it may act" onRetry={() => { void stored.again(); void options.again() }}>{stored.error ?? options.error}</NotRead> : !options.data || !was ? <Skeleton height={120} />
            : <><WhereBoxes draft={where ?? was} picked={picked} options={options.data} held={held} onDraft={setWhere} />
              {h.trouble === 'product_gone' && <p className="ads-check warn"><TriangleAlert size={14} aria-hidden /><span>{TROUBLE.product_gone.says}</span></p>}
              {whereOpen(where ?? was) ? <p className="ads-sub">Choose one, and you see how many campaigns it reaches.</p> : cover!.hit === 0 ? <p className="ads-check bad"><TriangleAlert size={14} aria-hidden /><span><b>0 of {cover!.of} campaigns.</b> These choices have no campaign in common, so it can do nothing.</span></p> : <p className="ads-check ok"><CheckCircle2 size={14} aria-hidden /><span>It reaches <b>{cover!.hit} of {cover!.of}</b> campaigns.{(where ?? was).prod !== 'all' ? ' A product only picks the campaigns: inside them it may change every keyword.' : ''}</span></p>}</>
            : <><p className="say">{h.reach || under.bad ? `${under.words}.` : h.channel === 'ebay' ? `${h.market ? marketName(h.market) : 'All markets'}, eBay.` : h.job === 'guards' ? 'The whole account.' : 'Every campaign that Nexus may change.'}</p>{h.href && h.switchedAt !== 'fixed' && <span><Button size="sm" asChild><AdsLink href={h.href}>{h.kind === 'rule' ? 'Change it on its page' : 'Open its page'}</AdsLink></Button></span>}</>}</section>
        <section><h4>When</h4><KeyValue columns={2} phoneColumns={2} labelCase="sentence" items={[{ label: 'It looks', value: o ? cap(plainWords(o.every ?? '') || 'Not known') : '…' }, { label: 'Last look', value: h.lastAt ? whenCap(h.lastAt) : 'Never' }, { label: 'Next look', value: !o ? '…' : h.step === 'OFF' ? 'It is off' : o.nextAt ? whenCap(o.nextAt) : 'At its next turn' }, { label: '7 days', value: h.week === null ? 'Not known' : h.week ? plural(h.week, 'change') : h.step === 'OFF' ? 'Off' : 'No change', ...(h.waits ? { hint: `${h.waits} wait for you` } : {}) }]} /></section>
      </div>
    </div>
  )
  const runs = !o?.runs ? <Nothing title="Nothing is known about its looks" text="It keeps no list of its own." /> : !o.runs.count && !o.runs.list.length ? <Nothing title="It never looked" text={h.step === 'OFF' ? 'It is off, so that is right.' : 'It is on, and it has not looked once.'} /> : <>
    <p className="ads-sub"><b>Last {o.runs.days} days:</b> {plural(o.runs.count, 'look')} · {o.runs.failed ? `${o.runs.failed} failed` : 'none failed'}{h.key ? ` · ${o.runs.byHand ? `${o.runs.byHand} by hand` : 'none by hand'}` : ''}</p>
    <Table narrow label="Last looks" density="roomy" stackOnPhone columns={['When', 'Result', 'Took', 'What it said']} widths={['20%', '18%', '10%', '52%']} align={[undefined, undefined, 'right', 'left']} rows={o.runs.list.map((r) => ({ id: r.id, cells: [<span key="w">{whenCap(r.at)}{r.byHand && <span className="ads-muted"> · by hand</span>}</span>, <Tag key="t" tone={RESULT[r.result].tone}>{RESULT[r.result].word}</Tag>, took(r.tookMs), <span className="ads-wraps" key="s">{r.said ? told(r.said) : ''}</span>] }))} />
    {o.runs.count > o.runs.list.length && <p className="ads-sub">These are the newest {o.runs.list.length}.</p>}</>
  const all = <Button size="sm" asChild><AdsLink href={`/marketing/ads/changelog?${log.query}`}>All in the change log</AdsLink></Button>
  const didTab = !log.exact ? <Nothing title={h.week ? `${plural(h.week, 'change')} in 7 days` : h.week === 0 ? 'It changed nothing in 7 days' : 'Not known'} text={h.channel === 'ebay' ? 'The list of eBay does not say which of its rules made a change. You see the changes of all of them there.' : 'The Brain writes its changes together. You see all of them there.'}>{all}</Nothing>
    : did.error ? <NotRead what="What it changed" onRetry={() => void did.again()}>{did.error}</NotRead> : !did.data ? <div role="status" aria-label="Reading"><Skeleton height={120} /></div> : did.data.items.length ? <>
      <Table narrow label="What it changed" density="roomy" stackOnPhone columns={['When', 'What', 'Change', 'Why', 'At the shop']} widths={['15%', '29%', '19%', '23%', '14%']} rows={did.data.items.map((c) => ({ id: c.id, cells: [whenCap(c.at), <span className="ads-two-line ads-wraps" key="w"><b>{titleOf(c)}</b><em>{underOf(c)}</em></span>, changeWords(c), <span className="ads-wraps" key="y">{whyOf(c)}</span>, <Tag key="s" tone={WENT[c.went].tone}>{WENT[c.went].word}</Tag>] }))} />
      <div className="ads-row"><span className="ads-sub ads-grow">{did.data.items.length} of {did.data.total}. Open one in the change log to take it back.</span>{all}</div></>
      : <Nothing title="It changed nothing in 7 days" text={h.step === 'WATCH' ? 'It only watches.' : h.step === 'OFF' ? 'It is off.' : h.waits ? 'What it wants waits for your yes.' : 'It looked, and found nothing to change.'} />
  const limitsTab = (
    <div className="ads-cr-two">
      <div className="ads-cr-box"><section><h4>Its own limits</h4>{!o ? <Skeleton height={90} /> : o.limits.length ? <div>{o.limits.map((l) => { const w = LIMIT[l.key] ?? { name: l.key, none: 'Not known' }, bad = l.key in typed && limitTyped(typed[l.key]!, l.unit) === undefined, hidden = l.unit === 'money' && !seesMoney
        return <Line key={l.key} title={w.name} sub={hidden ? NEEDS_MONEY : bad ? <span className="ads-cr-bad">A number, please</span> : l.edit ? 'Empty: no limit' : undefined}>{hidden ? '–' : l.edit && w.field && !held ? <span className="ads-cr-num"><Input size="sm" inputMode="decimal" value={typed[l.key] ?? typedOf(l.value, l.unit)} placeholder="No limit" aria-label={w.name} aria-invalid={bad || undefined} leadingIcon={l.unit === 'money' ? <span aria-hidden>€</span> : undefined} onChange={(e) => setTyped((t) => ({ ...t, [l.key]: e.target.value }))} /></span> : saidLimit(l.value, l.unit, w.none)}</Line> })}</div>
        : <p className="say">Its limits are set for all of Nexus. You see them in “Limits of the account”.</p>}{h.channel === 'ebay' && h.href && <span><Button size="sm" asChild><AdsLink href={h.href}>Change them on its page</AdsLink></Button></span>}</section></div>
      <div className="ads-cr-box">
        <section><h4>It never goes further than</h4><div><Line title="The switch on top" sub={dial ? `${SHOP[h.channel]}: ${dial.stopped ? 'stopped' : WORD[dial.step]}` : 'Not read'} /><Line title="The limits of each campaign" sub="Lowest and highest bid, locked parts" /><Line title="The limits of the account" sub="How much may change and cost in one hour" /></div><span><Button size="sm" asChild><AdsLink href={`${LIMITS}&view=brakes`}>Limits of the account</AdsLink></Button></span></section>
        <section><h4>When you stop everything</h4><p className="say">{h.switchedAt === 'fixed' ? 'It goes on: it only looks, and it protects you.' : h.key === 'budget-enforce' || h.key === 'rank-defend' ? 'It raises nothing. Bids may still go down, and they come back after Start.' : 'It changes nothing until you press Start.'}</p></section>
        {(o?.job || o?.server || (o?.next.length ?? 0) > 0) && <section><Disclosure summary="For a technician"><KeyValue columns={1} labelCase="sentence" dense items={[...(o?.job ? [{ label: 'Job', value: o.job }] : []), ...(o?.server ? [{ label: 'Set for all of Nexus', value: o.server }] : []), ...(o?.next ?? []).map((x, i) => ({ label: i ? 'What would start it' : 'It works on', value: x }))]} /></Disclosure></section>}
      </div>
    </div>
  )
  const says = o?.says ? plainWords(o.says) || o.says : h.key ? ENGINE[h.key]?.says ?? 'Part of Nexus' : h.channel === 'ebay' ? 'A rule of eBay' : undefined
  const startHeld = heldRun ?? (h.step === 'OFF' ? 'It is off. Put it on another step first' : h.channel === 'ebay' ? null : !o?.run ? 'It cannot be started by hand' : o.run.held ? told(o.run.held) : null), shelfHeld = held ?? archiveHeld(h)
  return (
    <BoxesOf boxes={boxes}>
      <DetailModal open onClose={onClose} title={<Wraps>{name}</Wraps>} subtitle={says && <Wraps>{says}</Wraps>} nav={nav} activeTab={tab} onTabChange={(t) => onTab(t as HelperTab)}
        meta={<><Tag tone={now.step === 'AUTO' ? 'positive' : now.step === 'OFF' ? 'neutral' : 'info'}>{WORD[now.step]}</Tag><Tag>{h.channel === 'ebay' ? 'Rule of eBay' : h.kind === 'rule' ? 'Rule' : h.kind === 'brain' ? 'Brain' : 'Helper of Nexus'}</Tag><Tag>{h.market ? marketName(h.market) : 'All markets'}</Tag>{h.reach && <Tag>{h.reach.n} of {h.reach.of} campaigns</Tag>}</>}
        actions={h.kind === 'rule' ? <>{h.channel === 'ebay' ? <Button size="sm" heldReason={startHeld} onClick={() => setRun(true)}><Play size={13} aria-hidden /> Look now…</Button> : h.href && <Button size="sm" asChild><AdsLink href={`${h.href}&tab=try`}>Try it</AdsLink></Button>}{h.href && <Button size="sm" asChild><AdsLink href={h.href}><Pencil size={13} aria-hidden /> Change the rule</AdsLink></Button>}</>
          : h.switchedAt === 'fixed' && !o?.run ? undefined : <Button size="sm" heldReason={startHeld} onClick={() => setRun(true)}><Play size={13} aria-hidden /> Run now…</Button>}
        tabs={[{ id: 'what', label: 'What it does' }, { id: 'runs', label: 'Last looks' }, { id: 'did', label: 'What it changed', ...(h.week ? { count: h.week } : {}) }, { id: 'limits', label: 'Limits' }]}
        loading={!o && one.loading && tab !== 'what'} error={one.error && !o ? one.error : undefined} onRetry={() => void one.again()}
        footer={<>{h.waits > 0 && <Button asChild><AdsLink href={asksHref(h, h.job)}>Look at {h.waits === 1 ? 'the question' : `the ${h.waits} questions`}</AdsLink></Button>}{h.kind === 'rule' && h.channel === 'amazon' && <Button variant="danger-outline" heldReason={shelfHeld} onClick={onArchive}><Archive size={13} aria-hidden /> Archive…</Button>}{h.href && h.kind !== 'rule' && <Button variant="link" asChild><AdsLink href={h.href}>Open its page</AdsLink></Button>}<span className="ads-grow" />{n > 0 && <span className="ads-sub">Not saved</span>}<Button onClick={onClose}>Close</Button>{(can || rule) && <Button variant="primary" heldReason={why} onClick={() => setLook(true)}>Look and save…</Button>}</>}>
        <div className="ads-col ads-gap">
          {ran && <Banner tone="success" title="Started" onDismiss={() => setRan(false)}>It stands in “Last looks” in a moment.</Banner>}
          {holds && <Banner tone="warning" icon={<ShieldAlert size={16} aria-hidden />} title={`It is set to ${WORD[step]}. ${holds}`} action={now.held === 'month_limit' ? <Button size="sm" asChild><AdsLink href={raiseHref(h.market)}>Raise the limit…</AdsLink></Button> : now.held !== 'server' ? <Button size="sm" onClick={onClose}>To the switches</Button> : undefined}>{roomRank(now.step) < roomRank(step) ? 'Your step stays. It works again as soon as nothing holds it.' : null}</Banner>}
          {h.holds && <Banner tone="warning" title={limitHeldWords(h.holds, !!dial?.stopped)} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/budget-manager?win=paused">See them, or bring them back…</AdsLink></Button>}>Very low bids do not stop Sponsored Brands, and Display that pays for views. “Pause Brands at the limit” is a switch of each market in the Budget Manager.</Banner>}
          {h.trouble && <Banner tone="danger" title={TROUBLE[h.trouble].word} action={h.trouble === 'failed' || h.trouble === 'late' ? <Button size="sm" onClick={() => onTab('runs')}>See its last looks</Button> : undefined}>{TROUBLE[h.trouble].says}</Banner>}
          {tab === 'what' ? what : tab === 'runs' ? runs : tab === 'did' ? didTab : limitsTab}
        </div>
      </DetailModal>
      {look && <LookAndSave lines={lines()} title={`Look and save ${plural(n, 'change')}`} saveLabel={`Save ${n}`} summary={`“${name}”. It counts from its next look. You can put it back at any time.`} ack={step === 'AUTO' && h.step !== 'AUTO' ? 'I understand: it changes my ads by itself from its next look.' : 'I understand: it may do more than now.'} check={check} onClose={() => setLook(false)}
        onChanged={(saved) => { onSaved(saved.includes('step') ? [h.id] : []); if (saved.includes('order')) setOrder(null); if (saved.includes('where')) setWhere(null); setTyped((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !saved.includes(k)))); void one.again(); void stored.again() }} />}
      {run && <RunWindow name={name} what={runSays(h, h.step, nowOf(h, h.step, dial))} onClose={() => setRun(false)} go={() => (h.channel === 'ebay' ? lookNowEbay(ruleId) : runNow(o!.run!.job))} onDone={() => { setRun(false); setRan(true); onTab('runs'); window.setTimeout(() => void one.again(), 2500) }} />}
    </BoxesOf>
  )
}
function Test({ v, max, w }: { v: number; max: number; w: string }) { const ok = v >= max, I = ok ? CheckCircle2 : Circle; return <span data-ok={ok}><I size={14} aria-label={ok ? 'done' : 'not yet'} /><b>{ok && v > max ? v.toLocaleString('en-GB') : `${v} of ${max}`}</b> {w}<i aria-hidden><u style={{ width: `${Math.min(100, (v / max) * 100)}%` }} /></i></span> }
const Nothing = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => <div className="ads-cr-nothing"><CircleSlash2 size={20} aria-hidden /><b>{title}</b><span>{text}</span>{children}</div>
/** One line of a window: what, one line that says it, the value at the right. */
export const Line = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => <div className="ads-cr-line"><span className="w"><b>{title}</b>{sub && <em>{sub}</em>}</span>{children !== undefined && <span className="c">{children}</span>}</div>

function RunWindow({ name, what, go, onClose, onDone }: { name: string; what: { says: string; ask: boolean }; go: () => Promise<string | null>; onClose: () => void; onDone: () => void }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  return <Modal open sheet onClose={() => { if (!busy) onClose() }} size="sm" title={<Wraps>{`Run “${name}” now?`}</Wraps>} footer={<><span className="grow" /><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={what.ask && !sure ? 'Tick the box first' : null} onClick={() => { setBusy(true); setBad(null); void go().then((why) => { setBusy(false); if (why) setBad(why); else onDone() }) }}><Swap icon={<Play size={13} aria-hidden />} now={busy ? 'Starting…' : 'Run now'} all={['Starting…', 'Run now']} /></Button></>}>
    <div className="ads-col ads-gap">{bad && <Banner tone="danger" title="Not started">{bad}</Banner>}<p>It does the same work as at its next look, once, now. {what.says}</p>{what.ask && <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label="I understand: it may change my ads now." />}</div></Modal>
}
