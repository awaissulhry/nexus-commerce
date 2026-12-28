'use client'

/** Copy what works: campaigns of one product, built again for another product or market. From → names → to → look → start. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Moon, Plus, Undo2, X } from 'lucide-react'
import { Banner, Disclosure, Field, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Tag, ToolbarButton } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { currencySymbol } from '../../_shell/adsMarkets'
import { useAdsMarketplace } from '../../_shell/MarketplaceContext'
import { count, money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { marketNote } from '../_makers/common'
import { CREATE, MakerShell } from '../_makers/MakerShell'
import { BuildLive, Card, MarketField, StartCard, Sub, type CheckLine } from '../_makers/parts'
import { signed } from '../_makers/plans'
import { PortfolioField } from '../_makers/PortfolioField'
import { ProductPicker } from '../_makers/ProductPicker'
import { useMaker } from '../_makers/useMaker'
import { useAmazonMarkets, useFirstMarket } from '../_makers/useMarkets'
import { useSets, useSources, type SavedSet } from '../_start/sets'
import { copyBody, copyStart, copyStops, groupsOf, howWhy, leftOutWords, lowBids, nameStates, needsRate, newNames, pickedOf, productWord, stopWords, warnWords, WHAT, yesRate, type CopyForm, type How, type NameState } from './copy'
import { changesOf, lookOf, setOut, verdictOf, type PlanAnswer } from './edits'
import { Look } from './Look'
import { Source } from './Source'
import { useCopyRun, usePlan, type CopySet } from './useCopy'

const NAME: Readonly<Record<NameState, { word: string; tone: 'positive' | 'warning' | 'danger' }>> = { free: { word: 'Free', tone: 'positive' }, used: { word: 'Used already', tone: 'danger' }, twice: { word: 'Twice', tone: 'danger' }, same: { word: 'Not changed', tone: 'warning' } }

/** The market has other money. Nexus fills in the last rate it has; nothing is counted with it before the yes. */
function RateBox({ f, from, to, known, onChange }: { f: CopyForm; from: string; to: string; known: PlanAnswer['money'] | null; onChange: (p: Partial<CopyForm>) => void }) {
  const mine = known?.from === from && known.to === to ? known : null, text = f.rate || (mine?.rate ? String(mine.rate) : ''), rate = readNumber(text), ok = rate != null && rate > 0, yes = ok && yesRate(f, from, to) === rate
  return (
    <Banner tone={yes ? 'info' : 'warning'} title={`${from} is not ${to}`}>
      <div className="ads-col">
        <span>The old campaigns are in {from}. Their bids and budgets need a rate, or an amount that you type above.</span>
        <Field label={`1 ${from} is`} hint={mine?.rate ? `The rate Nexus has of ${mine.asOf}: ${mine.rate}` : 'Nexus has no rate for this. Type the one you want'}><span className="mk-w230"><Input size="sm" suffix={to} inputMode="decimal" value={text} onChange={(e) => onChange({ rate: e.target.value, rateYes: null })} aria-label={`1 ${from} in ${to}`} aria-invalid={(!!text && !ok) || undefined} /></span></Field>
        <Checkbox checked={yes} disabled={!ok} onChange={(e) => onChange({ rate: text, rateYes: e.target.checked && ok ? { from, to, rate: rate! } : null })} label={ok ? `Yes, count with it: ${money(100 * unitsOf(from), from)} becomes ${money(Math.round(100 * rate! * unitsOf(to)), to)}` : 'Yes, count with it'} />
      </div>
    </Banner>
  )
}

export function CopyMaker() {
  const q = useSearchParams(), m = useMaker<CopyForm>('replicate', copyStart, (f) => ({ title: f.group ? `${f.from || '?'} → ${f.group}` : 'Copy what works', market: f.market || null, step: !f.picked.length ? 'Copy from' : !f.group ? 'What and names' : !f.products.length ? 'Copy to' : 'Look' })), { form: f, set } = m
  const { readMarkets } = useAdsMarketplace(), markets = useAmazonMarkets(), cur = markets.currency(f.market), fromCur = markets.currency(f.fromMarket), place = f.market ? markets.name(f.market) : 'this market', units = unitsOf(cur)
  useFirstMarket(markets, f.market, m.ready, (market) => m.fill({ market }))
  const asked = (q.get('market') ?? '').toUpperCase(), first = readMarkets.includes(asked) ? asked : readMarkets.includes(markets.first) ? markets.first : readMarkets[0] ?? ''
  useEffect(() => { if (m.ready && first && !f.fromMarket) m.fill({ fromMarket: first }) }, [m.ready, m.fill, first, f.fromMarket])

  const tree = useSources(f.fromMarket), other = useSources(f.market && f.market !== f.fromMarket ? f.market : ''), sets = useSets(f.fromMarket), sum = useMemo(() => pickedOf(tree.data, f.picked), [tree.data, f.picked]), names = useMemo(() => sum.campaigns.map((c) => c.name), [sum])
  const live = useMemo(() => new Set(((f.market === f.fromMarket ? tree.data : other.data)?.portfolios ?? []).flatMap((p) => p.campaigns.map((c) => c.name.trim().toLowerCase()))), [f.market, f.fromMarket, tree.data, other.data]), guess = productWord(names)
  /** Another source: what was changed and decided was for the old one. The word follows the names until the person writes it. */
  const pick = useCallback((picked: string[], setId: string | null = null, word?: string) => set((x) => { const w = word ?? productWord(pickedOf(tree.data, picked).campaigns.map((c) => c.name)).word; return { picked, setId, edits: {}, decided: {}, ...(x.ownFrom && word === undefined ? {} : { from: w, ownFrom: false }) } }), [set, tree.data])
  const useSet = useCallback((s: SavedSet) => pick(groupsOf(tree.data, s.sourceCampaignIds), s.id, s.productToken), [pick, tree.data])

  // "Copy" of the Ad Manager and "Use it" of a set open this page with their campaigns picked.
  const came = useRef(false), [gone, setGone] = useState<string | null>(null), [notAll, setNotAll] = useState<string | null>(null)
  useEffect(() => {
    if (came.current || !m.ready || !tree.data || (q.get('set') && !sets.items)) return
    came.current = true
    if (q.get('draft')) return
    const ids = (q.get('campaigns') ?? '').split(',').map((s) => s.trim()).filter(Boolean), s = sets.items?.find((x) => x.id === q.get('set'))
    if (s) useSet(s); else if (ids.length) pick(groupsOf(tree.data, ids))
    if ((s && !groupsOf(tree.data, s.sourceCampaignIds).length) || (!s && q.get('set')) || (ids.length && !groupsOf(tree.data, ids).length)) setGone(leftOutWords(tree.data, s?.sourceCampaignIds ?? ids) ?? 'The campaigns that should be copied are not in this market any more. Pick others below.')
    else { const out = leftOutWords(tree.data, s?.sourceCampaignIds ?? ids); if (out) setNotAll(out) }
  }, [m.ready, tree.data, sets.items, q, pick, useSet])

  const own = copyStops(f, sum, cur, f.fromMarket && fromCur), noPlan = own.some((s) => ['source', 'words', 'market', 'bids', 'days', 'most'].includes(s.id)), body = copyBody(f, sum, fromCur, cur), plan = usePlan(noPlan ? null : body), verdict = verdictOf(plan.answer), total = verdict?.totals ?? null, dayNow = total?.dailyBudgetTotal ?? 0, day = Math.round(dayNow * units), most = readNumber(f.most)
  const server = verdict && !plan.asking ? verdict.blockers.map((b) => stopWords(b, f, dayNow, cur)) : [], over = server.find((s) => s.id === 'over'), stops = [...own, ...server.filter((s) => !own.some((o) => o.id === s.id)), ...(plan.bad ? [{ id: 'plan', words: `Nexus could not plan the copy: ${plan.bad}` }] : [])]
  const look = useMemo(() => (plan.answer ? lookOf(plan.answer, f.edits, f.decided) : null), [plan.answer, f.edits, f.decided]), changes = plan.answer ? changesOf(plan.answer.plan, f.edits, cur) : [], low = look && f.bids.mode === 'copy' && f.what.bids ? lowBids(look.lines, cur) : 0
  const naming = look ? look.campaigns.filter((c) => !c.out).map((c) => ({ id: c.id, from: c.from, to: c.name })) : newNames(names, f).map((to, i) => ({ id: `${i}`, from: names[i]!, to })), states = nameStates(naming, live), same = states.filter((s) => s === 'same').length
  const run = useCopyRun(), done = run.answer, set_: CopySet | null = f.keepSet ? { name: f.setName.trim(), campaignIds: sum.campaigns.map((c) => c.id), adGroupIds: sum.groups, marketplace: f.fromMarket, productToken: f.from.trim() } : null
  const { done: clear } = m
  useEffect(() => { if (run.phase === 'done' && done?.made.lines.length && done.made.lines.every((l) => l.state === 'arrived' || l.state === 'part')) clear() }, [run.phase, done, clear])
  const [note, setNote] = useState<string | null>(null), [seen, setSeen] = useState(false), [setSays, setSetSays] = useState<string | null>(null), n = total?.campaigns ?? sum.campaigns.length

  const changeMarket = (market: string) => { setNote(marketNote(place, markets.name(market), [f.products.length > 0 && `${f.products.length} ${f.products.length === 1 ? 'product' : 'products'}`, !!f.portfolio && 'the portfolio'])); markets.remember(market); set({ market, products: [], portfolio: '' }) }
  const notes: CheckLine[] = [
    ...(total && !stops.length ? [{ id: 'names', ok: true, words: `All ${n} names are free.` }, { id: 'limit', ok: true, words: most == null ? 'No limit a day.' : `Under your limit of ${money(Math.round(most * units), cur)} a day.` }] : []),
    ...(verdict?.warnings ?? []).flatMap((w): CheckLine[] => { const x = warnWords(w, place); return x ? [{ id: x.id, ok: false, words: <>{x.words}{x.to === 'before' && <> <AdsLink className="ads-link" href={`${CREATE}?tab=before`} target="_blank">See it in “Started before”</AdsLink></>}</> }] : [] }),
    ...(plan.answer?.otherBidding?.length ? [{ id: 'bidding', ok: false, words: `${plan.answer.otherBidding.length} of the old campaigns ${plan.answer.otherBidding.length === 1 ? 'does' : 'do'} not bid “down only”. The copies do.` }] : []),
    ...(low ? [{ id: 'low', ok: false, words: `${low} ${low === 1 ? 'bid is' : 'bids are'} at the lowest now, and ${low === 1 ? 'is' : 'are'} copied like that.` }] : []),
    ...(needsRate(f, f.fromMarket && fromCur, f.market && cur) && yesRate(f, fromCur, cur) ? [{ id: 'money', ok: true, words: `Bids and budgets are counted with your rate: 1 ${fromCur} is ${yesRate(f, fromCur, cur)} ${cur}.` }] : []),
    ...(same && !stops.length ? [{ id: 'same', ok: false, words: `${same} ${same === 1 ? 'name has' : 'names have'} no new word.` }] : []),
  ]
  const kept = verdict?.excluded, left = [...WHAT.filter((w) => !f.what[w.key]).map((w) => `${w.label}: you left them out.`), ...(kept ? ([[kept.keywords, 'words'], [kept.negatives, 'blocked words'], [kept.productTargets, 'products aimed at'], [kept.autoClauses, 'automatic groups']] as const).filter(([k]) => k > 0).map(([k, w]) => `${count(k)} ${w} of the old campaigns.`) : []), 'The numbers and the history of the old campaigns.', 'Rules and hourly plans. Add them after the start.', 'The cap of the portfolio, and special days.']
  const how = (what: 'bids' | 'days', label: string, first_: string) => { const h = f[what], put = (p: Partial<How>) => set({ [what]: { ...h, ...p } } as Partial<CopyForm>), bad = howWhy(h, what === 'bids' ? 'bid' : 'day', cur); return <><Field label={label}><SegmentedControl size="sm" ariaLabel={label} value={h.mode} onChange={(mode) => put({ mode: mode as How['mode'], value: '' })} options={[{ value: 'copy', label: first_ }, { value: 'scale', label: 'By %' }, { value: 'fixed', label: 'One for all' }]} /></Field>{h.mode !== 'copy' && <Field label={h.mode === 'scale' ? `${label} by` : label === 'Bids' ? 'Bid' : 'Budget'} error={h.value.trim() ? bad ?? undefined : undefined}><span className="mk-w120"><Input size="sm" inputMode="decimal" prefix={h.mode === 'fixed' ? currencySymbol(cur) : undefined} suffix={h.mode === 'scale' ? '%' : undefined} placeholder={h.mode === 'scale' ? '-20' : undefined} value={h.value} onChange={(e) => put({ value: e.target.value })} aria-label={h.mode === 'scale' ? `${label} by how much` : label} aria-invalid={bad ? true : undefined} /></span></Field>}</> }
  const swap = (i: number, p: { from?: string; to?: string }) => set((x) => ({ more: x.more.map((r, j) => (j === i ? { ...r, ...p } : r)) })), round = Math.ceil(dayNow / 10) * 10
  return (
    <MakerShell form={m} crumb="Copy what works" title="Copy what works" subtitle="Take campaigns of one product and build them again for another product or market." channel="amazon" stops={stops} checking={plan.asking} run={run} made={done?.made ?? null} names={(verdict?.campaigns ?? []).map((c) => c.name)}
      save={`Build ${n} ${n === 1 ? 'copy' : 'copies'}`} onBuild={() => { setSetSays(null); run.start({ ...body, launchMode: f.startAt === 'full' ? 'live' : 'floor', dryRun: false }, set_) }} note={note} onNote={() => setNote(null)}
      onPart={(ok) => set((x) => ({ edits: setOut(x.edits, 'removedCampaigns', (look?.campaigns ?? []).filter((c) => ok.has(c.name)).map((c) => c.id), true) }))}
      notice={gone ? <Banner tone="warning" title="Nothing was picked" onDismiss={() => setGone(null)}>{gone}</Banner> : notAll && <Banner tone="warning" title="Not everything is copied" onDismiss={() => setNotAll(null)}>{notAll}</Banner>}
      message={<>{f.from || f.group ? <><b>{f.from || '…'}</b> → <b>{f.group || '…'}</b></> : <b>Nothing picked yet</b>} · {n} {n === 1 ? 'campaign' : 'campaigns'}{total && <> · about {money(day, cur)} a day</>}</>}
      after={done && <>{done.other && <Banner tone="info" title="A copy of this product was running already">Nexus did not begin a second one. This is what the first one built.</Banner>}{done.set === 'kept' || setSays === 'kept' ? <p className="ads-sub">Kept as the set “{f.setName}”.</p> : done.set && set_ && <Banner tone="warning" title="The set was not kept" action={<Button size="sm" onClick={() => void run.keepSet(set_).then((why) => setSetSays(why ?? 'kept'))}>Try again</Button>}>{setSays ?? done.set}. The campaigns are not touched by that.</Banner>}</>}
      aside={<BuildLive dayCents={day} currency={cur} kept={m.kept} stops={stops} checking={plan.asking} seen={seen} onSeen={setSeen} dayWords={f.startAt === 'low' ? `At the start almost nothing: every bid is ${money(Math.round(0.02 * units), cur)} until you raise it. On one day Amazon may spend up to 25% more.` : undefined}
        lines={[total ? <><b>{n} {n === 1 ? 'campaign' : 'campaigns'}</b>, {count(total.adGroups)} ad groups, {count(total.positives)} words and {f.what.negatives ? `${count(total.negatives)} blocked words` : 'no blocked words'}, for {f.group} in {place}.</> : <>Pick what to copy, and say which word becomes which.</>, ...(f.from && f.group ? [<>“{f.from}” becomes “{f.group}” in every name and word.{f.days.mode === 'scale' && signed(f.days.value) ? ` Budgets are ${Math.abs(signed(f.days.value)!)}% ${signed(f.days.value)! < 0 ? 'lower' : 'higher'}.` : ''}</>] : []), <>Bids: <b>down only</b>, in every copy.</>]} checks={notes} />}
      sections={[
        { id: 'from', label: 'From', content: <Source market={f.fromMarket} markets={readMarkets} onMarket={(fromMarket) => set({ fromMarket, picked: [], setId: null, edits: {}, decided: {}, ...(f.ownFrom ? {} : { from: '' }) })} tree={tree} picked={f.picked} onPicked={(ids) => pick(ids)} sets={sets} onSet={useSet} sum={sum} orphans={plan.answer?.source.orphanedInSource ?? 0} low={low} currency={fromCur} /> },
        { id: 'what', label: 'What and names', content: (
          <Card step={2} done={!!f.from.trim() && !!f.group.trim() && !states.some((s) => s === 'used' || s === 'twice')} title="What to copy, and the new names">
            <div className="ads-row">{WHAT.map((w) => <Checkbox key={w.key} checked={f.what[w.key]} onChange={(e) => set((x) => ({ what: { ...x.what, [w.key]: e.target.checked } }))} label={w.label} />)}</div>
            {!f.what.negatives && <Banner tone="warning" title="Without the blocked words the copies are wider than the old ones">They pay for searches that the old campaigns keep away from.</Banner>}
            {!f.what.autoClauses && <Banner tone="warning" title="Without the automatic groups an automatic campaign aims at nothing">It is built, but it can never show.</Banner>}
            <div className="mk-swap"><Field label="This word" required><Input value={f.from} onChange={(e) => set({ from: e.target.value, ownFrom: true })} /></Field><Field label="Becomes" required><Input value={f.group} onChange={(e) => set({ group: e.target.value })} /></Field><Field label="Put in front"><Input placeholder="Q1-" value={f.front} onChange={(e) => set({ front: e.target.value })} /></Field><Field label="Put behind"><Input placeholder="-v2" value={f.behind} onChange={(e) => set({ behind: e.target.value })} /></Field></div>
            {f.more.map((r, i) => <div key={i} className="mk-swap"><Field label="And this word"><Input value={r.from} onChange={(e) => swap(i, { from: e.target.value })} /></Field><Field label="Becomes"><Input value={r.to} onChange={(e) => swap(i, { to: e.target.value })} /></Field><span><ToolbarButton size="sm" icon={<X size={14} />} label="Take this pair away" onClick={() => set((x) => ({ more: x.more.filter((_, j) => j !== i) }))} /></span></div>)}
            <div className="ads-row"><Button size="sm" onClick={() => set((x) => ({ more: [...x.more, { from: '', to: '' }] }))}><Plus size={13} aria-hidden /> Replace another word</Button>{guess.word && guess.word.toLowerCase() !== f.from.trim().toLowerCase() && <Button size="sm" variant="tonal" onClick={() => set({ from: guess.word, ownFrom: false })}>Use “{guess.word}”: it is in {guess.in === names.length ? `all ${names.length}` : `${guess.in} of ${names.length}`} names</Button>}</div>
            {naming.length > 0 && <SummaryTable label="New names" density="roomy" stackOnPhone columns={['Old name', 'New name', '']} widths={['41%', '41%', '18%']} align={[undefined, 'left', 'right']} rows={naming.slice(0, 40).map((x, i) => ({ id: x.id, cells: [<span key="o" className="ads-sub ads-any">{x.from}</span>, <b key="n" className="ads-any">{x.to}</b>, <Tag key="t" tone={NAME[states[i]!].tone}>{NAME[states[i]!].word}</Tag>] }))} />}
            {naming.length > 40 && <Sub>and {naming.length - 40} more. All of them are in “Look”.</Sub>}
          </Card>) },
        { id: 'to', label: 'To', content: (
          <Card step={3} done={!!f.market && f.products.length > 0} title="Copy to" sub="Bids and budgets can follow the old ones, or be new.">
            <div className="ads-two"><MarketField shop="Amazon" what="products" value={f.market} options={markets.options} state={markets.state === 'ready' ? undefined : markets.state} onChange={changeMarket} /><PortfolioField market={f.market} value={f.portfolio} onChange={(portfolio) => set({ portfolio })} idea={f.group} /></div>
            <div className="mk-setbox">{how('bids', 'Bids', 'As they are')}{how('days', 'Budgets', 'The same')}<Field label="Refuse over" error={over ? `Now ${money(day, cur)}` : undefined}><span className="mk-w230"><Input size="sm" prefix={currencySymbol(cur)} suffix="a day" inputMode="decimal" value={f.most} placeholder="No limit" onChange={(e) => set({ most: e.target.value })} aria-label="Refuse over" /></span></Field></div>
            {needsRate(f, f.fromMarket && fromCur, f.market && cur) && <RateBox f={f} from={fromCur} to={cur} known={plan.answer?.money ?? null} onChange={set} />}
            <ProductPicker market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} height={200} />
          </Card>) },
        { id: 'look', label: 'Look', content: look && total ? <Look step={4} look={look} totals={total} products={f.products} currency={cur} asking={plan.asking} onChange={(c) => set((x) => c({ edits: x.edits, decided: x.decided }))} />
          : <Card step={4} title="Look at every line" sub="First the campaigns, then every line in them."><div className="ads-row"><Sub>{plan.asking ? 'Nexus plans the copy…' : plan.bad ? `Nexus could not plan it: ${plan.bad}` : `${own[0]?.words ?? 'Pick what to copy'}. Then you see every line here.`}</Sub>{plan.bad && <Button size="sm" onClick={plan.again}>Try again</Button>}</div></Card> },
        { id: 'start', label: 'Start', content: (
          <StartCard step={5} shop="Amazon" ways={['low', 'full']} way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={n}>
            {over && <Banner tone="danger" title={over.words} action={<span className="ads-row tight"><Button size="sm" onClick={() => set({ most: String(round) })}>Raise it to {money(round * units, cur, true)}</Button><Button size="sm" onClick={() => set({ most: '' })}>No limit</Button></span>}>You said so in “Copy to”. Change the limit, or lower the budgets.</Banner>}
            <div className="ads-row"><Checkbox checked={f.keepSet} onChange={(e) => set((x) => ({ keepSet: e.target.checked, setName: x.setName || `${x.from || 'My'} set` }))} label="Keep this as a set, to use it again" />{f.keepSet && <span className="mk-w230"><Input size="sm" value={f.setName} onChange={(e) => set({ setName: e.target.value })} aria-label="Name of the set" aria-invalid={!f.setName.trim() || undefined} /></span>}</div>
            <div className="ads-two"><Disclosure summary={`What is not copied (${left.length})`}><ul className="mk-list ads-sub">{left.map((l) => <li key={l}>{l}</li>)}</ul></Disclosure>
              <Disclosure summary={`What you changed (${changes.length})`}><div className="ads-col">{changes.length ? <>{changes.slice(0, 60).map((c) => <span key={c.key} className="ads-row tight ads-nowrap"><span className="ads-grow ads-sub ads-any">{c.says}</span><Button size="xs" onClick={() => set((x) => ({ edits: c.undo(x.edits) }))}><Undo2 size={11} aria-hidden /> Take back</Button></span>)}{changes.length > 60 && <Sub>and {changes.length - 60} more</Sub>}<span><Button size="sm" onClick={() => set({ edits: {}, decided: {} })}>Take back everything</Button></span></> : <Sub>Nothing yet.</Sub>}</div></Disclosure></div>
            {f.startAt === 'low' && <Sub><span className="mk-lv"><Moon size={13} aria-hidden /> The bids you see above are kept. They come back when you press “Raise the bids”.</span></Sub>}
          </StartCard>) },
      ]} />
  )
}
