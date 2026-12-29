'use client'

/** The three makers of eBay: General, Priority with the person's words, Priority where eBay picks. One page each, one press. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ExternalLink } from 'lucide-react'
import { Banner, ProgressBar, SummaryTable } from '@/design-system/components'
import { Button, CheckboxCard } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useWhere } from '../../_frame'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { leavesWords, type Limits } from '../../_shared/leaves'
import { marketNote } from '../_makers/common'
import { isKept } from '../_makers/launch'
import { MakerShell } from '../_makers/MakerShell'
import { BuildLive, Card, DaysField, MarketField, MoneyField, NameField, Planned, StartCard, Sub, type CheckLine } from '../_makers/parts'
import { amount, bidWhy, dayWhy } from '../_makers/plans'
import { EBAY_LAUNCH, useLaunch } from '../_makers/useLaunch'
import { useMaker } from '../_makers/useMaker'
import { bestOf, currencyAt, ebayBody, ebayMade, ebayStart, ebayStops, families, fromOld, hubOf, leavesOf, MAKER_OF, marketFrom, MARKETS, nameIdea, nextDay, NO_PRIORITY, notTaken, oldDraftKey, PACKS, rateText, readyOf, sumOf, TPL, tplOf, todayOf, daysWhy, type EbayAnswer, type EbayForm, type Kind } from './ebay'
import { OneRate, Rates, Which } from './General'
import { Listings } from './Listings'
import { accountWords, clickIdea, useAccount, useDayIdea, useListings, useFits, useSeeds } from './useEbay'
import { Words } from './Words'

const HEAD: Readonly<Record<Kind, [string, string]>> = { general: ['eBay General', 'You pay a part of the price, only when the ad brings a sale.'], priority: ['eBay Priority, my keywords', 'You pay per click, for the first place in the search. You pick the words.'], smart: ['eBay Priority, eBay picks', 'You pay per click. eBay finds the searches, you set the highest price.'] }
export const GeneralMaker = () => <EbayMaker kind="general" />
export const PriorityMaker = () => <EbayMaker kind="priority" />
export const SmartMaker = () => <EbayMaker kind="smart" />

function EbayMaker({ kind }: { kind: Kind }) {
  const q = useSearchParams(), where = useWhere(), gen = kind === 'general', smart = kind === 'smart', tpl = tplOf(q.get('tpl') ?? q.get('template'), kind), [title, sub] = HEAD[kind], start = useCallback(() => ebayStart(kind, tpl), [kind, tpl])
  const m = useMaker<EbayForm>(MAKER_OF[kind], start, (f) => ({ title: f.name || title, market: f.market || null, step: !f.got.length && f.by === 'hand' ? 'Listings' : kind === 'priority' && !f.groups.some((g) => g.words.length) ? 'Words' : 'Start' })), { form: f, set } = m
  const one = where.choice.markets?.length === 1 ? marketFrom(where.choice.markets[0]) : '', first = marketFrom(q.get('market')) || one || 'IT', cur = currencyAt(f.market), units = unitsOf(cur), place = f.market ? MARKET_NAME[f.market] ?? f.market : 'this market', [note, setNote] = useState<string | null>(null), [took, setTook] = useState(false), today = todayOf()

  // A new form begins in the market of the address; what the old page kept in this browser is taken over once.
  const began = useRef(false)
  useEffect(() => {
    if (began.current || !m.ready) return
    began.current = true
    if (f.market) return
    let old: EbayForm | null = null
    if (!q.get('draft') && !tpl) try { old = fromOld(kind, localStorage.getItem(oldDraftKey(kind, first))); localStorage.removeItem(oldDraftKey(kind, first)) } catch { /* no storage: a new form */ }
    (old ? set : m.fill)(old ? { ...old, market: old.market || first } : { market: first }); setTook(!!old)
  }, [m.ready, f.market, first, kind, q, set, tpl])

  const may = usePermission('ads.campaigns.manage'), read = useListings(kind, f.market), account = useAccount(f.market), picked = useMemo(() => f.got.flatMap((id) => read.list?.find((l) => l.itemId === id) ?? []), [f.got, read.list]), rule = gen && f.by === 'rule', fits = useFits(f.market, f.rules, rule), many = read.running >= 25, [seen, setSeen] = useState(false), s = sumOf(f, picked)
  const idea = f.market ? nameIdea(kind, f, picked.map((l) => l.productName), read.name) : ''
  useEffect(() => { if (!f.ownName && idea && f.name !== idea && m.ready && f.market) m.fill({ name: idea }) }, [idea, f.ownName, f.name, f.market, m.ready, m.fill])
  const wait = !may || (!gen && f.market === 'ES') ? [] : read.state === 'notRead' && !rule ? [{ id: 'read', step: 'listings', words: 'Your listings could not be read. Read them again in “Listings”' }] : read.state === 'reading' && !rule ? [{ id: 'read', step: 'listings', words: 'One moment: Nexus is reading your listings' }] : []
  const stops = [...ebayStops(kind, f, picked, { today, account: accountWords(account.data), many, seen }).filter((x) => !(wait.length && x.id === 'listings')), ...wait], ready = readyOf(kind, f, picked, stops.length), day = Math.round((amount(f.day) ?? 0) * units), n = rule ? fits.data?.count ?? null : gen ? s.mine.length : picked.length, dayIdea = useDayIdea(f.market, f.got, !gen && f.got.length > 0), { ideas, reading, none } = useSeeds(f.market, f.got, kind === 'priority')

  const titleOf = (id: string) => read.list?.find((l) => l.itemId === id)?.title ?? null, run = useLaunch<EbayAnswer>(() => undefined), bad = run.answer ? notTaken(run.answer, titleOf) : [], made = useMemo(() => (run.answer ? ebayMade(run.answer, { name: f.name.trim(), dayCents: gen ? null : day, currency: cur }, notTaken(run.answer, () => null).length) : null), [run.answer]) // eslint-disable-line react-hooks/exhaustive-deps
  const { done } = m
  useEffect(() => { if (run.phase === 'done') done() }, [run.phase, done])
  const changeMarket = (market: string) => { setNote(marketNote(place, MARKET_NAME[market] ?? market, [picked.length > 0 && `${picked.length} ${picked.length === 1 ? 'listing' : 'listings'}`, f.groups.some((g) => g.words.length) && 'the words', f.rules.some((r) => r.kind) && 'the kinds in the rules'])); set((x) => ({ market, got: [], moves: [], rates: {}, ack: false, why: '', groups: x.groups.map((g) => ({ ...g, words: [], blocks: [] })), rules: x.rules.map((r) => ({ ...r, kind: '' })) })) }
  const [cpc, setCpc] = useState<string | null | 'asking' | 'none'>(null), askCpc = async () => { setCpc('asking'); const v = await clickIdea(f.market).catch(() => null); setCpc(v ?? 'none'); if (v) set({ click: v }) }

  const pays = rule ? (f.way === 'own' ? `${f.one || '?'}% of a sale` : `at most ${f.cap}% of a sale`) : gen ? (f.way === 'own' ? 'a rate for each' : `at most ${f.cap}% of a sale`) : `about ${money(day, cur)} a day`, l0 = s.mine[0], r0 = l0 ? readNumber(rateText(f, l0)) ?? 0 : 0, words = f.groups.reduce((a, g) => a + g.words.length, 0), blocks = f.groups.reduce((a, g) => a + g.blocks.length, 0)
  const lines = gen ? rule ? [<><b>1 campaign.</b> {n == null ? 'eBay counts which listings fit' : <><b>{n} listings</b> fit now</>}{f.join ? ', new ones join by themselves' : ', no new ones join later'}.</>, f.way === 'own' ? <>You pay <b>{f.one || '?'}%</b> of the price when one sells.</> : <>eBay sets the rate each day, never over <b>{f.cap}%</b> of the price.</>] : [<><b>1 campaign</b> with {n} {n === 1 ? 'listing' : 'listings'}.</>, ...(f.way === 'dyn' ? [<>eBay sets the rate, never over <b>{f.cap}%</b>.</>] : l0?.priceCents ? [<>A sale of {money(l0.priceCents, cur)} costs you about <b>{money(Math.round((l0.priceCents * r0) / 100), cur)}</b>.{leavesOf(l0) && ` ${leavesWords(leavesOf(l0)!)}`}</>, <>With the sales of the last 30 days: about <b>{money(s.monthCents, cur)} a month</b>.</>] : [])]
    : [<><b>1 campaign</b> with {n} {n === 1 ? 'listing' : 'listings'}.</>, smart ? <>eBay finds the searches. No click costs more than <b>{money(Math.round((amount(f.click) ?? 0) * units), cur)}</b>.</> : <>{f.groups.length} ad {f.groups.length === 1 ? 'group' : 'groups'}, {words} {words === 1 ? 'word' : 'words'}, {blocks} blocked.</>]
  const checks: CheckLine[] = [
    ...(account.state === 'ready' && !account.data!.blocked ? [{ id: 'account', ok: true, words: 'Your eBay account may run these ads.' }] : account.state === 'notRead' ? [{ id: 'account', ok: false, words: 'Nexus could not ask eBay if this account may advertise. eBay says it when you start.' }] : []),
    ...(rule ? [{ id: 'guard', ok: false, words: 'Nexus does not guard each listing here: one rate for all.' }] : gen && s.mine.length ? [s.over.length ? { id: 'over', ok: false, words: `${s.over.length} ${s.over.length === 1 ? 'rate is' : 'rates are'} over what a sale earns. ${f.why.trim() ? 'You wrote why.' : `Without a reason eBay does not get ${s.over.length === 1 ? 'this listing' : 'these listings'}.`}` } : { id: 'over', ok: true, words: 'All known rates are under what a sale earns.' }, ...(s.blind.length ? [{ id: 'blind', ok: f.ack, words: `Nexus does not know what a sale of ${s.blind.length === 1 ? '1 listing earns, so it cannot see if it loses' : `${s.blind.length} listings earns, so it cannot see if they lose`} money.` }] : [])] : !gen && picked.length ? [{ id: 'stock', ok: true, words: `${picked.length === 1 ? 'The listing has' : `All ${picked.length} listings have`} stock.` }] : []),
    ...(gen && !rule && s.stays.length ? [{ id: 'stays', ok: false, words: `${s.stays.length} ${s.stays.length === 1 ? 'listing runs' : 'listings run'} in another campaign. ${s.stays.length === 1 ? 'It stays' : 'They stay'} there.` }] : []),
    ...(many ? [{ id: 'many', ok: false, words: `${read.running} campaigns run here already. A campaign you have, with more listings, is easier to steer.` }] : []),
  ]
  const lowest = useMemo(() => (read.list ?? []).reduce<Limits | null>((a, l) => { const x = leavesOf(l); return x && (!a || x.first < a.first) ? x : a }, null), [read.list]), step = (id: string) => order.indexOf(id) + 1, order = gen ? ['name', 'which', ...(rule ? ['rate'] : ['listings', 'rates']), 'rules', 'start'] : smart ? ['name', 'listings', 'budget', 'start'] : ['name', 'listings', 'words', 'budget', 'rules', 'start']
  const best = picked.length ? families(read.list ?? []).filter((x) => { const b = bestOf(x); return b && x.list.some((l) => f.got.includes(l.itemId)) && !f.got.includes(b.itemId) }).length : 0
  const next = [f.from ? `eBay turns it on on ${new Date(`${f.from}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Until then you can change or end it.` : 'eBay looks at the ads and shows them, most often within hours.', gen ? 'A sale counts for the ad when somebody clicked it in the 30 days before.' : 'Each click costs at once. A new budget counts from the next day.', ...(rule ? ['eBay looks each day which listings fit.'] : []), ...(f.find && gen && !rule && f.way === 'own' ? ['The rate finder begins. Each step comes as a question to you.'] : []), ...(f.packs.length ? ['The rules look each morning and ask you before they change something.'] : []), 'Look again in 7 days: which listings are seen, and what they cost.']
  return (
    <MakerShell form={m} crumb={title} title={title} subtitle={sub} channel="ebay" stops={stops} run={run} made={made} names={[f.name.trim()]} note={note} onNote={() => setNote(null)}
      save="Build the campaign" onBuild={() => run.press(EBAY_LAUNCH(), ebayBody(kind, f, picked))} message={<><b>{f.name.trim() || 'No name yet'}</b>{n != null && <> · {n} {n === 1 ? 'listing' : 'listings'}</>} · {pays}</>}
      notice={took && <Banner tone="info" title="Your draft of this computer is here" onDismiss={() => setTook(false)}>Nexus keeps it with your login from now on, so you find it on every computer.</Banner>}
      after={made && <>{bad.length > 0 && <SummaryTable label="Not taken" density="roomy" stackOnPhone columns={['Part', 'Name', 'Why']} widths={['16%', '36%', '48%']} align={[undefined, 'left', 'left']} rows={bad.slice(0, 40).map((b, i) => ({ id: `${i}`, cells: [b.what, <b key="n" className="ads-any">{b.name}</b>, <span key="w" className="ads-any">{b.why}</span>] }))} />}{bad.length > 40 && <Sub>and {bad.length - 40} more</Sub>}{!made.lines.every(isKept) && <div><h4 className="ads-h">What comes next</h4><ul className="mk-list ads-sub">{next.map((x) => <li key={x}>{x}</li>)}</ul></div>}</>}
      aside={<BuildLive dayCents={gen ? null : day} currency={cur} kept={m.kept} stops={stops} seen={seen} onSeen={setSeen} dayWords={gen ? undefined : 'eBay may spend double on one day, but not more than 30.4 days’ budget in a month.'} lines={lines} checks={checks}><section><h4>Ready: {ready.score} of 100</h4><ProgressBar value={ready.score} ariaLabel="How ready it is" /><Sub>{ready.todo.length ? `To do: ${ready.todo.map((x, i) => (i ? x.charAt(0).toLowerCase() + x.slice(1) : x)).join(', ')}.` : 'Nothing to repair.'}</Sub></section></BuildLive>}
      sections={[
        { id: 'name', label: 'Name and days', content: (
          <Card step={1} done={!!f.name.trim() && !!f.market && !daysWhy(f, today)} title="Name and days" sub={f.tpl ? `Filled in from “${TPL[f.tpl].name}”. Change what you like.` : undefined}>
            <div className="ads-three"><NameField label="Campaign name" most={80} value={f.name} onChange={(name) => set({ name, ownName: true })} hint={f.ownName && idea && f.name !== idea ? <Button variant="link" inline wrap onClick={() => set({ name: idea, ownName: false })}>Use “{idea}”</Button> : 'Buyers do not see it'} />
              <MarketField shop="eBay" what="listings" value={f.market} options={MARKETS.map((c) => ({ code: c, name: MARKET_NAME[c] ?? c, why: !gen && c === 'ES' ? NO_PRIORITY : null, short: 'no Priority' }))} onChange={changeMarket} /><DaysField from={f.from} to={f.to} min={today} onFrom={(from) => set({ from })} onTo={(to) => set({ to })} error={daysWhy(f, today)} /></div>
            {f.to && <Sub>A campaign that has ended never comes back. You can copy it.</Sub>}
          </Card>) },
        ...(gen ? [{ id: 'which', label: 'Which listings', content: <Which f={f} set={set} currency={cur} fits={fits} /> }] : []),
        ...(rule ? [{ id: 'rate', label: 'Rate', content: <OneRate f={f} set={set} lowest={lowest} /> }] : [{ id: 'listings', label: 'Listings', content: (
          <Card step={step('listings')} done={picked.length > 0} title="Listings" sub={gen ? 'Find them or paste numbers. One listing can be in one General campaign only.' : 'Only listings with stock can go into a Priority campaign.'}>
            <Listings all={read.list} state={read.state} again={read.again} got={f.got} onGot={(got) => set({ got })} pay={!gen} currency={cur} />{best > 0 && <Sub>{best} {best === 1 ? 'product has' : 'products have'} a listing that sells better than the one you picked.</Sub>}
          </Card>) }]),
        ...(gen && !rule ? [{ id: 'rates', label: 'Rates', content: <Rates f={f} set={set} picked={picked} currency={cur} place={place} onCost={read.again} /> }] : []),
        ...(kind === 'priority' ? [{ id: 'words', label: 'Words', content: <Words step={step('words')} f={f} set={set} currency={cur} place={place} ideas={ideas} reading={reading} none={none} /> }] : []),
        ...(!gen ? [{ id: 'budget', label: 'Budget', content: (
          <Card step={step('budget')} done={!dayWhy(f.day, cur) && (!smart || !bidWhy(f.click, cur))} title={smart ? 'Budget and price of a click' : 'Budget'}>
            <div className="mk-setbox"><MoneyField label="Budget a day" aria="Budget a day" required currency={cur} value={f.day} onChange={(v) => set({ day: v })} error={dayWhy(f.day, cur)} />
              {dayIdea.data && <Button size="sm" onClick={() => set({ day: (dayIdea.data!.suggestedCents / units).toFixed(2) })}>Use Nexus’ idea, {money(dayIdea.data.suggestedCents, cur)}</Button>}{dayIdea.data?.ebaySuggestedCents != null && <Button size="sm" onClick={() => set({ day: (dayIdea.data!.ebaySuggestedCents! / units).toFixed(2) })}>Use eBay’s idea, {money(dayIdea.data.ebaySuggestedCents, cur)}</Button>}
              <span className="ads-sub say">{dayIdea.data ? `${money(dayIdea.data.suggestedCents, cur)} = 5% of what these listings sold in 30 days, for one day, and at least ${money(5 * units, cur)}. ` : !f.got.length ? 'Pick listings first: Nexus’ idea comes from what they sold. ' : dayIdea.state === 'reading' ? 'Reading an idea… ' : 'No idea could be read now. '}{dayIdea.data && dayIdea.data.ebaySuggestedCents == null && 'eBay gave no idea here. '}You can change the budget 15 times a day.</span></div>
            {smart && <><div className="mk-setbox"><MoneyField label="Highest price of a click" aria="Highest price of a click" required currency={cur} value={f.click} onChange={(click) => set({ click })} error={bidWhy(f.click, cur)} /><Button size="sm" heldReason={cpc === 'asking' ? 'Asking eBay…' : null} onClick={() => void askCpc()}>{cpc === 'asking' ? 'Asking eBay…' : cpc && cpc !== 'none' ? `Use eBay’s idea, ${money(Math.round(Number(cpc) * units), cur)}` : 'Ask eBay for its idea'}</Button><span className="ads-sub say">{cpc === 'none' && 'eBay gave no idea now. '}eBay picks the searches and bids by itself, up to this price.</span></div><Banner tone="warning" title="Take the real price now">You cannot change it here after the start. For another price: end this campaign and make a new one. Change it later: <Planned /></Banner></>}
          </Card>) }] : []),
        ...(PACKS[kind].length ? [{ id: 'rules', label: 'Rules', content: <Card step={step('rules')} done={f.packs.length > 0} title="Rules that come along" sub="The same rules as in Automation › eBay. They ask you first."><div className="ads-two">{PACKS[kind].map((p) => <CheckboxCard key={p.key} title={p.title} description={p.says} checked={f.packs.includes(p.key)} selected={f.packs.includes(p.key)} onChange={() => set((x) => ({ packs: x.packs.includes(p.key) ? x.packs.filter((k) => k !== p.key) : [...x.packs, p.key] }))} />)}</div></Card> }] : []),
        { id: 'start', label: 'Start', content: (
          <StartCard step={step('start')} shop="eBay" ways={kind === 'priority' ? ['low', 'full', 'day'] : ['full', 'day']} held={{ low: 'Planned. eBay keeps no bids to give back, so Nexus has to remember them first.' }} way={f.from ? 'day' : 'full'} onWay={(w) => set({ from: w === 'day' ? f.from || nextDay() : '' })} firstDay={<DaysField from={f.from} to={f.to} min={today} onFrom={(from) => set({ from })} onTo={(to) => set({ to })} error={daysWhy(f, today)} />} dayCents={gen ? null : day} currency={cur} campaigns={1}>
            <p className="ads-small ads-sub">eBay has no paused start: a new campaign runs at once, or from its first day. Start paused: <Planned /> {accountWords(account.data) && <a className="ads-link" href={`https://${hubOf(f.market)}`} target="_blank" rel="noreferrer">Open Seller Hub <ExternalLink size={12} aria-hidden /></a>}</p>
          </StartCard>) },
      ]} />
  )
}
