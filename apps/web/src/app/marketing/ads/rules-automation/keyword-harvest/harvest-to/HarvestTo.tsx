'use client'

/**
 * "Harvest to…": the place and the bids at the left, at the right what happens, read from the server after each change (it is
 * the plan that goes, not a guess of the page). One press sends it; it can be stopped for some seconds. A new campaign shows its
 * name and its budget before anything goes.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, FolderPlus, ListChecks, Plus, Search, ShieldCheck, Sprout } from 'lucide-react'
import { Banner, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { Swap } from '../../../_parts/Swap'
import { waitWords } from '../../../_parts/stopTime'
import { Wraps } from '../../../_parts/Wraps'
import { currencySymbol, money } from '../../bid/_shared/format'
import { destinationPlaces, matchWord, type HarvestTo as To } from '../../_shared/destinationOptions'
import { applyHarvest, previewHarvest, readDestinations } from '../_shared/harvestApi'
import type { HarvestDestinations, HarvestMatch, PreviewAnswer, PreviewBody } from '../_shared/types'
import { Writes } from '../searches/parts'
import type { Write } from '../searches/questionWrites'
import { cash, isPage, nameOf, pct, placeWhy, plural, searches, type Row } from '../searches/searchModel'
import { CHANGED } from '../../../_shared/shown'
import type { Answer, RowSaid } from '../searches/harvestCalls'
import { ofRequest } from '../searches/harvestCalls'
import type { SearchTasks } from '../searches/useSearchTasks'
import { Done, type Sent } from './Done'
import {
  MAX_TERMS, NEW_CAMPAIGN_KEY, NEW_PORTFOLIO_KEY, anchorRow, bidInBox, bidsAllTo, bidsFromCpc, buildPreviewBody, currencyOfRows, defaultTo, draftProblem, heldBids, isLocalPortfolio, keptBySaved, leftOutOf, limitSaid, limitWordsOf, movedIn, newCampaignDefaults, newCampaignHold, oneCurrency, parseMoney, parsePercent, probeBody, reviewRowsOf, scopeOf, sourceChoice, shownInPlan, sourceSwitch, termRowsOf,
  type NewCampaignDraft, type NewPortfolioDraft,
} from './harvestToModel'

export type Start = 'plan' | 'pick' | 'bid'
type WhereTo = 'plan' | 'pick' | 'new'
type Plan = { body: string; answer: PreviewAnswer } | null

const does = (icon: ReactNode, text: ReactNode, good?: boolean) => <li><span className="n" data-good={good || undefined}>{icon}</span><span>{text}</span></li>
const note = (tone: 'ok' | 'warn', Icon: typeof Ban, text: ReactNode, key?: string) => <span key={key} className={`ads-check ${tone}`}><Icon size={14} aria-hidden /><span>{text}</span></span>

export function HarvestTo({ rows: all, start = 'plan', t, onSent, onClose, returnFocusTo }: {
  rows: Row[]; start?: Start; t: SearchTasks
  /** It went: the list shows it, with "Stop". */
  onSent: (rows: Row[], out: Answer) => void
  onClose: () => void; returnFocusTo?: () => HTMLElement | null
}) {
  const [rows] = useState(() => all.slice(0, MAX_TERMS)), list = useMemo(() => rows.map((r) => r.c), [rows]), one = rows.length === 1 ? rows[0]! : null
  const scope = useMemo(() => scopeOf(list), [list]), single = !scope.held && !!scope.market && !!scope.productId, anchor = useMemo(() => anchorRow(list), [list]), page = list.every(isPage)
  const isNew = list.length > 0 && list.every((c) => c.destination?.kind === 'new'), nowhere = !isNew && list.every((c) => !c.destination || c.state === 'NEEDS_DESTINATION' || (c.heldBy?.kind === 'destination' && c.destination.kind !== 'new')), currency = currencyOfRows(list, scope.market), mark = currencySymbol(currency), oneMoney = useMemo(() => oneCurrency(list), [list])

  // ── what the person picks ──
  const [where, setWhere] = useState<WhereTo>(start === 'pick' || nowhere ? 'pick' : one && isNew ? 'new' : 'plan'), [match, setMatch] = useState<HarvestMatch>('EXACT'), [negate, setNegate] = useState<boolean | null>(null)
  const [place, setPlace] = useState<string | null>(null), [nc, setNc] = useState<NewCampaignDraft | null>(null), [np, setNp] = useState<NewPortfolioDraft | null>(null), named = useRef(false)
  const [bids, setBids] = useState<Record<string, string>>({}), [allTo, setAllTo] = useState(''), [plus, setPlus] = useState('10'), [find, setFind] = useState(''), [full, setFull] = useState(false)

  // ── the campaigns of the product ──
  const [tree, setTree] = useState<HarvestDestinations | null>(null), [treeError, setTreeError] = useState<string | null>(null), [round, setRound] = useState(0), [probe, setProbe] = useState<ReturnType<typeof newCampaignHold>>(null)
  useEffect(() => {
    if (!single || !anchor) return
    let live = true
    setTree(null); setTreeError(null); setProbe(null)
    readDestinations({ candidateId: anchor.id, match }).then((t) => { if (live) setTree(t) }, (e: Error) => { if (live) setTreeError(e.message) })
    // Can a new campaign be made here at all? A plan that writes nothing says it before a person types a name.
    void previewHarvest(probeBody(anchor, match)).then((o) => { if (live && o.ok) setProbe(newCampaignHold(o.data, scope.market)) })
    return () => { live = false }
  }, [single, anchor, match, scope.market, round])
  const noNew = tree?.newCampaign.held ? { reason: tree.newCampaign.held.reason, fix: null } : probe
  const suggested = useMemo(() => { const d = tree ? defaultTo(tree, list) : null; return d && 'adGroupId' in d ? d.adGroupId : null }, [tree, list])
  useEffect(() => { if (place === null && suggested) setPlace(suggested) }, [suggested, place])
  const bidNow = (id: string, c: (typeof list)[number]) => { const t = parseMoney(bids[id]); return bids[id] !== undefined && t.kind === 'ok' ? t.value : c.startBidCents }
  const draft = nc ?? (tree ? newCampaignDefaults(tree, list.map((c) => bidNow(c.id, c))) : null), newFolder = !!draft?.portfolio && 'newPortfolio' in draft.portfolio
  useEffect(() => { if (tree && nc && !named.current) setNc({ ...nc, name: tree.newCampaign.name }) }, [tree]) // eslint-disable-line react-hooks/exhaustive-deps
  const change = (d: Partial<NewCampaignDraft>) => { if (draft) setNc({ ...draft, ...d }) }
  const goNew = (folder?: boolean) => { setWhere('new'); if (draft && folder) { setNp((x) => x ?? { name: `${scope.productName ?? 'Product'} ${scope.market ?? ''}`.trim(), cap: '' }); setNc({ ...draft, portfolio: { newPortfolio: NEW_PORTFOLIO_KEY } }) } else if (draft) setNc(draft) }

  const to: To | null = where === 'plan' ? null : where === 'new' ? { newCampaign: NEW_CAMPAIGN_KEY } : place ? { adGroupId: place } : null
  const block = sourceSwitch(tree, to, match, negate), blockUsual = sourceSwitch(tree, to, match, null), kept = !to && negate === null ? keptBySaved(list) : 0
  const lines = useMemo(() => termRowsOf(list, bids), [list, bids]), bad = lines.find((l) => l.bidProblem), unpriced = lines.filter((l) => !l.moneyHidden && !l.bidText.trim())
  const wrong = where === 'pick' && !place ? 'Pick a place first' : where === 'new' ? (noNew?.reason ?? (draft ? draftProblem(draft, newFolder ? np : null, currency) : 'Nexus reads your campaigns')) : null
  const hold = wrong ?? (bad ? `The bid of “${bad.term}”: ${bad.bidProblem}` : null)

  // ── what happens: the plan of the server, read again a moment after the last change ──
  const body = useMemo((): PreviewBody => buildPreviewBody({ rows: list, to, match, negate, bids, newCampaign: where === 'new' ? draft : null, newPortfolio: where === 'new' && newFolder ? np : null }), [list, where, place, match, negate, bids, draft, np, newFolder]) // eslint-disable-line react-hooks/exhaustive-deps
  const key = JSON.stringify(body), [plan, setPlan] = useState<Plan>(null), [planError, setPlanError] = useState<string | null>(null), [again, setAgain] = useState(0), asked = useRef(0)
  useEffect(() => {
    if (hold) return
    const n = ++asked.current
    setPlanError(null)
    const t = window.setTimeout(() => { void previewHarvest(JSON.parse(key) as PreviewBody).then((o) => { if (n !== asked.current) return; if (o.ok) setPlan({ body: key, answer: o.data }); else setPlanError(plainRefusal(o.words)) }) }, plan ? 450 : 0)
    return () => window.clearTimeout(t)
  }, [key, hold, again]) // eslint-disable-line react-hooks/exhaustive-deps
  // A search that goes to a new campaign has no bid until the plan is made: then the plan's own bid stands in its box.
  const planBid = useMemo(() => new Map((plan?.answer.items ?? []).flatMap((x) => (typeof x.bidCents === 'number' ? [[x.candidateId, x.bidCents] as const] : []))), [plan]), bidIn = (l: (typeof lines)[number]) => bidInBox(l, bids, planBid), noBid = !!plan && unpriced.some((l) => !bidIn(l))
  const fresh = !hold && plan?.body === key ? plan.answer : null, reading = !hold && !fresh && !planError
  const cpc = useMemo(() => new Map(list.map((c) => [c.id, c.metrics.cpcCents])), [list]), moneyOf = useMemo(() => new Map(lines.map((l) => [l.id, l.currency])), [lines])
  const writes = useMemo((): Write[] => (fresh ? reviewRowsOf(fresh, currency, cpc, moneyOf).map((w) => ({ id: w.id, group: w.group, what: w.group === 'campaign' || w.group === 'portfolio' ? w.where.at(-1)?.name ?? w.what : w.what, change: w.group === 'keywords' ? `New ${w.next.replace(' · ', ', ')}` : w.group === 'campaign' ? `${w.next}, bidding down only` : w.group === 'negatives' ? w.next.replace('Negative', 'Block,') : w.next.replace(' · ', ', '), where: (w.group === 'campaign' || w.group === 'portfolio' ? w.where.slice(0, -1) : w.where).filter((x): x is NonNullable<typeof x> => !!x) })) : []), [fresh, currency, cpc, moneyOf])
  const left = fresh ? leftOutOf(fresh, scope.market) : [], past = fresh?.pastOwnLimits ?? [], limited = fresh ? heldBids(fresh, bids) : [], n = fresh?.totals.ok ?? 0, blocks = fresh ? fresh.totals.sourceNegatives + fresh.totals.funnelNegatives : 0
  const places = fresh ? new Set(fresh.steps.filter((s) => s.kind === 'keyword' || s.kind === 'enable').map((s) => s.campaign?.id)).size : 0, sent = (fresh?.steps ?? []).flatMap((s) => ((s.kind === 'keyword' || s.kind === 'enable') && typeof s.bidCents === 'number' ? [s.bidCents] : [])), budgets = (fresh?.steps ?? []).flatMap((s) => (s.kind === 'campaign' && typeof s.dailyBudgetCents === 'number' ? [s.dailyBudgetCents] : []))
  const range = (v: number[]) => (!v.length ? '' : Math.min(...v) === Math.max(...v) ? money(v[0]!, currency) : `${money(Math.min(...v), currency)} to ${money(Math.max(...v), currency)}`)

  // ── send ──
  const [busy, setBusy] = useState(false), [refused, setRefused] = useState<string | null>(null), [moved, setMoved] = useState<boolean | null>(null), [gone, setGone] = useState<Sent | null>(null)
  // The list may be older than the plan. Said once, for the place that the list named.
  const since = !!fresh && !to && match === 'EXACT' && movedIn(list, fresh, bids)
  useEffect(() => { setRefused(null) }, [key])
  const send = async () => {
    if (!fresh || busy) return
    setBusy(true); setRefused(null)
    const shown = shownInPlan(fresh), out = await applyHarvest({ ...body, items: body.items.map((i) => ({ ...i, shown: shown.get(i.candidateId) })), planHash: fresh.planHash, approve: true, why: 'Harvested on the page Keyword harvest' })
    setBusy(false)
    // The plan is another one now: read it again, and let the person look once more. The list behind has the new numbers too.
    if (!out.ok && out.status === 409) { t.renew(rows, out.changed); setMoved(true); setPlan(null); setAgain((x) => x + 1); return }
    if (!out.ok) { setRefused(out.words); return }
    const no = new Map(fresh.blocked.map((b) => [b.candidateId, b.reason])), go = rows.filter((r) => !no.has(r.id)), a = ofRequest(go, out)
    const said = { ...a.rows, ...Object.fromEntries([...no].map(([id, words]) => [id, { ok: false, words } satisfies RowSaid])) }, made = fresh.steps.filter((s) => s.candidateId && (s.kind === 'keyword' || s.kind === 'enable')), camps = new Map(made.map((s) => [s.campaign?.id ?? '', s.campaign?.href ?? null]))
    setGone({ rows, said, blocks, to: Object.fromEntries(made.map((s) => [s.candidateId!, s.campaign?.name ?? '–'])), bid: Object.fromEntries(made.flatMap((s) => (typeof s.bidCents === 'number' ? [[s.candidateId!, money(s.bidCents, moneyOf.get(s.candidateId!) ?? currency)]] : []))), camp: camps.size === 1 ? [...camps.values()][0]! : null })
    onSent(rows, { ...a, rows: said })
  }

  const title = one ? `Harvest “${nameOf(one.c)}”` : `Harvest ${searches(rows.length)}`, many = scope.markets.length > 1 ? `These are ${scope.markets.length} markets. One place takes one market` : scope.products > 1 ? `These are ${scope.products} products. One place takes one product` : null
  const close = busy ? () => {} : onClose, cut = limitWordsOf(all.length, rows.length)
  const candidates = useMemo(() => (tree ? destinationPlaces(tree) : []).filter((p) => !find || `${p.portfolio?.name ?? ''} ${p.campaign.name} ${p.adGroup.name}`.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => Number(!!a.adGroup.held) - Number(!!b.adGroup.held)), [tree, find])
  const role = (p: (typeof candidates)[number]) => p.adGroup.role ?? p.campaign.role
  const best = candidates.filter((p) => !p.adGroup.held && (p.adGroup.suggested || p.adGroup.id === suggested || role(p) === (page ? 'PRODUCT' : match))), rest = find ? candidates : candidates.filter((p) => !best.includes(p)), folders = [...new Set(rest.map((p) => p.portfolio?.name ?? 'No portfolio'))]
  const line = (p: (typeof candidates)[number]) => { const no = p.adGroup.held, on = place === p.adGroup.id; return (
    <RadioCard key={p.adGroup.id} variant="row" className="ads-hto-place" name="harvest-place" disabled={!!no} selected={on} checked={on} onChange={() => { setPlace(p.adGroup.id); setNegate(null) }}
      title={<>{matchWord(role(p)) && <Tag>{matchWord(role(p))}</Tag>} {p.campaign.name}</>} description={no ? no.reason : `ad group “${p.adGroup.name}”, ${plural(p.adGroup.productTargets + p.adGroup.keywords, page ? 'target' : 'keyword')}`}
      aside={<span className="ads-hto-aside">{no ? (/^(campaign |ad group )?paused/i.test(no.label) && p.campaign.href ? <AdsLink className="ads-link" href={p.campaign.href}>Paused: start it first</AdsLink> : no.label) : typeof p.campaign.dailyBudgetCents === 'number' ? `${money(p.campaign.dailyBudgetCents, currency)} a day` : ''}</span>} />) }

  if (gone) return <Done sent={gone} t={t} onClose={onClose} returnFocusTo={returnFocusTo} />
  const goes = one && !to ? fresh?.items.find((x) => x.candidateId === one.id)?.destination : null, planTo = one?.c.destination, ways: Array<{ id: WhereTo; name: string; says: string; off: boolean }> = [
    { id: 'plan', name: 'Where Nexus says', off: nowhere, says: nowhere ? (one && placeWhy(one.c)) ?? 'Nexus has no place for them' : !one ? 'The exact campaign of each product' : goes?.kind === 'existing' ? goes.campaign.name : planTo?.kind === 'existing' ? planTo.campaign.name : planTo ? `New campaign: ${planTo.plan.name}` : '–' },
    { id: 'pick', name: 'A place I pick', off: !!many, says: many ?? `Any campaign of ${scope.productName ?? 'this product'} that runs` },
    { id: 'new', name: 'A new campaign', off: !!many || !!noNew, says: many ?? (noNew ? 'Not possible here now' : 'Nexus makes it for you') },
  ]

  return (
    <Modal open size="xxl" className="ads-hto-w" initialFocus="dialog" onClose={close} returnFocusTo={returnFocusTo} title={<Wraps>{title}</Wraps>} subtitle={<Wraps>{one ? `${one.c.product.name}, Amazon ${marketName(one.c.market)}` : 'Each one becomes a keyword of its own.'}</Wraps>}
      footer={<><Button heldReason={busy ? 'It goes now' : null} onClick={onClose}>Cancel</Button><span className="ads-check ads-hto-foot"><ShieldCheck size={14} aria-hidden /><span>You can stop it for {waitWords()}, and take it back later</span></span><span className="ads-grow" />
        <Button variant="primary" className="ads-hto-send" heldReason={busy ? 'It goes now' : hold ?? (planError ? 'The plan could not be read' : reading ? 'Nexus checks it…' : n ? null : 'Nothing can go: look at the right side')} onClick={() => void send()}><Swap icon={<Sprout size={14} aria-hidden />} now={busy ? 'Sending…' : `Harvest${n > 1 ? ` ${n}` : ''}${past.length ? ' anyway' : ''}`} all={['Sending…', `Harvest${rows.length > 1 ? ` ${rows.length}` : ''}${past.length ? ' anyway' : ''}`]} /></Button></>}>
      <div className="ads-col ads-gap">
        {cut && <Banner tone="warning" title={`${all.length} are picked: ${MAX_TERMS} can go at once`}>These are the first {MAX_TERMS}. Harvest the rest after them.</Banner>}
        {(moved ?? since) && <Banner tone="warning" title={moved ? CHANGED : 'Something changed since you opened this'} onDismiss={() => setMoved(false)}>{moved && rows.length > 1 ? `None of the ${rows.length} searches went.` : 'Nexus read it again.'} Look once more, then press the button.</Banner>}
        {refused && <Banner tone="danger" title="It was not sent">{refused}</Banner>}
        <div className="ads-hto">
          {full && fresh ? <div className="form"><div className="ads-row"><h4 className="ads-grow">Every change, one by one: {writes.length}</h4><Button size="sm" onClick={() => setFull(false)}><ArrowLeft size={13} aria-hidden /> Back to the choices</Button></div><Writes list={writes} /></div> : <div className="form">
            <section><h4>Where {one ? 'does it' : 'do they'} go?</h4>
              <div className="ads-choices" role="radiogroup" aria-label="Where it goes">
                {ways.map((w) => <RadioCard key={w.id} name="harvest-where" checked={where === w.id} selected={where === w.id} disabled={w.off && where !== w.id} onChange={() => (w.id === 'new' ? goNew() : setWhere(w.id))} title={w.name} description={w.says} />)}
              </div>
              {noNew && !many && <div className="ads-row ads-hto-none"><span className="ads-check warn ads-grow"><AlertTriangle size={14} aria-hidden /><span><b>No new campaign here:</b> {noNew.reason}</span></span>{noNew.fix && <Button size="sm" asChild><AdsLink href={noNew.fix.href}>{noNew.fix.label}</AdsLink></Button>}</div>}
              {treeError && <div className="ads-hto-more"><NotRead what="Your campaigns" onRetry={() => setRound((x) => x + 1)}>Nothing was changed. {treeError}</NotRead></div>}</section>
            {where === 'pick' && !many && (!tree ? !treeError && <div className="ads-col" role="status" aria-label="Reading your campaigns"><Skeleton height={36} /><Skeleton height={36} /><Skeleton height={36} /></div> : (
              <div className="ads-places-tree"><div className="find"><Input size="sm" type="search" leadingIcon={<Search size={14} />} placeholder="Search a campaign" aria-label={`Search the campaigns of ${scope.productName ?? 'this product'}`} value={find} onChange={(e) => setFind(e.target.value)} /></div>
                <div className="list" role="radiogroup" aria-label="Places">
                  {!find && best.length > 0 && <><div className="gh">Best places</div>{best.map(line)}</>}
                  {folders.map((f) => <div key={f}><div className="gh">{f}</div>{rest.filter((p) => (p.portfolio?.name ?? 'No portfolio') === f).map(line)}</div>)}
                  {!candidates.length && <p className="ads-sub no">{find ? 'No campaign has this name.' : 'This product has no campaign here yet.'}</p>}
                  <p className="ads-sub no">Only campaigns of {scope.productName ?? 'this product'} stand here: a product stays in its own campaigns.</p>
                </div>
                <div className="foot"><Button size="sm" heldReason={noNew?.reason ?? null} onClick={() => goNew()}><Plus size={13} aria-hidden /> New campaign…</Button><Button size="sm" heldReason={noNew?.reason ?? null} onClick={() => goNew(true)}><FolderPlus size={13} aria-hidden /> New portfolio…</Button></div></div>))}
            {where === 'new' && !noNew && draft && <div className="ads-two">
              <Field label="Name of the campaign" error={!draft.name.trim() ? 'Give it a name' : left.find((l) => /name taken/i.test(l.label)) ? 'You have a campaign with this name' : undefined}><Input value={draft.name} onChange={(e) => { named.current = true; change({ name: e.target.value }) }} /></Field>
              <Field label="Budget a day" hint="At least 10 times the highest bid" error={budgetError(draft.budget, left, currency)}><Input prefix={mark} inputMode="decimal" value={draft.budget} onChange={(e) => change({ budget: e.target.value })} /></Field>
              {newFolder && np ? <><Field label="New portfolio" hint={<Button variant="link" size="xs" inline wrap onClick={() => change({ portfolio: newCampaignDefaults(tree).portfolio })}>Pick one you have</Button>}><Input value={np.name} onChange={(e) => setNp({ ...np, name: e.target.value })} /></Field><Field label="Most money a month" hint="Empty = no limit"><Input prefix={mark} inputMode="decimal" placeholder="No limit" value={np.cap} onChange={(e) => setNp({ ...np, cap: e.target.value })} /></Field></>
                : <Field label="Portfolio" error={left.find((l) => /nexus only/i.test(l.label)) ? 'Amazon does not have this one: it is only in Nexus' : undefined}><Listbox width="100%" ariaLabel="Portfolio" value={draft.portfolio && 'id' in draft.portfolio ? draft.portfolio.id : ''} onChange={(v) => change({ portfolio: v ? { id: v } : null })} options={[{ value: '', label: 'No portfolio' }, ...(tree?.portfolios ?? []).map((f) => ({ value: f.id, label: f.name, ...(isLocalPortfolio(f.id) ? { heldReason: 'Amazon does not have this one: it is only in Nexus', note: 'Only in Nexus' } : {}) }))]} actions={[{ id: 'n', label: 'New portfolio…', icon: <FolderPlus size={14} />, onSelect: () => goNew(true) }]} /></Field>}
              <Field label="Bidding" hint="Nexus always uses this one"><Input readOnly value="Down only" /></Field></div>}
            <section><h4>Which bid?</h4><p className="ads-sub">{noBid ? 'Nexus knows no price for some of them: write the bid yourself.' : 'Nexus wrote the bid that fits your target ACoS, inside your limits. You can change it.'}</p>
              {lines.some((l) => !l.moneyHidden) && <div className="ads-bidset">
                {!one && <span className="pair">All to <Input size="sm" maxLength={7} fieldClassName="ads-hto-num" prefix={oneMoney ? mark : undefined} inputMode="decimal" aria-label="One bid for all" value={allTo} placeholder="0.50" onChange={(e) => setAllTo(e.target.value)} /><Button size="sm" heldReason={!oneMoney ? 'They bill in two currencies: write each bid' : parseMoney(allTo).kind === 'ok' ? null : 'Type a bid first'} onClick={() => { const v = parseMoney(allTo); if (v.kind === 'ok') setBids(bidsAllTo(list, v.value)) }}>Set</Button></span>}
                <span className="pair">Price of a click plus <Input size="sm" maxLength={5} fieldClassName="ads-hto-num" suffix="%" inputMode="decimal" aria-label="Percent over the price of a click" value={plus} onChange={(e) => setPlus(e.target.value)} /><Button size="sm" heldReason={parsePercent(plus).kind === 'ok' ? null : 'Type a percent first'} onClick={() => { const v = parsePercent(plus); if (v.kind === 'ok') setBids((b) => ({ ...b, ...bidsFromCpc(list, v.value) })) }}>Set</Button></span></div>}
              <SummaryTable label="Bids" density="roomy" stackOnPhone columns={['Search', 'Orders', 'ACoS', 'A click costs', 'Bid']} widths={['42%', '10%', '11%', '15%', '22%']} align={[undefined, 'right', 'right', 'right', 'right']} rows={rows.map((r, i) => { const l = lines[i]!, no = fresh?.blocked.find((b) => b.candidateId === r.id), goes = where === 'plan' ? r.c.destination?.kind === 'existing' ? r.c.destination.campaign.name : r.c.destination?.plan.name : where === 'new' ? draft?.name : candidates.find((p) => p.adGroup.id === place)?.campaign.name; return { id: r.id, tone: no ? 'muted' as const : undefined, cells: [
                <span key="q" className="ads-two-line ads-h-long"><b>{nameOf(r.c)}</b><em>{no ? <span className="ads-hto-left">Left out: {left.find((x) => x.terms.includes(no.term))?.label ?? no.reason}</span> : <>{goes ? <><span aria-hidden>→ </span>{goes}</> : 'No place yet'}{(where === 'new' || (where === 'plan' && r.c.destination?.kind === 'new')) && <b className="ads-hto-new"> New</b>}</>}</em></span>, r.c.metrics.orders, pct(r.c.metrics.acosPct), cash(r.c, r.c.metrics.cpcCents),
                l.moneyHidden ? 'Hidden' : <Input key="b" size="sm" maxLength={7} fieldClassName="ads-hto-num" prefix={currencySymbol(l.currency)} inputMode="decimal" aria-label={`Bid for ${nameOf(r.c)}`} aria-invalid={!!l.bidProblem || undefined} title={l.bidProblem ?? undefined} value={bidIn(l)} data-autofocus={start === 'bid' && !i ? true : undefined} onChange={(e) => setBids((b) => ({ ...b, [r.id]: e.target.value }))} />] } })} /></section>
            <div className="ads-row ads-hto-kind"><span className="ads-row tight"><b className="ads-small">Make {one ? 'it' : 'them'}</b><SegmentedControl size="sm" ariaLabel="Kind of keyword" value={page ? 'EXACT' : match} onChange={(v) => setMatch(v === 'PHRASE' ? 'PHRASE' : 'EXACT')} options={page ? [{ value: 'EXACT', label: 'Product target' }] : [{ value: 'EXACT', label: 'Exact' }, { value: 'PHRASE', label: 'Phrase' }]} /></span>
              <Checkbox checked={block.on} onChange={(e) => setNegate(sourceChoice(e.target.checked, blockUsual.on))} label="Block it where it was found" />
              {(block.why || kept > 0) && <span className="ads-small ads-muted">{block.why ? 'Off for this place: your setting' : `${searches(kept)} ${kept === 1 ? 'keeps' : 'keep'} running there: your setting`}</span>}
              {page && <span className="ads-small ads-muted">A product page is always a product target, never a phrase</span>}</div>
          </div>}
          <aside className="ads-hto-live" aria-label="What happens" aria-live="polite" aria-busy={reading || undefined}>
            <section><h4>What happens</h4>
              {hold ? <p className="ads-sub">{where === 'pick' && !place ? 'Pick a place, then you see here what happens.' : `${hold}.`}</p>
                : planError ? <><p className="ads-sub">Nexus could not check it. {planError}</p><Button size="sm" onClick={() => setAgain((x) => x + 1)}>Try again</Button></>
                  : reading && !plan ? <div className="ads-col"><Skeleton height={26} /><Skeleton height={26} /><Skeleton height={26} /></div>
                    : !fresh ? <p className="ads-sub">Nexus checks it…</p>
                      : !n ? <p className="ads-sub">Nothing can go now.</p> : <>
                        <ul className="ads-does">
                          {fresh.totals.campaigns > 0 && does(<Plus size={14} />, <><b>{plural(fresh.totals.campaigns, 'new campaign')}</b>{budgets.length ? `, ${range(budgets)} a day${budgets.length > 1 ? ' each' : ''}` : ''}, bidding down only</>, true)}
                          {fresh.totals.portfolios > 0 && does(<FolderPlus size={14} />, <b>{plural(fresh.totals.portfolios, 'new portfolio')}</b>, true)}
                          {does(<Sprout size={14} />, <><b>{plural(n, page ? 'new product target' : `new ${match === 'EXACT' ? 'exact' : 'phrase'} keyword`)}</b> in {plural(places, 'campaign')}{sent.length ? `, bid ${range(sent)}` : ''}</>, true)}
                          {blocks ? does(<Ban size={14} />, <><b>{plural(blocks, 'block')}</b> where {n === 1 ? 'it was' : 'they were'} found, after the keyword stands at Amazon. So you never pay twice for the same search</>) : does(<Ban size={14} />, 'No block. The old places keep buying it too, so you can pay twice')}
                        </ul>
                        {!full && <Button size="sm" className="ads-hto-see" onClick={() => setFull(true)}><ListChecks size={13} aria-hidden /> See {writes.length === 1 ? 'the change' : `all ${writes.length} changes`}</Button>}</>}</section>
            <section><h4>Good to know</h4>
              {past.map((l, i) => note('warn', AlertTriangle, <><b>Over your own limit.</b> {l.reason} You can send it anyway.</>, `p${i}`))}
              {limited.map((x) => note(x.limit.side === 'lowest' ? 'warn' : 'ok', x.limit.side === 'lowest' ? AlertTriangle : CheckCircle2, <><b>{one ? 'The bid is' : `${plural(x.n, 'bid')} ${x.n === 1 ? 'is' : 'are'}`} {limitSaid(x.limit)}.</b> You can write another one</>, limitSaid(x.limit)))}
              {left.map((l) => note('warn', Ban, <><b>{l.terms.length} left out:</b> {l.fix ? <AdsLink className="ads-link" href={l.fix.href}>{l.label}</AdsLink> : l.label}</>, l.key))}
              {!one && note('ok', CheckCircle2, 'In one go: at most 200 searches and 20 new campaigns')}
              {note('ok', CheckCircle2, 'The limit of new keywords a day is for rules. This is by your own hand')}
              {note('ok', CheckCircle2, 'A word you protect is never touched')}</section>
          </aside>
        </div>
      </div>
    </Modal>
  )
}
/** "newCampaigns.0.dailyBudgetCents: Too big" names a field of the program: a person reads what to look at. */
const plainRefusal = (words: string): string => (/^[a-z]\w*(\.\w+)+: /i.test(words) ? 'It does not take one of the numbers or names. Look at the bids, the budget and the names.' : words)
const budgetError = (text: string, left: ReturnType<typeof leftOutOf>, currency: string): ReactNode => {
  const b = parseMoney(text), over = left.find((l) => /budget above/i.test(l.label))
  return b.kind !== 'ok' || b.value < 100 ? `At least ${money(100, currency)} a day` : b.value > 10_000_000 ? `At most ${money(10_000_000, currency)} a day` : over ? <>Over your limit of the market. {over.fix && <AdsLink className="ads-link" href={over.fix.href}>Open the limit</AdsLink>}</> : undefined
}
