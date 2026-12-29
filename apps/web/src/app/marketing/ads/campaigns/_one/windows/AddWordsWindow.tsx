'use client'

/**
 * Add keywords, products to aim at, or blocks: ideas · type them · my lists at the left, what is picked at the right. After
 * sending every line says what the shop did; what was refused stays, to repair and send again.
 */
import { useEffect, useMemo, useState } from 'react'
import { Check, CheckCircle2, Info, Plus, Trash2, X } from 'lucide-react'
import type { AdsManagerCampaignLine, AdsManagerGroupLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { Field, Listbox, Modal, SummaryTable, ToolbarButton } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Tag, Textarea } from '@/design-system/primitives'
import { sendAdd } from '../../_manager/adds'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { isEbay, isTest } from '../../_manager/changes'
import { count, money, readNumber } from '../../_manager/format'
import { MATCH_WORDS } from '../../_manager/levels'
import { Go, GoesTo, NotRead, Reading, KeepFocus } from '../../_manager/parts'
import { getJson, noteChange } from '../../_manager/read'
import { post, type Outcome } from '../../_manager/send'
import { aimsAtProducts, blocks, ebayRequest, kindsOf, lowestBid, matchesOf, plus, requestOf, same, saidWords, searchIdeas, wordsIn, wrong, type Idea, type Into, type Match, type Picked, type Said, type WordsKind } from './words'
import { addedWords, serverWords } from '../../../_shared/serverWords'
import { startsLow, type Place } from '../../../_shared/startsLow'

interface List { id: string; name: string; terms: number }
const WORDS: Record<WordsKind, { title: string; sub: string; none: string }> = {
  keywords: { title: 'Add keywords', sub: 'Bid on these words.', none: 'No search of this campaign sold without a keyword in these days. Type your words, or take one of your lists.' },
  products: { title: 'Aim at products', sub: 'Show your ad on the pages of these products.', none: 'No sale on the page of another product in these days. Paste the numbers of products (B0…).' },
  block: { title: 'Block words', sub: 'Your ads do not show for these searches.', none: 'No search got clicks without a sale in these days. Good.' },
  'block-products': { title: 'Block products', sub: 'Your ads do not show on the pages of these products.', none: 'No other product’s page got clicks without a sale in these days. Good.' },
}
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Ideas from the shop's own numbers: searches that sold and are no keyword, or that only cost. eBay: from the titles of the listings. */
function useIdeas(kind: WordsKind, line: AdsManagerCampaignLine, days: { from: string; to: string } | null) {
  const [got, setGot] = useState<{ kind: WordsKind; ideas: Idea[] | null; error: string | null }>({ kind, ideas: null, error: null }), ebay = isEbay(line)
  useEffect(() => {
    let on = true
    setGot({ kind, ideas: null, error: null })
    const done = (ideas: Idea[]) => { if (on) setGot({ kind, ideas, error: null }) }, failed = (e: unknown) => { if (on) setGot({ kind, ideas: null, error: reason(e) }) }
    const searches = (more: Record<string, string>) => getJson<{ lines: AdsManagerSearchLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'searches', campaign: line.id, size: '100', ...(days ?? {}), ...more })}`)
    if (ebay && kind === 'keywords') {
      Promise.all([getJson<{ lines: Array<{ shopItem: string | null }> }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'ads', campaign: line.id, size: '100' })}`), searches({ sort: 'orders' })])
        .then(async ([ads, s]) => {
          const { status, body } = await post({ method: 'POST', path: '/api/ebay-ads/builder/seeds', body: { marketplace: `EBAY_${line.market === 'UK' ? 'GB' : line.market}`, listingIds: ads.lines.flatMap((a) => (a.shopItem ? [a.shopItem] : [])) } })
          const seeds = status < 300 ? ((body as { seeds?: Array<{ text: string; source: string; bidCents: number }> }).seeds ?? []) : []
          done([...s.lines.filter((x) => x.state === 'new' && (x.numbers.orders ?? 0) > 0).map((x) => ({ word: x.name, why: `${count(x.numbers.orders)} orders from this search`, bidCents: x.numbers.cpcCents })), ...seeds.map((x) => ({ word: x.text, why: x.source === 'TITLE' ? 'From your titles' : 'In many of your listings', bidCents: x.bidCents }))].filter((x, i, all) => all.findIndex((y) => y.word === x.word) === i))
        }).catch(failed)
      return () => { on = false }
    }
    // Amazon answers a product's page with its number: those are ideas for products, all others for words.
    searches(blocks(kind) ? { state: 'new', ...(ebay ? {} : { job: 'clicks_no_sale' }), sort: 'spend' } : { job: 'sold_no_keyword', sort: 'orders' })
      .then((a) => done(searchIdeas(a.lines, kind)))
      .catch(failed)
    return () => { on = false }
  }, [kind, line.id, line.market, ebay, days?.from, days?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  return got.kind === kind ? got : { ideas: null, error: null }
}

export function AddWordsWindow({ kind: k0, line, group: own, start, days, onClose, onChanged }: { /** Picked already: searches a person ticked. */ start?: { group: string | null; words: ReadonlyArray<{ word: string; bidCents?: number | null }> }; kind: WordsKind; line: AdsManagerCampaignLine; /** Opened in an ad group. */ group?: { id: string; name: string } | null; days: { from: string; to: string } | null; onClose: () => void; onChanged: (o: readonly Outcome[]) => void }) {
  const ebay = isEbay(line), test = isTest(line), shop = ebay ? 'eBay' : 'Amazon', sign = currencySymbol(line.currency)
  const [kind, setKind] = useState<WordsKind>(k0), block = blocks(kind), prod = aimsAtProducts(kind), onlyGroup = prod || ebay || !block
  const [groups, setGroups] = useState<Array<{ id: string; name: string; shopId: string | null; bidCents: number | null; place: Place }> | null>(null), [groupsError, setGroupsError] = useState<string | null>(null)
  const [group, setGroup] = useState(own?.id ?? start?.group ?? (k0 === 'block' && !ebay ? 'all' : '')), [matches, setMatches] = useState<Match[]>(['exact']), [bid, setBid] = useState(''), [typedBid, setTypedBid] = useState(false)
  const [from, setFrom] = useState<'ideas' | 'type' | 'lists'>('ideas'), [typed, setTyped] = useState(''), [list, setList] = useState<Picked[]>(() => (start?.words ?? []).map((w) => ({ word: w.word, match: matchesOf(k0)[0]!, bid: blocks(k0) ? '' : (Math.max(w.bidCents ?? 50, lowestBid(ebay)) / 100).toFixed(2) }))), [busy, setBusy] = useState(false), [said, setSaid] = useState<Said[] | null>(null)
  const { ideas, error } = useIdeas(kind, line, days), [mine, setMine] = useState<{ lists: List[] | null; error: string | null }>({ lists: null, error: null })
  useEffect(() => {
    getJson<{ lines: AdsManagerGroupLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'groups', campaign: line.id, size: '200', status: 'on,sleeping,paused' })}`)
      .then((a) => setGroups(a.lines.map((g) => ({ id: g.id, name: g.name, shopId: g.shopId ?? null, bidCents: g.startBid?.bidCents ?? null, place: g })))).catch((e: unknown) => setGroupsError(reason(e)))
  }, [line.id])
  useEffect(() => { if (from === 'lists' && !mine.lists) getJson<{ items: List[] }>(`/advertising/keyword-watchlists${line.market ? `?market=${line.market}` : ''}`).then((x) => setMine({ lists: x.items, error: null })).catch((e: unknown) => setMine({ lists: null, error: reason(e) })) }, [from, mine.lists, line.market])
  const at = groups?.find((g) => g.id === group) ?? null
  useEffect(() => { if (groups && !at && group !== 'all') setGroup(groups[0]?.id ?? '') }, [groups, at, group])
  // A new keyword starts with the bid of its ad group.
  useEffect(() => { if (!bid) { const cents = at?.bidCents ?? null; if (cents) setBid((Math.max(cents, lowestBid(ebay)) / 100).toFixed(2)) } }, [at, bid, ebay])

  const switchTo = (k: WordsKind) => { setKind(k); setList([]); setMatches([matchesOf(k)[0]!]); setSaid(null); if (group === 'all' && k !== 'block') setGroup(groups?.[0]?.id ?? ''); if (k === 'block' && !ebay && !own) setGroup('all') }
  const make = (word: string, cents?: number | null): Picked[] => (prod ? ['product' as Match] : matches).map((match) => ({ word, match, bid: block ? '' : cents && !typedBid ? (Math.max(cents, lowestBid(ebay)) / 100).toFixed(2) : bid || '0.50' }))
  const add = (more: Picked[]) => setList((l) => plus(l, more))
  const has = (word: string) => make(word).every((p) => list.some((x) => same(x, p)))
  const problems = useMemo(() => new Map(list.map((p) => [p, wrong(p, kind, ebay, line.currency)] as const)), [list, kind, ebay, line.currency]), bad = [...problems.values()].filter(Boolean).length
  // A stop is on: a new one starts at its low bid, and its own comes when the stop ends.
  const starts = (text: string): string | null => { const n = block ? null : readNumber(text); return n == null ? null : startsLow(at?.place, Math.round(n * 100)) }
  const into: Into = { ebay, campaignId: line.id, shopId: line.shopId, market: line.market, group: group === 'all' ? null : at }
  const held = !list.length ? 'Pick something first' : onlyGroup && !at ? (groups?.length ? 'Pick the ad group first' : 'This campaign has no ad group yet') : bad ? `${bad} ${bad === 1 ? 'line needs' : 'lines need'} a repair first` : block && !prod && !ebay && !line.shopId ? 'Amazon does not know this campaign yet' : block && !prod && !ebay && at && group !== 'all' && !at.shopId ? 'Amazon does not know this ad group yet' : null

  const send = async () => {
    setBusy(true)
    const out: Said[] = []
    if (ebay) {
      const { path, body } = ebayRequest(list, kind, into)
      try {
        const { status, body: b } = await post({ method: 'POST', path, body }), rows = (b.results ?? []) as Array<{ ok: boolean; error?: string | null; blocked?: string }>
        list.forEach((p, i) => { const r = rows[i]; out.push({ p, r: status < 300 && r ? { added: r.ok, savedOnly: false, reason: r.ok ? null : r.blocked ?? r.error ?? null } : { added: false, savedOnly: false, reason: serverWords(b.error ?? b.message, { currency: line.currency, shop: 'eBay', status }) } }) })
      } catch { out.push(...list.map((p) => ({ p, r: { added: false, savedOnly: false, reason: 'No answer from Nexus. Look at the list before you send it again.' } }))) }
    } else {
      const left = [...list]
      await Promise.all(Array.from({ length: 4 }, async () => { for (let p = left.shift(); p; p = left.shift()) out.push({ p, r: await sendAdd(requestOf(p, kind, into)) }) }))
    }
    noteChange()
    setSaid(out.sort((a, b) => Number(a.r.added || a.r.savedOnly) - Number(b.r.added || b.r.savedOnly))); setBusy(false)
    const good = out.filter((o) => o.r.added || o.r.savedOnly)
    if (good.length) onChanged(good.map(({ p }) => ({ step: { id: `${p.word}|${p.match}`, kind: 'name', line, now: '', next: '', to: 'shop', req: { method: 'POST', path: '', body: {} } }, state: 'saved' })))
  }
  const refused = said?.filter((s) => !s.r.added && !s.r.savedOnly) ?? [], noun = prod ? 'Product' : 'Word', nMany = list.length
  if (said) return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={saidWords(said, shop, test)} subtitle={refused.length ? 'What was refused stays in the list. Repair it and send it again.' : undefined}
      footer={<><KeepFocus /><span className={`am-check ${refused.length ? 'warn' : 'ok'}`}>{refused.length ? <Info size={15} aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}<span>{test ? `Test mode: nothing went to ${shop}.` : block ? 'You let one show again in “Blocked words”.' : said.some((s) => s.r.kept) ? 'A stop is on: they start at its low bid, and your bids come when it ends.' : `They run now. You ${prod ? 'pause or archive one' : 'pause one'} in “Keywords”.`}</span></span><span className="am-grow" />{refused.length > 0 && <Button onClick={() => { setList(refused.map((s) => s.p)); setSaid(null) }}>Back to the {refused.length === 1 ? 'refused one' : `${refused.length} refused`}</Button>}<Button variant="primary" onClick={onClose}>Done</Button></>}>
      <SummaryTable label="What happened" density="roomy" stackOnPhone columns={[noun, ...(prod ? [] : ['Match']), 'What happened', 'Why']} align={[undefined, undefined, undefined, 'left']} rows={said.map((s, i) => ({ id: String(i), cells: [<b key="w">{s.p.word}</b>, ...(prod ? [] : [MATCH_WORDS[s.p.match]]), <Tag key="t" tone={s.r.added ? 'positive' : s.r.savedOnly ? 'warning' : 'danger'}>{s.r.added ? 'Added' : s.r.savedOnly ? 'Only in Nexus' : 'Refused'}</Tag>, <span key="y" className="am-sub">{addedWords(s.r, { currency: line.currency, shop })}</span>] }))} />
    </Modal>
  )
  const row = (key: string, name: string, under: string, done: boolean, onAdd: () => void) => <li key={key} className="am-pick-row"><span className="am-pick-name am-two"><b title={name}>{name}</b><em>{under}</em></span>{done ? <span className="am-pick-added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" onClick={onAdd} aria-label={`Add ${name}`}><Plus size={12} aria-hidden /> Add</Button>}</li>
  const takeList = async (l: List) => { try { const x = await getJson<{ items: Array<{ term: string }> }>(`/advertising/keyword-watchlists/${encodeURIComponent(l.id)}/terms`); add(x.items.flatMap((t) => make(t.term.toLowerCase()))) } catch (e) { setMine((m) => ({ ...m, error: reason(e) })) } }
  return (
    <Modal className="am-win" open onClose={onClose} size="xl" title={WORDS[kind].title} subtitle={WORDS[kind].sub} footer={<><GoesTo to={test ? 'Nexus' : shop} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go room="✓ Block 999" variant="primary" busy={busy} heldReason={held} onClick={() => void send()}><Check size={14} aria-hidden /> {block ? `Block ${nMany || ''}` : `Add ${nMany || ''}`}</Go></>}>
      <div className="am-col am-gap">
        <SegmentedControl wrap size="sm" ariaLabel="What" value={kind} onChange={(k) => switchTo(k as WordsKind)} options={kindsOf(ebay).map(([value, label]) => ({ value, label }))} />
        {groupsError && <NotRead what="The ad groups" why={groupsError} />}
        <div className="am-setbox">
          <Field label="Ad group" hint={block && onlyGroup ? 'A block goes into one ad group' : undefined}><span className="am-w210" title={at?.name}><Listbox size="sm" width="100%" value={group} disabled={!!own} emptyIsPlaceholder placeholder={groups ? 'Pick one' : 'Reading…'} onChange={setGroup} options={[...(!onlyGroup ? [{ value: 'all', label: 'The whole campaign' }] : []), ...(groups ?? (own ? [own] : [])).map((g) => ({ value: g.id, label: g.name }))]} /></span></Field>
          {!prod && <Field label="Match" hint="Tick more than one: each makes a line"><span className="am-row am-tight">{matchesOf(kind).map((m) => <Checkbox key={m} checked={matches.includes(m)} onChange={() => setMatches((x) => (x.includes(m) ? (x.length > 1 ? x.filter((y) => y !== m) : x) : [...x, m]))} label={MATCH_WORDS[m]} />)}</span></Field>}
          {!block && <Field label="Bid" hint={ebay ? `At least ${money(5, line.currency)}` : starts(bid) ?? '0,47 and 0.47 both work'}><span className="am-w136"><Input size="sm" prefix={sign} inputMode="decimal" value={bid} onChange={(e) => { setBid(e.target.value); setTypedBid(true) }} aria-label="Bid of new lines" /></span></Field>}
        </div>
        <div className="am-pick">
          <div className="am-pick-l">
            <div className="am-pick-tools"><SegmentedControl size="sm" wrap ariaLabel="From" value={from} onChange={(v) => setFrom(v as 'ideas')} options={[{ value: 'ideas', label: 'Ideas' }, { value: 'type', label: 'Type or paste' }, ...(prod ? [] : [{ value: 'lists', label: 'My lists' }])]} /><span className="am-grow" />{from !== 'lists' && <Button size="sm" heldReason={(from === 'type' ? !typed.trim() : !ideas?.length) ? 'Nothing to add' : null} onClick={() => { if (from === 'type') { add(wordsIn(typed, kind).flatMap((w) => make(w))); setTyped('') } else add((ideas ?? []).flatMap((i) => make(i.word, i.bidCents))) }}>Add all</Button>}</div>
            {from === 'type' ? <div className="am-pick-type"><Textarea rows={9} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={prod ? 'One product number on each line: B0…' : 'One word or search on each line'} aria-label={prod ? 'Product numbers' : 'Words'} /></div>
              : from === 'ideas' ? (error ? <div className="am-pick-type"><NotRead what="The ideas" why={error} /></div> : !ideas ? <Reading rows={5} label="ideas" /> : ideas.length ? <ul className="am-pick-list">{ideas.map((i) => row(i.word, i.word, `${i.why}${!block && i.bidCents ? ` · a click cost ${money(i.bidCents, line.currency)}` : ''}`, has(i.word), () => add(make(i.word, i.bidCents))))}</ul> : <div className="am-pick-type"><p className="am-sub">{WORDS[kind].none}</p></div>)
                : mine.error ? <div className="am-pick-type"><NotRead what="Your lists" why={mine.error} /></div> : !mine.lists ? <Reading rows={4} label="your lists" /> : mine.lists.length ? <ul className="am-pick-list">{mine.lists.map((l) => row(l.id, l.name, `${count(l.terms)} words`, false, () => void takeList(l)))}</ul> : <div className="am-pick-type"><p className="am-sub">You have no word list {line.market ? 'in this market ' : ''}yet. You make one on the page Rankings.</p></div>}
          </div>
          <div className="am-pick-r">
            <div className="am-pick-head"><b>{nMany} picked</b><Button size="xs" variant="quiet" heldReason={nMany ? null : 'Nothing is picked'} onClick={() => setList([])}><Trash2 size={12} aria-hidden /> Remove all</Button></div>
            <ul className="am-pick-list">
              {list.map((p) => <li key={`${p.word}|${p.match}`} className="am-pick-row"><span className="am-pick-name am-two"><b title={p.word}>{p.word}</b>{problems.get(p) ? <em className="am-over">{problems.get(p)}</em> : starts(p.bid) && <em>{starts(p.bid)}</em>}</span><Tag>{MATCH_WORDS[p.match]}</Tag>{!block && <span className="am-w90"><Input size="xs" prefix={sign} inputMode="decimal" value={p.bid} onChange={(e) => { const v = e.target.value; setList((l) => l.map((x) => (x === p ? { ...x, bid: v } : x))) }} aria-label={`Bid for ${p.word}, ${MATCH_WORDS[p.match]}`} /></span>}<ToolbarButton icon={<X size={13} />} label={`Remove ${p.word}`} onClick={() => setList((l) => l.filter((x) => x !== p))} /></li>)}
              {!nMany && <li className="am-pick-row"><span className="am-sub">Nothing picked yet. Press “Add” {from === 'type' ? 'all” after you typed' : 'at the left'}.</span></li>}
            </ul>
          </div>
        </div>
      </div>
    </Modal>
  )
}
