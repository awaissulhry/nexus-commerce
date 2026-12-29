'use client'

/**
 * One maker for every kind of rule, new or changed: name and places → the rule → limits → how it runs. The right column
 * says the rule in plain words and what it would do today.
 *
 * The page holds a draft (draft.ts); a save sends `bodyOf(draft)` and then the mode (save.ts). Nothing here changes a bid,
 * a budget or a campaign, and a test writes nothing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Copy, ExternalLink, Lock, Plus, Sparkles } from 'lucide-react'
import type { RuleMakerPlaces } from '@nexus/shared/ads-rule-maker'
import { Banner, Field, Listbox } from '@/design-system/components'
import { SelectableCard } from '@/design-system/components/SelectableCard'
import { useCardList } from '@/design-system/grid/card-list'
import { Button, Input, SegmentedControl, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, useWhere } from '../../_frame'
import { CampaignPicker, type PickCampaign, type PickGroup } from '../../_parts/CampaignPicker'
import { Card } from '../../_parts/Card'
import { MakerPage } from '../../_parts/MakerPage'
import { ALL_MARKETS, MARKET_NAME } from '../../_shell/adsMarkets'
import { useAdsMarketplaceOptional } from '../../_shell/MarketplaceContext'
import { blockedRankConditions, unmeasuredRankMetrics, type KeywordFeedMeasured } from '../_shared/PerformanceCriteria'
import { emitAdsChange } from '../_shared/adsBus'
import { ruleMarketOptions } from '../_shared/campaignPicks'
import { defaultBidCeiling } from '../_shared/ruleBuilderValues'
import { windowOptions } from '../_shared/ruleBuilderWindow'
import { autoHeldBy, type Starter as WasteStarter, type StopWasteForm } from '../_shared/builder/stopWasteSectionModel'
import { send, useRead } from './api'
import { Fixed, Line, focusSoon } from './bits'
import { Checks } from './Checks'
import { actionsOf, allGroups, conditionsOf, draftOf, newDraft, newKey, partsOf, bodyOf, sameDraft, templateOf, windowDays, withTemplate, WASTE_FALLBACK, type DraftCampaign, type DraftPath, type Part, type RuleDraft, type StoredAnswer } from './draft'
import { exactHeld, known, toExactOnly, withWaste, type TicksBefore } from './groups'
import { KINDS, inSign, listHref, makerHref, plural, signOf, type RuleKind } from './kinds'
import { Limits, When } from './Limits'
import { RuleLive, daysRead } from './Live'
import { ModeCards } from './ModeCards'
import { MODE_SAYS, autoState, type Gate } from './mode'
import { whyOf, type Why } from './outcome'
import { Places, type Held } from './Places'
import { holdOf, missing, numberProblems, wasteProblems, wrongCount } from './problems'
import { outside, outsideSaid } from './reach'
import { saveRule, sendMode, type SaveNotice } from './save'
import { TermFilters, Then } from './Then'
import { useTry } from './tryRun'
import { Waste, wasteStart } from './Waste'
import { SaveTemplate, TemplatesWindow, saveTemplate, type Template } from './Windows'
import './maker.css'

export interface RuleMakerProps {
  kind: RuleKind
  /** The rule to change, as it was read. */
  stored?: StoredAnswer
  /** A stored rule to start a new one from. */
  copy?: StoredAnswer
  /** The market a new rule starts with. */
  market?: string
  /** The campaigns a new rule starts with. */
  pick?: readonly string[]
}

/** A new rule from a stored one: everything of it, but never its id, its mode or the mark that lets it run alone. */
function copyOf(kind: RuleKind, from: StoredAnswer): RuleDraft {
  const d = draftOf(kind, from)
  return { ...d, was: null, closed: null, mode: 'ASK', name: `${d.name}, copy`, openedOnTick: d.openedOnTick }
}
const picksOf = (p: RuleMakerPlaces | null): { pool: PickCampaign[]; products: PickGroup[] } => ({
  pool: (p?.campaigns ?? []).map((c) => {
    const s = c.status.toLowerCase(), sign = signOf(c.market)
    const acos = c.spendCents != null && c.salesCents ? Math.round((c.spendCents / c.salesCents) * 100) : null
    return {
      id: c.id, name: c.name, market: c.market, program: c.program.toLowerCase() as PickCampaign['program'], status: s === 'enabled' || s === 'paused' || s === 'archived' ? s : 'other',
      targeting: c.targeting === 'AUTO' ? 'Auto' : 'Manual', portfolioId: c.portfolioId, numbers: c.spendCents == null ? '' : `${sign}${Math.round(c.spendCents / 100).toLocaleString('en-GB')} · ACoS ${acos == null ? '–' : `${acos}%`}`,
    }
  }),
  products: (p?.products ?? []).map((x) => ({ id: x.id, name: x.name, sub: `${x.sku}${x.variations ? ` · ${plural(x.variations, 'variation')}` : ''}`, campaignIds: x.campaignIds })),
})

export function RuleMaker({ kind, stored, copy, market = '', pick }: RuleMakerProps) {
  const k = KINDS[kind], router = useRouter(), where = useWhere(), markets = useAdsMarketplaceOptional()
  // The rights of the three routes a save uses: the rule, its mode, a template.
  const phone = useCardList(), mayRule = usePermission('ads.automation.manage'), mayCampaigns = usePermission('ads.campaigns.manage'), readOnly = !mayRule, mayMode = mayRule && (kind === 'keyword-harvesting' || mayCampaigns)
  const [raw, setD] = useState<RuleDraft>(() => (stored ? draftOf(kind, stored) : copy ? copyOf(kind, copy) : newDraft(kind, market)))
  const [base, setBase] = useState<RuleDraft>(raw)
  // Who may make a rule but not set a mode makes it off, and sees that before.
  const d = useMemo(() => (mayMode || raw.was ? raw : { ...raw, mode: 'OFF' as const }), [raw, mayMode])
  const set = useCallback((patch: Partial<RuleDraft>) => setD((x) => ({ ...x, ...patch })), [])
  const num = useCallback((key: keyof RuleDraft['numbers'], v: string) => setD((x) => ({ ...x, numbers: { ...x.numbers, [key]: v } })), [])
  const neg = kind === 'negative-targeting', closed = d.closed, was = d.was
  /** The name was typed (or came with the rule): a ready rule no longer names it. */
  const named = useRef(!!d.name), [highTyped, setHighTyped] = useState(!!stored || !!copy)

  // ── what the page reads ──
  const placesRead = useRead<RuleMakerPlaces>(`rule-maker/places${k.groups ? '?groups=1' : ''}`), places = placesRead.data
  const templates = useRead<{ items: Template[] }>(closed ? null : `rule-templates?type=${kind}`), [mine, setMine] = useState<Template[] | null>(null), list = mine ?? templates.data?.items ?? []
  const starters = useRead<{ starters: WasteStarter[] }>(neg ? 'waste/rules/starters' : null), wasteStarts = starters.data?.starters?.length ? starters.data.starters : WASTE_FALLBACK
  const feed = useRead<{ rows: number; measured?: KeywordFeedMeasured }>(kind === 'keyword-tracker' ? 'keyword-tracker/feed-health' : null)
  const gate = useRead<Gate>(was && was.mode !== 'AUTO' ? `automation-rules/${encodeURIComponent(was.id)}/gate-status` : null)
  // The start numbers of "Stop waste alone" are the server's: they are filled in before the part is opened, and are no change of the person.
  useEffect(() => {
    const first = starters.data?.starters?.find((s) => s.kind === 'NEGATE_TERM')
    if (!first) return
    const fill = (x: RuleDraft) => (x.waste.on || x.closed ? x : { ...x, waste: wasteStart(first) })
    setD(fill); setBase(fill)
  }, [starters.data])

  // ── the highest bid a new rule starts with: 1.5 times the highest bid of its campaigns ──
  const picked = useMemo(() => new Set(d.campaigns.map((c) => c.id)), [d.campaigns])
  const topBidCents = useMemo(() => {
    if (k.moves !== 'bid' || highTyped || !places) return null
    const top = (cs: RuleMakerPlaces['campaigns']) => cs.reduce((m, c) => Math.max(m, c.topBidCents ?? 0), 0)
    return top(places.campaigns.filter((c) => picked.has(c.id))) || top(places.campaigns.filter((c) => !d.market || c.market === d.market)) || null
  }, [k.moves, highTyped, places, picked, d.market])
  const live = useMemo(() => (topBidCents == null ? d : { ...d, numbers: { ...d.numbers, high: defaultBidCeiling([topBidCents]) } }), [d, topBidCents])

  // ── places the rule can never change ──
  const index = useMemo(() => known(places), [places])
  const out = useMemo(() => (closed ? [] : outside(d, index)), [d, index, closed])
  const takeOut = () => { const gone = new Set(out.map((o) => o.id)); set(k.groups ? { paths: d.paths.map((p) => ({ ...p, groups: p.groups.filter((g) => !gone.has(g.id)) })) } : { campaigns: d.campaigns.filter((c) => !gone.has(c.id)) }) }
  const { pool, products } = useMemo(() => picksOf(places), [places])
  const offered = useMemo(() => pool.filter((c) => picked.has(c.id) || ((!d.market || c.market === d.market) && (kind !== 'placement' || c.program === 'sp'))), [pool, picked, d.market, kind])
  const onPicked = (ids: string[]) => {
    const had = new Map(d.campaigns.map((c) => [c.id, c]))
    set({ campaigns: ids.flatMap((id): DraftCampaign[] => { const c = index.campaigns.get(id); return had.has(id) ? [had.get(id)!] : c ? [{ id, name: c.name, marketplace: c.market, adProduct: c.program, targetingType: c.targeting, dailyBudget: c.dailyBudget ?? null }] : [] }) })
  }
  // Campaigns a list sent here ("Make a rule for them"): in the new rule as soon as their names are read.
  const sent = useRef(pick)
  useEffect(() => { const ids = sent.current; if (!ids?.length || !places) return; sent.current = undefined; onPicked([...ids]) }, [places]) // eslint-disable-line react-hooks/exhaustive-deps
  const [picking, setPicking] = useState(!stored && !d.campaigns.length), [groupsOpen, setGroupsOpen] = useState<number | null>(null)

  // ── "Stop waste alone" ──
  const before = useRef<TicksBefore>(new Map())
  const onWaste = (next: StopWasteForm) => { const x = withWaste(d, next, before.current); before.current = x.before; setD(x.d) }
  const pause = neg && d.waste.on && d.waste.kind === 'PAUSE_KEYWORD'
  const heldKinds: Held | null = pause ? { kinds: ['E', 'P', 'product'], why: '“Pause the keyword” is on in step 4. It only looks here. How to block is not used.' }
    : exactHeld(d) ? { kinds: ['P', 'product'], why: '“Stop waste alone” is on in step 4. It blocks exact words only, so phrase and product are closed.' } : null
  const wasteHeld = !neg || closed || !d.waste.on || !autoHeldBy(d.waste, { negationLevel: d.negationLevel, groups: allGroups(d) }) ? null
    : d.negationLevel !== 'adgroup' ? { why: 'You block in the campaign too. A block for a whole campaign always asks you.', fix: 'Block only in the ad group', onFix: () => set({ negationLevel: 'adgroup' }) }
    : !allGroups(d).some((g) => g.look) ? { why: 'Nexus has no ad group to look in.', fix: 'Add ad groups', onFix: () => setGroupsOpen(d.paths[0].key) }
    : { why: 'Only exact blocks may run alone: “Exact” in every ad group where Nexus looks, and no phrase or product.', fix: 'Block exact words only', onFix: () => { const x = toExactOnly(d.paths, before.current); before.current = x.before; set({ paths: x.paths }) } }

  // ── the mode, and how far the rule is on its way to Auto ──
  const auto = autoState({ was: was?.mode ?? null, gate: gate.state === 'notRead' ? 'notRead' : gate.data, held: !neg || closed ? null : !d.waste.on ? 'Closed. A block always asks you. Only “Stop waste alone” in step 4 can open it.' : wasteHeld ? 'Closed for now. Step 4 says why, and has one button to open it.' : null, only: neg && !closed ? 'Only for “Stop waste alone”.' : undefined })
  // A negative rule on Auto whose safe part is switched off here cannot stay on Auto: the page moves it to "Ask me" where the person sees it.
  const fallsBack = neg && !closed && was?.mode === 'AUTO' && (!d.waste.on || !!wasteHeld), wasFallsBack = useRef(fallsBack)
  useEffect(() => { if (fallsBack && !wasFallsBack.current && d.mode === 'AUTO') set({ mode: 'ASK' }); wasFallsBack.current = fallsBack }, [fallsBack, d.mode, set])

  // ── the numbers Nexus has no source for ──
  const heldMetrics = useMemo(() => new Map([...unmeasuredRankMetrics(feed.data?.measured)].map(([m]) => [m, 'Amazon gives no such number. Works only with a file you load'])), [feed.data])
  const noNumbers = feed.data != null && feed.data.rows === 0
  const noSource = blockedRankConditions(d.parts.flatMap((p) => p.checks), feed.data?.measured)

  // ── the test ──
  const looks = k.groups ? allGroups(d).filter((g) => g.look).length : d.campaigns.length, wrong = wrongCount(live)
  const conditions = JSON.stringify(conditionsOf(live)), actions = JSON.stringify(actionsOf(live).map(({ schedule: _when, control: _turn, harvestAuto: _mark, ...a }) => a))
  const input = useMemo(() => (closed || !looks || wrong ? null : { actions: JSON.parse(actions), conditions: JSON.parse(conditions), scopeMarketplace: d.market || null, ruleId: was?.id ?? null }), [closed, looks, wrong, actions, conditions, d.market, was?.id])
  const { run, again } = useTry(input)
  const why: Why | null = noNumbers && looks ? 'numbers' : whyOf(run, { wrong: wrong > 0, picked: looks })
  const setDays = (days: string) => set({ days })
  const onFix = (w: Why) => {
    if (w === 'pick' || w === 'bar') { if (w === 'bar' && run.state === 'ready' && run.answer.total && k.days) { setDays('90'); return } if (k.groups) setGroupsOpen(d.paths[0].key); else { setPicking(true); document.getElementById('rule-places')?.scrollIntoView({ block: 'start' }) } }
    if (w === 'market') set({ market: '' })
    if (w === 'notRead') again()
    if (w === 'source') {
      const none = run.state === 'ready' ? run.answer.noSource : null
      const left = d.parts.map((p) => ({ ...p, checks: p.checks.filter((c) => !heldMetrics.has(c.metric) && c.metric !== none) }))
      set({ parts: left.map((p) => (p.checks.length ? p : { ...p, checks: partsOf(k.starters[0])[0].checks })) })
    }
  }

  // ── ready rules ──
  const same = (a: readonly Part[], b: readonly Part[]) => JSON.stringify(a.map(({ key: _key, ...p }) => p)) === JSON.stringify(b.map(({ key: _key, ...p }) => p))
  const start = closed ? -1 : k.starters.findIndex((s) => same(partsOf(s), d.parts) && (!k.days || String(windowDays(d)) === (s.days ?? k.days)))
  const useStarter = (i: number) => { const s = k.starters[i]; setD((x) => ({ ...x, parts: partsOf(s), ...(k.days ? { days: s.days ?? k.days } : {}), ...(named.current ? {} : { name: i ? s.name : k.name }) })) }
  const [win, setWin] = useState<'templates' | 'save' | null>(null), [savedAs, setSavedAs] = useState('')

  // ── saving ──
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<SaveNotice | null>(null), madeId = useRef<string | null>(null), [offNow, setOffNow] = useState(false), modeNow = useRef(was?.mode ?? null)
  const hold = readOnly ? 'You may look at this rule, not change it. Ask the owner of the business' : holdOf(live, { out: k.groups ? 0 : out.length, noNumbers, noSource })
  const back = listHref(kind), left = useRef(false)
  const leave = (id: string | null, done: 'made' | 'changed') => { left.current = true; router.push(listHref(kind, id ? { rule: id, saved: done } : {})) }
  const save = async () => {
    if (hold || busy) return
    setBusy(true); setNotice(null)
    const id = was?.id ?? madeId.current
    const done = await saveRule(send, { kind, id, body: bodyOf(live), mode: d.mode, was: was ? modeNow.current : offNow ? 'OFF' : null })
    if (done.saved) emitAdsChange('ads.rule.changed')
    if (done.saved && !was) madeId.current = done.id
    if (done.notice) {
      if (done.notice.kind === 'off') setOffNow(true)
      // The mode went down before the rest was refused: the next press sends only the rest.
      if (was && done.mode && !done.saved) { modeNow.current = done.mode; setBase((b) => ({ ...b, mode: done.mode! })) }
      // The rule is written: what is on the page is what is stored, but for the mode. A second press only tries again.
      if (done.saved) setBase({ ...live, mode: modeNow.current ?? 'OFF' })
      if (done.notice.kind === 'mode' && modeNow.current) set({ mode: modeNow.current })
      setNotice(done.notice); setBusy(false)
      return
    }
    leave(done.id, was ? 'changed' : 'made')
  }
  const tryMode = async () => {
    if (!madeId.current) return
    setBusy(true)
    const bad = await sendMode(send, kind, madeId.current, d.mode, null)
    setBusy(false)
    if (bad) setNotice(bad); else { emitAdsChange('ads.rule.changed'); leave(madeId.current, 'made') }
  }
  const dirty = !left.current && !busy && !readOnly && !sameDraft(live, { ...base, ...(mayMode || base.was ? {} : { mode: 'OFF' as const }), numbers: { ...base.numbers, ...(topBidCents == null ? {} : { high: live.numbers.high }) } })

  // ── words ──
  const sign = signOf(d.market), marketSaid = d.market ? MARKET_NAME[d.market] ?? d.market : '', bad = numberProblems(live), gone = missing(d), edit = !!was
  const until = places?.readsUntil ?? null, days = windowDays(d)
  const read30 = until ? `, ${daysRead(30, until.sp)}` : ''
  const daysSay = kind === 'sov' ? <>The share: Amazon’s newest full week. Spend, sales, orders and ACoS: 30 days{read30}.</> : kind === 'keyword-tracker' ? <>Searches: Amazon’s newest week, never older than 14 days. Spend and ACoS: 30 days{read30}.</>
    : neg && d.waste.on ? <>Clicks and spend until 3 days ago, orders until today. Days out of stock are left out.</>
    : <>{until ? `${daysRead(k.days ? days : 30, until.sp)}${k.groups || k.moves === 'place' ? '' : ` (Brands and Display ads: ${daysRead(days, until.other)})`}. ` : ''}The newest days wait, because late sales still come in.</>
  const marketOptions = ruleMarketOptions(d.market || null, markets?.writeMarkets ?? [], markets?.readMarkets ?? []).map((o) => {
    const [name, why] = o.label.split(' — ')
    return { value: o.value === ALL_MARKETS ? '' : o.value, label: name.replace(/ \([A-Z]+\)$/, ''), note: !why || !markets?.ready ? undefined : why === 'reading only' ? 'Nexus only reads here' : 'Not connected' }
  })
  const choices = windowOptions(['7', '14', '30', '60', '90'], String(days)).map((o) => o.value)
  const count = k.groups ? plural(allGroups(d).length, 'ad group') : plural(d.campaigns.length, 'campaign')
  const message = gone.length || hold
    ? <span className="ads-missing ads-r-miss"><AlertTriangle size={15} aria-hidden /> {readOnly ? 'You may look at this rule, not change it' : gone.length ? `Still missing: ${gone.join(' and ')}` : hold}</span>
    : savedAs ? <><Check size={14} aria-hidden className="ads-r-ok" /> Template “{savedAs}” saved</>
    : <span className="ads-said"><b>{d.name.trim()}</b><span><i aria-hidden>·</i>{closed ? (closed.only ? `one ${closed.only}` : marketSaid ? `all of ${marketSaid}` : 'all markets') : count} · {offNow ? 'saved, still off' : MODE_SAYS[d.mode]}</span></span>

  const who = (
    <Card id="rule-places" step={1} done={!gone.length && !out.length} title={k.groups ? 'Name and ad groups' : 'Name and campaigns'} sub={k.groups ? 'Where Nexus looks for searches.' : k.thing === 'campaign' ? 'The rule checks each of these campaigns.' : `The rule checks every ${k.thing} of these campaigns.`}>
      {noNumbers && <Banner tone="warning" title="No search numbers yet, so this rule could do nothing" action={<Button size="sm" asChild><AdsLink href={makerHref('bid', { market: d.market })}>Make a bid rule</AdsLink></Button>}>Nexus reads how many people search a word once a day, from Amazon’s report of the week. The first one is not here yet. A bid rule works today: it uses ACoS, spend and clicks.</Banner>}
      <div className="ads-two">
        <Field label="Rule name"><Input value={d.name} disabled={readOnly} onChange={(e) => { named.current = true; set({ name: e.target.value }) }} placeholder={phone ? `Like “${k.name}”` : `For example: ${k.name}`} /></Field>
        <Field label="Market" hint={d.market ? `You see only the ${k.groups ? 'ad groups' : 'campaigns'} of this market` : 'The rule works in every market'}><Listbox width="100%" ariaLabel="Market" disabled={readOnly} value={d.market} onChange={(m) => set({ market: m })} options={marketOptions} /></Field>
      </div>
      {out.length > 0 && <Banner tone="warning" title={`This rule can never change ${out.length} of its ${k.groups ? plural(allGroups(d).length, 'ad group') : plural(d.campaigns.length, 'campaign')}`} action={readOnly ? undefined : <Button size="sm" onClick={takeOut}>Take out {out.length}</Button>}>{outsideSaid(out)}.{k.groups ? '' : ` Nexus does not save the rule with ${out.length === 1 ? 'it' : 'them'}.`}</Banner>}
      {closed ? <div className="ads-row tight"><Fixed>{closed.only ? <span>Only <b>one {closed.only}</b>. It was picked when the rule was made</span> : <span><b>All campaigns in {marketSaid || 'all markets'}</b>, also new ones</span>}</Fixed></div>
        : d.onlyCampaignIds.length > 0 ? <Banner tone="info" title={`This rule holds a list of ${plural(d.onlyCampaignIds.length, 'campaign')}`}>Nexus made it so. This page works with ad groups, so it cannot save this rule without losing that list. Its mode can be changed in your list of rules.</Banner>
        : k.groups ? <Places d={d} places={places} read={placesRead.state} onRetry={placesRead.again} onPaths={(paths: DraftPath[]) => set({ paths })} held={heldKinds} picking={groupsOpen} onPicking={setGroupsOpen} readOnly={readOnly} />
        : picking && !readOnly ? <>
          <CampaignPicker pool={offered} portfolios={places?.portfolios ?? []} products={products} picked={d.campaigns.map((c) => c.id)} onPicked={onPicked} read={placesRead.state === 'reading' ? 'loading' : placesRead.state === 'notRead' ? 'error' : undefined} onRetry={placesRead.again} out={out} outSaid height={260}
            note={[marketSaid && `${marketSaid} only`, kind === 'placement' && 'Sponsored Products only'].filter(Boolean).join(' · ') || 'All markets, all kinds of ads'} />
          {d.campaigns.length > 0 && <div className="ads-row"><span className="ads-grow" /><Button size="sm" onClick={() => { setPicking(false); focusSoon('change-campaigns') }}><Check size={13} aria-hidden /> Done, {plural(d.campaigns.length, 'campaign')}</Button></div>}
        </>
        : <div className="ads-picked-line"><Check size={15} aria-hidden /><b>{plural(d.campaigns.length, 'campaign')} added</b>{d.campaigns.slice(0, 2).map((c) => <Tag key={c.id} truncate title={c.name}>{c.name}</Tag>)}{d.campaigns.length > 2 && <Tag>+{d.campaigns.length - 2} more</Tag>}<span className="ads-grow" />{!readOnly && <Button size="sm" id="change-campaigns" onClick={() => { setPicking(true); focusSoon('rule-places', 'input[type="search"]') }}>Change campaigns</Button>}</div>}
    </Card>
  )
  const theRule = (
    <Card step={2} done={!wrong && !noSource.length} title="The rule" sub={closed ? 'Nexus made this rule for you.' : 'Start from a ready rule and change the numbers, or build your own.'}>
      {closed && <ClosedNote d={d} />}
      {!closed && !readOnly && (
        <div className="ads-starters" role="group" aria-label="Ready rules">
          {k.starters.map((s, i) => <SelectableCard key={s.name} title={s.name} selected={start === i} onSelect={() => useStarter(i)} aside={start === i ? undefined : <Sparkles size={14} aria-hidden />}>{inSign(s.says, sign)}</SelectableCard>)}
          <SelectableCard className="mine" title="My templates" selected={false} onSelect={() => setWin('templates')}>{templates.state === 'notRead' && !mine ? 'Not read' : list.length ? `${list.length} saved` : templates.state === 'reading' ? 'Reading' : 'None yet'}</SelectableCard>
        </div>
      )}
      <Checks d={d} sign={sign} onParts={(parts) => set({ parts })} onDays={setDays} held={heldMetrics} readOnly={readOnly} then={k.groups ? <Then d={d} set={set} readOnly={readOnly} /> : undefined} />
      {closed ? <div className="ads-row tight"><Fixed><span>Its days belong to what it does</span></Fixed></div> : <>
        <div className="ads-row">
          {!readOnly && <Button size="sm" onClick={() => { const more = partsOf(k.starters[1] ?? k.starters[0]); set({ parts: [...d.parts, ...more.map((p) => ({ ...p, key: newKey() }))] }) }}><Plus size={13} aria-hidden /> {k.groups ? 'Add “or”' : 'Add “else”'}</Button>}
          <span className="ads-grow" /><span className="ads-sub">It looks at</span>
          {neg && d.waste.on ? <Tag>{d.waste.windowDays || '…'} days, from step 4</Tag>
            : k.days ? <SegmentedControl size="sm" overflow="scroll" ariaLabel="Days it looks at" value={String(days)} onChange={setDays} options={choices.map((x) => ({ value: x, label: `${x} days`, disabled: readOnly }))} />
            : <Tag>{kind === 'sov' ? 'the newest full week' : kind === 'keyword-tracker' ? 'the newest week' : 'the last 30 days'}</Tag>}
        </div>
        <div className="ads-r-days"><Line>{daysSay}</Line></div>
        {k.groups && <TermFilters d={d} set={set} protectedWords={places?.protectedWords ?? null} readOnly={readOnly} />}
      </>}
    </Card>
  )
  const limits = (
    <Card step={3} title="Limits" sub={closed ? 'You can change the three daily limits. Nexus never goes past them.' : edit ? 'Nexus never goes past them.' : 'Filled in for you. Nexus never goes past them.'}>
      <Limits d={live} sign={sign} bad={bad} onNumber={(key, v) => { if (key === 'high') setHighTyped(true); num(key, v) }} onBidMode={(bidMode) => set({ bidMode })} topBidCents={topBidCents} pauses={pause} readOnly={readOnly} />
      <When d={d} bad={bad.every} onRhythm={(r) => set({ rhythm: { ...d.rhythm, ...r } })} onEvery={(v) => num('every', v)} readOnly={readOnly} />
    </Card>
  )
  const run4 = (
    <Card step={neg && !closed ? 5 : 4} title="How it runs" sub="You can change this at any time, with one click in the list.">
      <ModeCards mode={d.mode} onMode={(mode) => set({ mode })} auto={auto} fresh={!edit} readOnly={!mayMode} />
      {!mayMode && !readOnly && <Line>You may not set how a rule runs. {edit ? 'It stays as it is.' : 'It is made off.'} Ask the owner of the business to turn it on.</Line>}
    </Card>
  )

  return (
    <>
      <MakerPage crumb={edit ? base.name || 'Change rule' : 'New rule'} title={edit ? base.name || 'Change rule' : k.title} subtitle={k.sub} back={back} dirty={dirty} busy={busy}
        save={edit || offNow ? 'Save changes' : 'Create rule'} held={hold} message={message} onSave={() => void save()}
        notice={notice && <SaidNotice notice={notice} onClose={() => setNotice(null)} action={notice.kind === 'off' ? <Button size="sm" onClick={() => void tryMode()}>Try “{d.mode === 'WATCH' ? 'Watch' : 'Ask me'}” again</Button> : notice.kind === 'noAnswer' || notice.kind === 'modeNoAnswer' ? <Button size="sm" asChild><AdsLink href={back}>Open my rules</AdsLink></Button> : notice.kind === 'refused' ? <Button size="sm" onClick={() => { placesRead.again(); setNotice(null) }}>Read the {k.groups ? 'ad groups' : 'campaigns'} again</Button> : undefined} />}
        actions={closed ? <Button size="sm" asChild><AdsLink href={makerHref(kind, { market: d.market })}>Make my own rule</AdsLink></Button>
          : <>{edit && !readOnly && !d.onlyCampaignIds.length && <Button size="sm" asChild><AdsLink href={`${makerHref(kind)}?copy=${encodeURIComponent(was.id)}`}><Copy size={13} aria-hidden /> Copy this rule</AdsLink></Button>}{!readOnly && <Button size="sm" heldReason={!mayCampaigns ? 'You may not save templates. Ask the owner of the business' : wrong ? 'Repair the red numbers first' : null} onClick={() => setWin('save')}>Save as template</Button>}</>}
        sections={[
          { id: 'who', label: k.groups ? 'Ad groups' : 'Campaigns', content: <div className="ads-r-stack">{where.only('ebay') && !edit && <EbayNote />}{who}</div> },
          { id: 'rule', label: 'The rule', content: theRule }, { id: 'limits', label: 'Limits', content: limits },
          ...(neg && !closed ? [{ id: 'waste', label: 'Stop waste alone', content: <Waste step={4} form={d.waste} starters={wasteStarts} onForm={onWaste} bad={wasteProblems(d)} held={wasteHeld} moneyHidden={starters.data != null && wasteStarts.every((s) => s.spendFloorCents == null)} sign={sign} readOnly={readOnly} /> }] : []),
          { id: 'run', label: 'How it runs', content: run4 },
        ]}
        aside={<RuleLive d={live} sign={sign} run={run} why={why} market={marketSaid} onFix={onFix} save={edit || offNow ? 'Save' : 'Create'} until={until} protectedWords={places?.protectedWords ?? null}
          noTest={closed ? <><p className="ads-sub">This page cannot test an action it does not have. The rule itself keeps a list of all it did.</p><Button size="sm" asChild><AdsLink href={listHref(kind, { rule: was?.id, tab: 'history' })}>See what it did</AdsLink></Button></> : undefined} />} />
      {win === 'templates' && <TemplatesWindow kind={kind} list={list} readOnly={!mayCampaigns} read={mine ? 'ready' : templates.state} onRetry={templates.again} onList={setMine} onClose={() => setWin(null)} onUse={(t) => { setD((x) => withTemplate(x, t.payload)); if (typeof (t.payload as { more?: { high?: unknown } } | null)?.more?.high === 'string') setHighTyped(true); setWin(null) }} />}
      {win === 'save' && <SaveTemplate d={d} list={list} onClose={() => setWin(null)} onSave={async (name) => { const made = await saveTemplate(kind, name, templateOf(live)); if (!made) return false; setMine([made, ...list]); setSavedAs(name); setWin(null); return true }} />}
    </>
  )
}

/** What the server said, right over the save bar: its own sentence, word for word. */
function SaidNotice({ notice, onClose, action }: { notice: SaveNotice; onClose: () => void; action?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [notice])
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="ads-r-notice">
      <Banner tone={notice.kind === 'refused' || notice.kind === 'noAnswer' ? 'danger' : 'warning'} title={notice.title} onDismiss={onClose} action={action}>{notice.text}{notice.problems.length > 1 && <ul>{notice.problems.map((p) => <li key={p}>{p}</li>)}</ul>}</Banner>
    </div>
  )
}
/** What a person can change on a rule Nexus made, what not, and why. */
function ClosedNote({ d }: { d: RuleDraft }) {
  const c = d.closed!, all = c.level === 'meta'
  const yes = ['Name and market', ...(all ? [] : ['The checks after “When”']), 'The three daily limits', 'How it runs']
  const no: Array<[string, string]> = [
    ['What it does', c.does.length > 1 ? 'it does more than one thing, and this page can write only one.' : 'this page has no such action.'],
    ...(all ? [['The checks', 'one of them is not on this page. Saving the others would delete it.'] as [string, string]] : []),
    ['Campaigns, days, lowest, highest and time', 'they belong to what it does.'],
  ]
  return (
    <Banner tone="info" icon={<Lock size={16} aria-hidden />} title="Nexus made this rule. A part of it is closed.">
      <div className="ads-r-can">
        <div><h5>You can change</h5><ul>{yes.map((x) => <li key={x}><Check size={14} aria-hidden className="ads-r-ok" />{x}</li>)}</ul></div>
        <div><h5>Closed, and why</h5><ul>{no.map(([a, b]) => <li key={a}><Lock size={13} aria-hidden /><span><b>{a}:</b> {b}</span></li>)}</ul></div>
      </div>
      {c.waste && <Line>Its safe test: {c.waste.windowDays} days, {c.waste.minClicks} clicks or more, {c.waste.cpaMultiple} times the cost of one order{c.waste.spendFloor ? `, or €${c.waste.spendFloor} when a product has no target` : ''}.</Line>}
    </Banner>
  )
}
/** Rules for eBay are another kind of rule, with fields of their own. */
const EbayNote = () => (
  <Banner tone="info" title="This page makes rules for Amazon" action={<Button size="sm" asChild><AdsLink href="/marketing/ads/ebay/automation/rules/new"><ExternalLink size={13} aria-hidden /> New eBay rule</AdsLink></Button>}>You look at eBay now. eBay rules have their own page: they work with the ad rate and with keyword campaigns.</Banner>
)
