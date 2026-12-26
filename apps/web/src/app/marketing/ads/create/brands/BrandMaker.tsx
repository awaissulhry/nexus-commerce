'use client'

/** Sponsored Brands and Sponsored Display: two pages of one kind, because Amazon takes both piece by piece. */
import { useId, useState, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Banner, Disclosure, Field, JobProgress, Listbox, Modal, SummaryTable, Thumbnail } from '@/design-system/components'
import { Button, CheckboxCard, Input, RadioCard, Tag, Textarea } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { NotRead } from '../../_parts/states'
import { money, unitsOf } from '../../campaigns/_manager/format'
import { useRead } from '../_makers/api'
import { goodLines, ProductsCard, warnings } from '../_makers/common'
import type { Made } from '../_makers/launch'
import { BuildingWindow, HalfWindow, Parts, StartWindow } from '../_makers/LaunchWindow'
import { CREATE, MakerShell } from '../_makers/MakerShell'
import { BuildLive, Card, DaysField, MarketField, MoneyField, NameField, Planned, StartCard, Sub, type CheckLine } from '../_makers/parts'
import { amount, bidWhy, dayWhy } from '../_makers/plans'
import { NoPortfolio } from '../_makers/PortfolioField'
import type { MakerForm } from '../_makers/useMaker'
import { useSp } from '../_makers/useSp'
import { useIdeas, WordsPanel } from '../_makers/WordsPanel'
import { asinsIn, BANNER, brandStart, brandStops, campaignBody, claimIn, LOOKED, partNames, usable, type BannerKind, type BrandForm, type BrandTemplate } from './chain'
import { createUrl, useBrand, type BrandRun } from './useBrand'
import { Swap } from '../../_parts/Swap'

type SetForm = MakerForm<BrandForm>['set']
export const BrandsMaker = () => <BrandMaker display={false} />
export const DisplayMaker = () => <BrandMaker display />

function BrandMaker({ display }: { display: boolean }) {
  const router = useRouter(), title = display ? 'Sponsored Display' : 'Sponsored Brands', [back, setBack] = useState(false), [hidden, setHidden] = useState(false)
  const [market, setMarket] = useState(''), look = useRead<{ template: BrandTemplate | null }>(!display && market ? `sb-template?marketplace=${encodeURIComponent(market)}` : null)
  const read = look.state === 'ready' ? look.data?.template ?? null : undefined, template = read && usable(read) ? read : null, known = read === undefined ? undefined : template
  const sp = useSp<BrandForm>({
    maker: display ? 'sponsored-display' : 'sponsored-brands', start: brandStart, url: createUrl(), body: (f) => campaignBody(f, display, template), begun: (f) => !!f.made,
    stops: (f, c) => [...brandStops(f, c, display, known), ...(!display && f.market && known === undefined ? [{ id: 'brand', step: 'banner', words: look.state === 'notRead' ? 'Your brand could not be read. Read it again in “Your banner”' : 'One moment: Nexus is reading your brand' }] : [])],
    numbers: (_f, n) => ({ ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { day: n.day } : {}) }), dayCents: (f, c) => Math.round((amount(f.day) ?? 0) * unitsOf(c)),
    about: (f) => ({ title: f.group || title, step: f.made ? 'Half made: finish it' : !f.group || !f.products.length ? 'Campaign and products' : display ? 'Who sees it' : !f.text ? 'Banner' : 'Words' }),
  })
  const { f, set, currency: cur, place } = sp, day = Math.round((amount(f.day) ?? 0) * unitsOf(cur)), run = useBrand(display, (made) => set({ made })), { ideas, reading } = useIdeas(display ? '' : f.market, f.products, cur), names = partNames(display), name = f.made?.name ?? f.group.trim()
  if (market !== f.market) setMarket(f.market)

  const bad = run.parts.flatMap((p) => (p.why ? [`${p.part}: ${p.why}`] : [])), made: Made | null = f.made && { name: f.made.name, startId: f.made.startId, startAt: f.made.on ? 'full' : 'paused', dayCents: day, currency: cur, readBack: run.back, ids: [f.made.campaignId], lines: [{ key: f.made.campaignId, name: f.made.name, channel: 'amazon', state: run.phase === 'done' && !bad.length ? 'arrived' : 'part', says: bad.join('; ') }] }
  const build = (past = false) => { setHidden(false); run.press(f, template, past) }, before = () => router.push(`${CREATE}?tab=before`)
  const windows = <>
    {(run.phase === 'building' || run.phase === 'lost') && !hidden && (run.phase === 'lost' ? <BuildingWindow campaigns={1} names={names} progress={null} lost shop="Amazon" onAgain={run.again} onClose={() => setHidden(true)} /> : <PiecesWindow run={run} names={names} name={name} onClose={() => setHidden(true)} />)}
    {run.phase === 'half' && !back && <HalfWindow name={name} parts={run.parts} on={!!f.made?.on} shop="Amazon" archiveHeld={f.made ? null : 'Nothing is at Amazon'} onArchive={() => setBack(true)} onClose={() => { run.close(); if (f.made) before() }}
      finish={run.limits ? <Button variant="primary" onClick={() => { run.close(); build(true) }}>Send anyway</Button> : <Button variant="primary" onClick={run.close}><Swap now={f.made ? 'Finish it…' : 'Back to the page'} all={['Finish it…', 'Back to the page']} /></Button>} />}
    {made && (run.phase === 'done' || back) && <StartWindow fresh={run.phase === 'done'} view={back ? 'back' : 'receipt'} made={made} channel="amazon" onChanged={() => { if (back) set({ made: null }) }} onClose={() => { if (run.phase === 'done') { sp.m.done(); before() } run.close(); setBack(false) }}>{bad.length > 0 && <Parts parts={run.parts} shop="Amazon" />}{bad.length > 0 && run.limits && <Banner tone="warning" title="Some go past your own limits" action={<Button size="sm" onClick={() => { run.close(); build(true) }}>Send them anyway</Button>}>They were not sent.</Banner>}</StartWindow>}
  </>
  const kind = BANNER[f.kind], over = f.products.length - kind.most, claim = claimIn(f.text), rivals = asinsIn(f.rivals)
  const notes: CheckLine[] = display ? [] : [...(over > 0 ? [{ id: 'over', ok: false, words: `${over} of your ${f.products.length} products do not fit into this kind of banner.` }] : []), ...(claim ? [{ id: 'claim', ok: false, words: <>Amazon often refuses a banner with “{claim}”, because nobody can prove it. If it does, the campaign stays half made.</> }] : [])]
  const start = <StartCard step={display ? 4 : 5} shop="Amazon" brand ways={['paused', 'full']} way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={1} held={f.made ? { paused: 'It is there already', full: 'Start it after it is whole' } : undefined} />
  return (
    <MakerShell form={sp.m} crumb={title} title={title} subtitle={display ? 'On product pages, or for people who already looked at your product.' : 'A banner with your logo and your products, over the search results.'} channel="amazon"
      stops={sp.stops} checking={sp.checking} run={{ phase: run.phase === 'half' ? 'idle' : run.phase, progress: null, answer: null, words: null, sure: true, press: () => undefined, again: () => { setHidden(false); run.again() }, close: run.close }} made={null} names={names} windows={windows}
      save={f.made ? 'Finish it' : 'Build the campaign'} onBuild={() => build()} note={sp.note} onNote={sp.clearNote} message={<><b>{name || 'No name yet'}</b> · about {money(day, cur)} a day when it runs</>}
      notice={f.made && run.phase === 'idle' && <Banner tone="warning" title="This campaign is half made">What is at Amazon stays{f.made.on ? '' : ', paused'}. “Finish it” makes only what is missing.</Banner>}
      aside={<BuildLive dayCents={day} currency={cur} kept={sp.m.kept} stops={sp.stops} checking={sp.checking} seen={sp.seen} onSeen={sp.setSeen} dayWords={f.startAt === 'full' ? undefined : 'It is built paused. It costs nothing until you start it.'}
        lines={display ? [<><b>1 campaign</b> {f.who === 'people' ? <>for people who looked at your products in the last {f.days} days.</> : f.guard && rivals.asins.length ? <>that keeps rivals off your own product pages, and shows you on {rivals.asins.length} pages of others.</> : f.guard ? 'that keeps rivals off your own product pages.' : <>that shows you on {rivals.asins.length} pages of others.</>}</>, <>{f.products.length} {f.products.length === 1 ? 'product' : 'products'}.</>] : [<><b>1 banner</b> with your logo, one line of text and {Math.min(f.products.length, kind.most)} products.</>, <>{f.words.length} {f.words.length === 1 ? 'word' : 'words'}.</>]}
        checks={[...goodLines(sp.checks, 'The name is free.', ...(display || !template ? [] : [`The brand name is there: ${template.brandName}.`, template.landingUrl ? 'The link goes to the page of your old banner.' : 'The link opens a list of these products.'])), ...notes, ...warnings(sp.checks)]} />}
      sections={[
        { id: 'who', label: 'Campaign', content: (
          <Card step={1} done={!!f.group.trim() && !!f.market} title="Campaign">
            {f.made ? <><div className="ads-three"><Fixed label="Campaign name">{f.made.name}</Fixed><Fixed label="Market">{place}</Fixed><Fixed label="Budget a day">{money(day, cur)}</Fixed></div><Sub>It is at Amazon already. Change these three in the Ad Manager.</Sub></> : <>
              <div className="ads-three"><NameField label="Campaign name" value={f.group} onChange={(group) => set({ group })} /><MarketField shop="Amazon" what="products" value={f.market} options={sp.markets.options} state={sp.markets.state === 'ready' ? undefined : sp.markets.state} onChange={sp.changeMarket} /><NoPortfolio /></div>
              <div className="ads-three"><MoneyField size="md" label="Budget a day" aria="Budget a day" required currency={cur} value={f.day} onChange={(d) => set({ day: d })} error={dayWhy(f.day, cur)} /><MoneyField size="md" label="Start bid" aria="Start bid" required currency={cur} value={f.bid} onChange={(bid) => set({ bid })} error={bidWhy(f.bid, cur)} hint={sp.number?.own != null ? `Your middle price of a click in ${place} is ${money(Math.round(sp.number.own * unitsOf(cur)), cur)}` : undefined} /><DaysField from="" to="" min="" onFrom={() => undefined} onTo={() => undefined} planned="It starts today and never ends" /></div></>}
          </Card>) },
        { id: 'products', label: 'Products', content: <ProductsCard step={2} market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} most={display ? undefined : { n: kind.most, words: 'not in this banner' }} sub={display ? undefined : `The banner takes ${kind.least} to ${kind.most} products, in this order. What Amazon refuses now is left out.`} /> },
        ...(display ? [{ id: 'aim', label: 'Who sees it', content: <SeesIt f={f} set={set} /> }] : [
          { id: 'banner', label: 'Banner', content: <BannerCard f={f} set={set} place={place} template={known} state={look.state} again={look.again} /> },
          { id: 'words', label: 'Words', content: <Card step={4} done={f.words.length > 0} title="Words"><WordsPanel value={f.words} onChange={(words) => set({ words })} ideas={ideas} reading={reading} bid={f.bid} currency={cur} /><Disclosure summary={<span className="mk-lv">Blocked words <Planned /></span>}><Sub>Nexus cannot send blocked words for a banner yet. Add them in Amazon after the start.</Sub></Disclosure></Card> },
        ]),
        { id: 'start', label: 'Start', content: <div className="ads-col ads-gap">{start}<Letters held={sp.stops.length ? 'Repair the red lines first' : f.made ? 'It is at Amazon already' : null} body={campaignBody(f, display, template)} /></div> },
      ]} />
  )
}
const Fixed = ({ label, children }: { label: string; children: ReactNode }) => <Field label={label}><span className="ads-any">{children}</span></Field>

// ── the banner ───────────────────────────────────────────────────────────────

const pageWords = (t: BrandTemplate): ReactNode => { const url = t.landingUrl; return !url ? 'A list of these products' : <a className="ads-link" href={`https://${url.replace(/^https?:\/\//, '')}`} target="_blank" rel="noreferrer">{/\/stores?\//.test(url) ? 'Your shop page at Amazon' : url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)} <ExternalLink size={12} aria-hidden /></a> }
function BannerCard({ f, set, place, template: t, state, again }: { f: BrandForm; set: SetForm; place: string; template: BrandTemplate | null | undefined; state: 'reading' | 'ready' | 'notRead'; again: () => void }) {
  const name = useId(), kind = BANNER[f.kind], letters = f.text.trim().length, there = !!f.made?.adId
  const err = !letters ? 'The banner needs a text' : letters > kind.letters ? `${letters - kind.letters} letters too many` : undefined
  const pick = (k: BannerKind) => <RadioCard name={name} checked={f.kind === k} selected={f.kind === k} disabled={there} onChange={() => set({ kind: k })} title={BANNER[k].title} description={BANNER[k].says} />
  return (
    <Card step={3} done={!err && !!t} title="Your banner" sub={there ? 'It is at Amazon already.' : 'So buyers see it.'}>
      <div className="ads-three">{pick('manualCollection')}<RadioCard name={name} checked={false} disabled title={<span className="mk-lv">Video <Planned /></span>} description="A short film of one product." />{pick('productCollection')}</div>
      {!f.market ? <Sub>Pick a market first.</Sub> : state === 'notRead' ? <NotRead what="Your brand" onRetry={again}>Nexus takes it from a banner you have at Amazon.</NotRead> : t === undefined ? <Sub>Reading your brand at Amazon…</Sub>
        : t === null ? <Banner tone="danger" title={`No banner can be made in ${place} yet`} action={<Button size="sm" asChild><a href="https://advertising.amazon.com/" target="_blank" rel="noreferrer">Open Amazon <ExternalLink size={13} aria-hidden /></a></Button>}>Nexus takes the logo and the page from a banner you have in the same market. There is none in {place}. Make the first one at Amazon, then come back.</Banner>
        : <>
          {f.products.length > kind.most && <Banner tone="warning" title={`Only the first ${kind.most} products go into this banner`}>You picked {f.products.length}. The other {f.products.length - kind.most} are not shown.{f.kind === 'productCollection' && ' “Products I pick” takes up to 10.'}</Banner>}
          <div className="mk-banner"><span className="logo" aria-hidden>{t.brandName.slice(0, 1).toUpperCase()}</span><span className="t"><b>{f.text.trim() || '…'}</b><em>Shop {t.brandName}</em></span>{f.products.slice(0, 3).map((p) => <span key={p.id} className="pic"><Thumbnail src={p.imageUrl} alt="" size="lg" /></span>)}</div>
          <Field label="Text" required error={err} hint={err ? undefined : `${letters} of ${kind.letters} letters`}><Input value={f.text} disabled={there} onChange={(e) => set({ text: e.target.value })} /></Field>
          <div>
            <div className="mk-setrow"><div className="n"><b>Logo and brand</b><em className="ads-any">Taken from “{t.sourceCampaign}”</em></div><div className="v"><span className="mk-lv"><span className="mk-logo" aria-hidden>{t.brandName.slice(0, 1).toUpperCase()}</span> {t.brandName}</span><Planned /><span className="ads-sub">A logo of your choice</span></div></div>
            <div className="mk-setrow"><div className="n"><b>A click opens</b><em>Taken from the same banner</em></div><div className="v"><span className="ads-any">{pageWords(t)}</span><Planned /><span className="ads-sub">Another page</span></div></div>
          </div></>}
    </Card>
  )
}

// ── who sees it ──────────────────────────────────────────────────────────────

function SeesIt({ f, set }: { f: BrandForm; set: SetForm }) {
  const name = useId(), pages = f.who === 'pages', found = asinsIn(f.rivals), there = !!f.made
  return (
    <Card step={3} done={!pages || f.guard || found.asins.length > 0} title="Who sees it?">
      <div className="ads-two"><RadioCard name={name} checked={pages} selected={pages} disabled={there && !pages} onChange={() => set({ who: 'pages' })} title="People on product pages" description="You pick the pages of products." /><RadioCard name={name} checked={!pages} selected={!pages} disabled={there && pages} onChange={() => set({ who: 'people' })} title="People who looked before" description="They saw your product in the last days, and did not buy." /></div>
      {there && <Sub>The campaign is at Amazon for {pages ? 'product pages' : 'people who looked'}. That cannot change any more.</Sub>}
      {pages ? <>
        <CheckboxCard variant="row" title="Guard my own pages" description="Your ads on your own product pages. Rivals cannot stand there." checked={f.guard} selected={f.guard} onChange={() => set((x) => ({ guard: !x.guard }))} />
        <Field label="Pages of these products" hint={found.lost.length ? undefined : found.asins.length ? `${found.asins.length} product numbers` : 'One product number (ASIN) on each line'} error={found.lost.length ? `No product number in: ${found.lost.slice(0, 3).join(', ')}${found.lost.length > 3 ? ` and ${found.lost.length - 3} more` : ''}. A number begins with B0` : undefined}><Textarea rows={3} value={f.rivals} onChange={(e) => set({ rivals: e.target.value })} /></Field>
      </> : <Field label="Looked at it in the last"><Listbox width={180} ariaLabel="Looked at it in the last" value={String(f.days)} onChange={(d) => set({ days: Number(d) })} options={LOOKED.map((d) => ({ value: String(d), label: `${d} days` }))} /></Field>}
    </Card>
  )
}

// ── what goes to Amazon ──────────────────────────────────────────────────────

/** Nothing is made by this: the server writes the letters and sends none. */
function Letters({ body, held }: { body: object; held: string | null }) {
  const now = JSON.stringify(body), [got, setGot] = useState<{ of: string; text: string } | null>(null), [busy, setBusy] = useState(false)
  const show = async () => {
    setBusy(true)
    const j = (await fetch(createUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, dryRun: true }) }).then((r) => r.json()).catch(() => null)) as { mode?: string; letters?: unknown[] } | null
    setBusy(false); setGot({ of: now, text: j?.mode === 'dry-run' && j.letters?.length ? j.letters.map((l) => JSON.stringify(l, null, 2)).join('\n\n') : 'Nexus could not write it now. Try again in a moment.' })
  }
  return <Card title="For experts"><Disclosure summary="What Amazon gets, letter by letter"><div className="ads-col ads-gap"><span><Button size="sm" heldReason={busy ? 'One moment…' : held} onClick={() => void show()}>{got ? 'Show it again' : 'Show it'}</Button></span>{got && (got.of === now ? <pre className="mk-code" tabIndex={0} aria-label="What Amazon gets">{got.text}</pre> : <Sub>You changed something since. Press again.</Sub>)}</div></Disclosure></Card>
}

/** One line for each piece while it is made. It runs in this page: closed, it stops after the piece that is on its way. */
function PiecesWindow({ run, names, name, onClose }: { run: BrandRun; names: readonly string[]; name: string; onClose: () => void }) {
  const at = run.step?.part ?? 0, s = run.step
  return (
    <Modal open onClose={onClose} size="md" title={`Nexus makes ${name}`} subtitle="Amazon takes it piece by piece. Keep this page open until it is done: if you leave, it stops there and you can finish it later." footer={<><span className="ads-grow" /><Button onClick={onClose}>Close this window</Button></>}>
      <div className="ads-col ads-gap">
        <JobProgress label={at >= names.length ? 'Looking at Amazon once more' : names[at]!} value={at} max={names.length} detail={s && s.of > 1 ? `${s.done + 1} of ${s.of}` : undefined} />
        <SummaryTable label="Pieces" density="roomy" stackOnPhone={false} columns={['Piece', '']} widths={['72%', '28%']} align={[undefined, 'right']} rows={names.map((n, i) => ({ id: n, tone: i > at ? 'muted' as const : undefined, cells: [n, <Tag key="s" tone={i < at ? 'positive' : i === at ? 'info' : 'neutral'}>{i < at ? 'Done' : i === at ? 'Now' : 'Waits'}</Tag>] }))} />
      </div>
    </Modal>
  )
}
