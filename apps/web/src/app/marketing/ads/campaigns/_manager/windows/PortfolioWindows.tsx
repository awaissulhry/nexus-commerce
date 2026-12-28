'use client'

/** Portfolios: make one, its name and its cap, archive it, read them from Amazon, and where a rule works. */
import { useEffect, useState } from 'react'
import { CheckCircle2, Undo2 } from 'lucide-react'
import type { AdsManagerPortfolioLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { Banner, DateField, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input, RadioCard, SegmentedControl } from '@/design-system/primitives'
import { useWhere } from '../../../_frame'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { count, readNumber } from '../format'
import { Go, GoesTo, KeepFocus } from '../parts'
import { getJson, noteChange } from '../read'
import { EVERYWHERE, kindOf, placeOf, placeWords, readRules, setPlace, type Place, type RuleOnBoard } from '../rules'
import { post } from '../send'
import type { WindowProps } from './Windows'
import { serverWords } from '../../../_shared/serverWords'
import { Planned } from '../../../_parts/Planned'
import { NEEDS_MONEY } from '../../../_shared/whole'

type Done = { ok: boolean; words: string }
/** One write of a portfolio, in words. The server says if it reached Amazon (live), stayed here (local) or was refused. */
async function write(method: 'POST' | 'PATCH', path: string, body: Record<string, unknown>, test: boolean): Promise<Done> {
  try {
    const { status, body: b } = await post({ method, path: `/api/advertising/portfolios${path}`, body })
    noteChange()
    if (status >= 300 || b.ok === false || b.error) return { ok: false, words: serverWords(b.message ?? b.reason ?? b.error, { currency: 'EUR', status }) }
    return { ok: true, words: b.mode === 'live' ? 'Amazon has it.' : test ? 'Test mode: it stays in Nexus.' : 'Saved in Nexus. Amazon does not know it yet.' }
  } catch { return { ok: false, words: 'No answer from Nexus. Look at the list before you do it again.' } }
}
const Said = ({ done }: { done: Done | null }) => (done && !done.ok ? <Banner tone="danger" title="It was not changed">{done.words}</Banner> : null)
const Good = ({ done, onClose }: { done: Done; onClose: () => void }) => <><KeepFocus /><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><b>{done.words}</b></span><span className="am-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>

export function CapWindow({ line: p, testMode, answer, onClose, onChanged }: WindowProps & { line: AdsManagerPortfolioLine | null }) {
  const where = useWhere()
  const cur = p?.cap?.currency ?? p?.currency ?? 'EUR', was = p?.cap ?? null
  const [name, setName] = useState(p?.name ?? ''), [market, setMarket] = useState(p?.market ?? '')
  const [kind, setKind] = useState<'none' | 'month' | 'dates'>(was ? (was.policy === 'dates' ? 'dates' : 'month') : 'none')
  const [amount, setAmount] = useState(was?.amountCents === undefined ? '' : (was.amountCents / 100).toFixed(2)), [from, setFrom] = useState(was?.from ?? ''), [to, setTo] = useState(was?.to ?? '')
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Done | null>(null)
  const places = (where.list.answer?.places ?? answer?.places ?? []).filter((x) => x.channel === 'AMAZON' && x.market)
  // A cap this person may not see stays as it is: only the name can be changed.
  const hidden = !!was && was.amountCents === undefined
  const n = readNumber(amount), sameCap = hidden || kind === 'none' ? !was : !!was && Math.round((n ?? 0) * 100) === was.amountCents && (kind === 'month') === (was.policy === 'month') && (kind === 'month' || (from === was.from && to === was.to)), sameName = name.trim() === (p?.name ?? '')
  const held = !name.trim() ? 'Type a name first' : !p && !market ? 'Pick a market first' : p && was && kind === 'none' ? 'Planned: Nexus cannot take a cap away yet' : kind !== 'none' && !hidden && !(n && n > 0) ? 'Type how much they may spend' : kind === 'dates' && (!from || !to || from > to) ? 'Pick the first and the last day' : p && sameCap && sameName ? 'This is how it is now' : null
  const save = async () => {
    setBusy(true); setDone(null)
    const budget = kind === 'none' || sameCap ? {} : { budget: { amount: n, currencyCode: cur, policy: kind === 'month' ? 'monthlyRecurring' : 'dateRange', ...(kind === 'dates' ? { startDate: from, endDate: to } : {}) } }
    let out: Done
    if (p) out = await write('PATCH', `/${encodeURIComponent(p.id)}`, { ...(sameName ? {} : { name: name.trim() }), ...budget }, testMode)
    else {
      out = await write('POST', '', { name: name.trim(), marketplace: market }, testMode)
      if (out.ok && kind !== 'none') { // the cap is a second write of a portfolio that is there now
        const made = await getJson<{ portfolios: Array<{ id: string; name: string; market: string | null }> }>('/advertising/manager/choices').then((x) => x.portfolios.find((y) => y.name === name.trim() && y.market === market)).catch(() => undefined)
        const cap = made ? await write('PATCH', `/${encodeURIComponent(made.id)}`, budget, testMode) : { ok: false, words: 'The new portfolio is not in the list yet.' }
        if (!cap.ok) out = { ok: true, words: `The portfolio is made, its cap is not: ${cap.words}` }
      }
    }
    setBusy(false); setDone(out); if (out.ok) onChanged([pretend(name)])
  }
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title={p ? p.name : 'New portfolio'} subtitle={p ? `${count(p.campaigns.all)} campaigns${p.market ? ` in ${adsMarketName(p.market)}` : ''}` : 'A folder for campaigns, with one cap for all of them.'}
      footer={done?.ok ? <Good done={done} onClose={onClose} /> : <><GoesTo to={testMode ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={held} onClick={() => void save()}>{p ? 'Save' : 'Make the portfolio'}</Go></>}>
      <div className="am-col am-gap">
        <Said done={done} />
        <div className="am-two-cards"><Field label="Name"><Input data-autofocus={!p || undefined} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Jackets Italy" /></Field>
          <Field label="Market"><Listbox width="100%" value={market} emptyIsPlaceholder placeholder="Pick a market" disabled={!!p} onChange={setMarket} options={places.map((x) => { const off = x.access === 'read' && !testMode; return { value: x.market!, label: `${adsMarketName(x.market!)}${off ? ', only read' : ''}`, ...(off ? { heldReason: x.whyReadOnly ?? 'Nexus only reads there' } : {}) } })} /></Field></div>
        {hidden ? <p className="am-sub">{NEEDS_MONEY}. Its cap stays as it is.</p> : <><Field label="Cap"><SegmentedControl size="sm" ariaLabel="Cap" value={kind} onChange={(v) => setKind(v as typeof kind)} options={[{ value: 'none', label: 'No cap' }, { value: 'month', label: 'Each month' }, { value: 'dates', label: 'Between two dates' }]} /></Field>
        {kind !== 'none' && <Field label="All campaigns together may spend"><Input data-autofocus={!!p || undefined} prefix={currencySymbol(cur)} suffix={kind === 'month' ? 'a month' : 'in all'} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500.00" /></Field>}
        {kind === 'dates' && <div className="am-two-cards"><Field label="From"><DateField value={from} onChange={setFrom} /></Field><Field label="To"><DateField value={to} onChange={setTo} /></Field></div>}
        {p && kind !== 'none' && <Banner tone="info">{p.cap?.usedPct != null ? `${Math.round(p.cap.usedPct)}% of the cap is used. ` : ''}When the cap is reached, Amazon stops all {count(p.campaigns.on)} campaigns that are on{kind === 'month' ? ' until the 1st' : ''}.</Banner>}
        {kind === 'none' && (was ? <Banner tone="warning" title={<>Take the cap away <Planned /></>}>Amazon can do it, Nexus not yet. Until then set a very high cap, or take it away at Amazon.</Banner> : <p className="am-sub">Without a cap only the budgets a day hold the money.</p>)}</>}
      </div>
    </Modal>
  )
}

/** The page reads the list again; the words of the change stand in the window itself. */
const pretend = (name: string) => ({ step: { id: 'p', kind: 'name' as const, line: { key: 'p', id: 'p', name, channel: 'AMAZON' }, now: '', next: '', to: 'shop' as const, req: { method: 'PATCH' as const, path: '', body: {} } }, state: 'saved' as const })
export function RenameWindow({ line: p, testMode, onClose, onChanged }: WindowProps & { line: AdsManagerPortfolioLine }) {
  const [name, setName] = useState(p.name), [busy, setBusy] = useState(false), [done, setDone] = useState<Done | null>(null)
  const save = async (to: string) => { setBusy(true); const out = await write('PATCH', `/${encodeURIComponent(p.id)}`, { name: to }, testMode); setBusy(false); setDone(out); if (out.ok) onChanged([pretend(to)]) }
  return (
    <Modal className="am-win" open onClose={onClose} size="sm" title={`A new name for ${p.name}`} subtitle="Amazon gets the new name. Its campaigns stay in it."
      footer={done?.ok ? <><KeepFocus /><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><b>{done.words}</b></span><span className="am-grow" />{name.trim() !== p.name && <Go busy={busy} onClick={() => { setName(p.name); void save(p.name) }}><Undo2 size={14} aria-hidden /> Take back</Go>}<Button variant="primary" onClick={onClose}>Done</Button></> : <><GoesTo to={testMode ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!name.trim() ? 'Type a name first' : name.trim() === p.name ? 'The name is the same as now' : null} onClick={() => void save(name.trim())}>Save the name</Go></>}>
      <div className="am-col am-gap"><Said done={done} /><Field label="Name">{/* After the save a new text would not be sent: "Done" only closes. */}<Input data-autofocus value={name} disabled={!!done?.ok} onChange={(e) => setName(e.target.value)} /></Field></div>
    </Modal>
  )
}

export function ArchiveWindow({ lines, testMode, onClose, onChanged }: WindowProps & { lines: AdsManagerPortfolioLine[] }) {
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Done | null>(null)
  const one = lines.length === 1, n = lines.reduce((a, p) => a + p.campaigns.all, 0)
  const go = async () => {
    setBusy(true)
    const out: Array<{ name: string; d: Done }> = []
    for (const p of lines) out.push({ name: p.name, d: await write('PATCH', `/${encodeURIComponent(p.id)}`, { state: 'archived' }, testMode) })
    const bad = out.filter((x) => !x.d.ok)
    setBusy(false); setDone(bad.length ? { ok: false, words: `${bad.length} of ${out.length}: ${bad.map((x) => `${x.name}: ${x.d.words}`).join(' · ')}` } : { ok: true, words: 'Archived. Its campaigns are under “No portfolio” now.' })
    if (bad.length < out.length) onChanged([pretend(lines[0]!.name)])
  }
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title={one ? `Archive ${lines[0]!.name}?` : `Archive ${lines.length} portfolios?`} subtitle={`${one ? 'The folder goes' : 'The folders go'} away. The campaigns stay.`}
      footer={done?.ok ? <Good done={done} onClose={onClose} /> : <><GoesTo to={testMode ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="danger" busy={busy} onClick={() => void go()}>Archive {one ? 'it' : lines.length}</Go></>}>
      <div className="am-col am-gap"><Said done={done} /><ul className="am-list-dots"><li>The <b>{count(n)} campaigns</b> go on. They have no portfolio then.</li><li>The cap ends: nothing stops them together any more.</li><li>A rule that works only on {one ? 'this portfolio' : 'these portfolios'} stops.</li></ul><Banner tone="warning" title="Perhaps it cannot come back">Amazon does not promise that an archived portfolio can be opened again.</Banner></div>
    </Modal>
  )
}

/** Read the portfolios from Amazon now. */
export function SyncWindow({ onClose, onChanged }: WindowProps) {
  const [said, setSaid] = useState<Done | null>(null)
  useEffect(() => {
    let on = true
    post({ method: 'POST', path: '/api/advertising/portfolios/sync' }).then(({ status, body }) => {
      if (!on) return
      const b = body as { synced?: number; campaignsLinked?: number; errors?: number; error?: string }
      const ok = status < 300 && !b.error
      setSaid({ ok, words: ok ? `${b.synced ?? 0} portfolios read, ${b.campaignsLinked ?? 0} campaigns put into them${b.errors ? `. ${b.errors} could not be read` : ''}.` : serverWords(b.error, { status }) })
      noteChange(); onChanged([pretend('')])
    }).catch(() => { if (on) setSaid({ ok: false, words: 'No answer from Nexus.' }) })
    return () => { on = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Modal className="am-win" open onClose={onClose} size="sm" title={said ? (said.ok ? 'Read from Amazon' : 'The portfolios could not be read') : 'Reading the portfolios from Amazon…'} footer={<><span className="am-grow" /><Button variant="primary" onClick={onClose}>{said ? 'Done' : 'Go on in the list'}</Button></>}><p role="status">{said?.words ?? 'This can take a minute. You can go on: the list shows them when they are in.'}</p></Modal>
}

type Where = 'all' | 'market' | 'portfolio' | 'product' | 'campaign'
interface Names { portfolios: Array<{ id: string; name: string; market: string | null }>; products: Array<{ id: string; name: string }>; campaigns: Array<{ id: string; name: string; channel: string }> }
/** A rule works in ONE place. Giving it a new one takes it away from the old one, and the window says so. */
export function WhereWindow({ ruleId, portfolio, campaign, onClose }: { ruleId?: string; /** Put it on this one. */ portfolio?: { id: string; name: string }; campaign?: { id: string; name: string }; onClose: () => void }) {
  const here = portfolio ?? campaign
  const [rules, setRules] = useState<RuleOnBoard[] | null>(null), [names, setNames] = useState<Names | null>(null), [error, setError] = useState<string | null>(null)
  const [id, setId] = useState(ruleId ?? ''), [kind, setKind] = useState<Where>(portfolio ? 'portfolio' : campaign ? 'campaign' : 'all'), [pick, setPick] = useState<Record<string, string>>(portfolio ? { portfolio: portfolio.id } : campaign ? { campaign: campaign.id } : {}), [busy, setBusy] = useState(false), [done, setDone] = useState<{ was: Place | null } | null>(null)
  useEffect(() => { Promise.all([readRules(), getJson<Names>('/advertising/manager/choices?channels=amazon')]).then(([r, n]) => { setRules(r); setNames(n) }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }, [])
  const rule = rules?.find((r) => r.id === id) ?? null, picked = rule?.scope.kind === 'picked'
  useEffect(() => { if (!rule || here) return; const at = placeOf(rule), k: Where = at?.scopeCampaignId ? 'campaign' : at?.scopePortfolioId ? 'portfolio' : at?.scopeProductId ? 'product' : at?.scopeMarketplace ? 'market' : 'all'; setKind(k); const id0 = at && (at.scopeCampaignId ?? at.scopePortfolioId ?? at.scopeProductId ?? at.scopeMarketplace); if (id0) setPick((x) => ({ ...x, [k]: id0 })) }, [rule, here])
  const markets = [...new Set((names?.portfolios ?? []).flatMap((p) => (p.market ? [p.market] : [])))]
  const options: Record<string, Array<{ value: string; label: string }>> = { market: markets.map((m) => ({ value: m, label: adsMarketName(m) })), portfolio: (names?.portfolios ?? []).map((p) => ({ value: p.id, label: p.name })), product: (names?.products ?? []).map((p) => ({ value: p.id, label: p.name })), campaign: (names?.campaigns ?? []).filter((c) => c.channel === 'AMAZON').slice(0, 1500).map((c) => ({ value: c.id, label: c.name })) }
  const value = pick[kind] ?? '', label = options[kind]?.find((o) => o.value === value)?.label
  const place: Place = kind === 'market' ? { ...EVERYWHERE, scopeMarketplace: value } : kind === 'portfolio' ? { ...EVERYWHERE, scopePortfolioId: value } : kind === 'product' ? { ...EVERYWHERE, scopeProductId: value } : kind === 'campaign' ? { ...EVERYWHERE, scopeCampaignId: value } : EVERYWHERE
  const old = rule ? placeOf(rule) : null, same = !!old && JSON.stringify(old) === JSON.stringify(place), words = kind === 'all' ? 'the whole account' : label ?? '…'
  const go = async (to: Place, back: boolean) => { setBusy(true); const why = await setPlace(id, to); setBusy(false); if (why) { setError(why); return } setError(null); if (back) onClose(); else setDone({ was: old }) }
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title={here ? `Put a rule on ${here.name}` : `Where does “${rule?.name ?? 'the rule'}” work?`} subtitle={done ? undefined : rule ? `Now: ${placeWords(rule)}. A rule works in one place.` : 'A rule works in one place.'}
      footer={done ? <><KeepFocus /><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><b>It works on {words} now.</b></span><span className="am-grow" />{done.was && <Go busy={busy} onClick={() => void go(done.was!, true)}><Undo2 size={14} aria-hidden /> Take back</Go>}<Button variant="primary" onClick={onClose}>Done</Button></>
        : <><GoesTo to="Nexus" /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!rule ? 'Pick a rule first' : picked ? 'This rule names its campaigns itself: change them in the rule' : kind !== 'all' && !value ? 'Pick where first' : same ? 'This is its place already' : null} onClick={() => void go(place, false)}>Change its place</Go></>}>
      <div className="am-col am-gap">
        {error && <Banner tone="danger" title="It was not changed">{error}</Banner>}
        {(here || !ruleId) && <Field label="Rule"><Listbox width="100%" searchable value={id} emptyIsPlaceholder placeholder={rules ? 'Pick a rule' : 'Reading the rules…'} onChange={setId} options={(rules ?? []).map((r) => ({ value: r.id, label: r.name, description: `${kindOf(r)} · works on ${placeWords(r)}` }))} /></Field>}
        {picked ? <Banner tone="info" title="This rule names its campaigns itself">Open the rule to change which campaigns it works on.</Banner> : <>
          <div className="am-two-cards">{([['all', 'The whole account', 'Every campaign the rule can change.'], ['market', 'One market', 'New campaigns there join by themselves.'], ['portfolio', 'One portfolio', 'All campaigns in it, also new ones.'], ['product', 'One product', 'All campaigns that sell it.'], ['campaign', 'One campaign', 'Only this one.']] as Array<[Where, string, string]>).map(([k, t, d]) => <RadioCard key={k} name="where" checked={kind === k} selected={kind === k} onChange={() => { setKind(k); setDone(null) }} title={t} description={d} />)}</div>
          {kind !== 'all' && <Field label={{ market: 'Market', portfolio: 'Portfolio', product: 'Product', campaign: 'Campaign' }[kind]}><Listbox width="100%" searchable={kind !== 'market'} value={value} emptyIsPlaceholder placeholder={names ? 'Pick one' : 'Reading…'} onChange={(v) => { setPick((x) => ({ ...x, [kind]: v })); setDone(null) }} options={options[kind]!} /></Field>}
          {rule && !same && !done && placeWords(rule) !== 'whole account' && <Banner tone="warning" title={`It stops on ${placeWords(rule).replace(/^only /, '')}`}>The rule leaves its old place. Do you want it in both? Copy the rule first.</Banner>}
        </>}
      </div>
    </Modal>
  )
}
