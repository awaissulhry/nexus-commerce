'use client'

/** Windows of one portfolio: may Nexus change all its campaigns, put campaigns in, put rules here. */
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Search, Undo2 } from 'lucide-react'
import type { AdsManagerCampaignLine, AdsManagerPortfolioLine } from '@nexus/shared/ads-manager'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink } from '../../../_frame'
import { isTest, planOf, type Step } from '../../_manager/changes'
import { count, money, whenWords } from '../../_manager/format'
import { isGoingBack } from '../../_manager/levels'
import { Go, GoesTo, NotRead, Reading, KeepFocus } from '../../_manager/parts'
import { getJson } from '../../_manager/read'
import { EVERYWHERE, kindOf, modeOf, modeWords, placeOf, placeWords, readRules, ruleHref, setPlace, type Place, type RuleOnBoard } from '../../_manager/rules'
import type { Outcome } from '../../_manager/send'
import { DoneFoot, Leave, LeftOut, PastLimits, Results, outcomeWords, useFlow } from '../../_manager/windows/flow'

interface Own { onClose: () => void; onChanged: (o: readonly Outcome[]) => void }
/** Campaigns with their settings: read when the window opens. */
function useCampaigns(ask: Record<string, string>) {
  const [got, setGot] = useState<{ lines: AdsManagerCampaignLine[] | null; error: string | null }>({ lines: null, error: null }), key = JSON.stringify(ask)
  useEffect(() => {
    const read = async () => { const out: AdsManagerCampaignLine[] = []; for (let page = 1, pages = 1; page <= pages && page <= 5; page++) { const a = await getJson<{ lines: AdsManagerCampaignLine[]; page: { pages: number } }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', size: '200', page: String(page), sets: 'settings,auto', fresh: '1', status: 'on,sleeping,paused', sort: 'spend', ...(JSON.parse(key) as Record<string, string>) })}`); out.push(...a.lines); pages = a.page.pages } return out }
    read().then((lines) => setGot({ lines, error: null })).catch((e: unknown) => setGot({ lines: null, error: e instanceof Error ? e.message : String(e) }))
  }, [key])
  return got
}

/** The main switch of every campaign in it, with what each one is now and will be. */
export function MayWindow({ portfolio: p, onClose, onChanged }: Own & { portfolio: AdsManagerPortfolioLine }) {
  const flow = useFlow(onChanged), { lines, error } = useCampaigns({ portfolio: p.id }), [pick, setPick] = useState<boolean | null>(null), [lowFirst, setLowFirst] = useState(true)
  const all = lines ?? [], on = pick ?? !all.every((l) => l.access.mayWrite === 'yes'), plans = all.map((l) => ({ l, p: planOf(l, 'may', { may: { on, lowFirst } }) })), steps = plans.flatMap(({ p: x }): Step[] => (x.state === 'change' ? [...(x.first ? [x.first] : []), x.step] : [])), out = plans.flatMap(({ l, p: x }) => (x.state === 'out' ? [{ name: l.name, why: x.why }] : []))
  const low = all.filter((l) => l.low && !isGoingBack(l.low)), planned = all.filter((l) => l.setBy?.kind === 'plan').length, n = new Set(plans.filter((x) => x.p.state === 'change').map((x) => x.l.id)).size, done = flow.phase === 'done'
  return <>
    <Modal className="am-win" open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : `May Nexus change these ${count(p.campaigns.all - p.campaigns.archived)} campaigns?`} subtitle={done ? undefined : 'The main switch of each campaign. It wins over rules and plans.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={all.some(isTest)} /> : <><GoesTo to={!on && low.length && lowFirst && !all.some(isTest) ? 'Amazon' : 'Nexus'} /><span className="am-grow" /><Leave flow={flow} onClose={onClose} /><Go variant="primary" busy={flow.phase === 'sending'} heldReason={error ? 'The campaigns could not be read' : !lines ? 'Reading the campaigns' : n ? null : 'This is how it is now: nothing to save'} onClick={() => flow.start(steps)}>Save for {n || all.length}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Campaign" /> : error ? <NotRead what="The campaigns" why={error} /> : !lines ? <Reading rows={6} label="the campaigns" /> : (
        <div className="am-col am-gap">
          <div className="am-two-cards"><RadioCard name="may-all" checked={on} selected={on} onChange={() => setPick(true)} title="Yes, all of them" description="Rules, plans and the Brain may change them, inside the limits." /><RadioCard name="may-all" checked={!on} selected={!on} onChange={() => setPick(false)} title="No, only me" description={planned ? `Nexus only looks. The hourly plan stops on ${planned} of them too.` : 'Nexus only looks. Rules and plans change nothing here.'} /></div>
          {!on && low.length > 0 && <Banner tone="warning" title={`${low.length} ${low.length === 1 ? 'campaign has' : 'campaigns have'} very low bids now`}><span className="am-col"><span>{low.slice(0, 4).map((c) => `${c.name}: since ${whenWords(c.low!.since)}`).join(' · ')}{low.length > 4 && ` · and ${low.length - 4} more`}. After a “No” Nexus may not give them back.</span><Checkbox checked={lowFirst} onChange={(e) => setLowFirst(e.target.checked)} label="Give the old bids back first" /></span></Banner>}
          {out.length > 0 && <LeftOut out={out} all={out.length === all.length} />}
          <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'New']} widths={['58%', '14%', '28%']} rows={plans.map(({ l, p: x }) => ({ id: l.id, cells: [<b key="b">{l.name}</b>, x.state === 'change' ? x.step.now : x.now, <b key="n" className={x.state === 'change' ? 'am-new' : 'am-muted'}>{x.state === 'change' ? x.step.next : x.state === 'same' ? 'Stays' : 'Left out'}</b>] }))} />
        </div>
      )}
    </Modal>
    <PastLimits flow={flow} />
  </>
}

export function PutWindow({ portfolio: p, onClose, onChanged }: Own & { portfolio: AdsManagerPortfolioLine }) {
  const flow = useFlow(onChanged), { lines, error } = useCampaigns({ channels: 'amazon', ...(p.market ? { markets: p.market } : {}) }), [on, setOn] = useState<ReadonlySet<string>>(new Set()), [q, setQ] = useState('')
  const others = useMemo(() => (lines ?? []).filter((l) => l.portfolio?.id !== p.id), [lines, p.id]), shown = others.filter((l) => on.has(l.id) || l.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60)
  const plans = others.filter((l) => on.has(l.id)).map((l) => ({ l, p: planOf(l, 'portfolio', { portfolio: { id: p.id, name: p.name } }) })), steps = plans.flatMap((x) => (x.p.state === 'change' ? [x.p.step] : [])), out = plans.flatMap((x) => (x.p.state === 'out' ? [{ name: x.l.name, why: x.p.why }] : [])), done = flow.phase === 'done', test = others.some(isTest)
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : `Put campaigns in ${p.name}`} subtitle={done ? undefined : 'Only campaigns of the same market. A campaign can be in one portfolio.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><GoesTo to={test ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Leave flow={flow} onClose={onClose} /><Go variant="primary" busy={flow.phase === 'sending'} heldReason={!on.size ? 'Pick a campaign first' : steps.length ? null : 'None of them can be moved from Nexus'} onClick={() => flow.start(steps)}>Move {steps.length || ''}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Campaign" /> : error ? <NotRead what="The campaigns" why={error} /> : !lines ? <Reading rows={6} label="the campaigns" /> : (
        <div className="am-col am-gap"><Input size="sm" data-autofocus leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a campaign" aria-label="Search a campaign" />
          {out.length > 0 && <LeftOut out={out} />}
          {!shown.length ? <p className="am-sub">{others.length ? 'No campaign fits.' : 'Every campaign of this market is in it.'}</p> : <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['Pick', 'Campaign', 'Portfolio now', 'Spend']} widths={['56px', '50%', '26%', '16%']} align={[undefined, undefined, 'left', 'right']} rows={shown.map((l) => ({ id: l.id, cells: [<Checkbox key="c" checked={on.has(l.id)} aria-label={`Pick ${l.name}`} onChange={() => setOn((s) => { const n = new Set(s); if (!n.delete(l.id)) n.add(l.id); return n })} />, <b key="b">{l.name}</b>, l.portfolio?.name ?? 'None', money(l.numbers.spendCents, l.currency, true)] }))} />}
          {others.length > shown.length && <span className="am-small am-sub">{count(others.length - shown.length)} more: type a word of the name</span>}</div>
      )}
    </Modal>
  )
}

/** Rules that work here from now on. A rule has ONE place: here means that it leaves its old one. */
export function RulesHereWindow({ portfolio: p, onClose, onDone }: { portfolio: { id: string; name: string; campaigns: number }; onClose: () => void; onDone: () => void }) {
  const router = useRouter(), [rules, setRules] = useState<RuleOnBoard[] | null>(null), [error, setError] = useState<string | null>(null), [on, setOn] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), [done, setDone] = useState<Array<{ rule: RuleOnBoard; was: Place }> | null>(null)
  useEffect(() => { readRules().then(setRules).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }, [])
  const here = (r: RuleOnBoard) => r.scope.kind === 'portfolio' && r.scope.id === p.id, picked = (rules ?? []).filter((r) => on.has(r.id)), leaves = picked.filter((r) => placeWords(r) !== 'whole account')
  const go = async () => {
    setBusy(true)
    const good: Array<{ rule: RuleOnBoard; was: Place }> = [], bad: string[] = []
    for (const rule of picked) { const was = placeOf(rule)!, why = await setPlace(rule.id, { ...EVERYWHERE, scopePortfolioId: p.id }); if (why) bad.push(`${rule.name}: ${why}`); else good.push({ rule, was }) }
    setBusy(false); setError(bad.length ? bad.join(' · ') : null); if (good.length) { setDone(good); onDone() }
  }
  const back = async () => { setBusy(true); const bad: string[] = []; for (const x of done ?? []) { const why = await setPlace(x.rule.id, x.was); if (why) bad.push(`${x.rule.name}: ${why}`) } setBusy(false); setError(bad.length ? bad.join(' · ') : null); if (!bad.length) { setDone(null); setOn(new Set()) } onDone() }
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={`Put a rule on ${p.name}`} subtitle={`It works on all ${count(p.campaigns)} campaigns, and on new ones.`}
      footer={done ? <><KeepFocus /><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><b>{done.length} {done.length === 1 ? 'rule works' : 'rules work'} here now.</b></span><span className="am-grow" /><Go busy={busy} onClick={() => void back()}><Undo2 size={13} aria-hidden /> Take back</Go><Button variant="primary" onClick={onClose}>Done</Button></>
        : <><Button onClick={() => router.push('/marketing/ads/rules-automation/bid/new-bid')}>New rule…</Button><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={picked.length ? null : 'Pick a rule first'} onClick={() => void go()}>Put {picked.length || ''} {picked.length === 1 ? 'rule' : 'rules'} here</Go></>}>
      <div className="am-col am-gap">
        {error && <Banner tone="danger" title="Not all of it worked">{error}</Banner>}
        {!rules ? !error && <Reading rows={5} label="the rules" /> : !rules.length ? <p className="am-sub">There is no rule yet. Make the first one.</p> : <ul className="am-rules">{rules.map((r) => { const at = here(r), self = r.scope.kind === 'picked'; return <li key={r.id}><Checkbox checked={at || on.has(r.id)} disabled={at || self || !!done} onChange={() => setOn((s) => { const n = new Set(s); if (!n.delete(r.id)) n.add(r.id); return n })} aria-label={r.name} /><span className="am-two am-grow"><b>{r.name}</b><em>{kindOf(r)} · {at ? 'works here already' : self ? 'names its campaigns itself: change them in the rule' : `works on ${placeWords(r)} now`}</em></span><AdsLink className="am-link am-small" href={ruleHref(r)}>Open</AdsLink><Tag tone={modeOf(r) === 'AUTO' ? 'positive' : modeOf(r) === 'OFF' ? 'neutral' : 'info'}>{modeWords(modeOf(r))}</Tag></li> })}</ul>}
        {!done && leaves.length > 0 && <Banner tone="warning" title={leaves.length === 1 ? 'This rule leaves its old place' : 'These rules leave their old place'}>{leaves.map((r) => `“${r.name}” stops on ${placeWords(r).replace(/^only /, '')}`).join(' · ')}. A rule has one place. Do you want both? Copy the rule first.</Banner>}
      </div>
    </Modal>
  )
}
