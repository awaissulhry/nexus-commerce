'use client'

/**
 * From a search to a keyword, or to a blocked word: many at once. Every add is one request with a key of its own, so a
 * press whose answer got lost never adds twice; what Amazon refused stands there with its reason and can be sent again.
 */
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Info } from 'lucide-react'
import type { AdsManagerCampaignLine, AdsManagerGroupLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Tag } from '@/design-system/primitives'
import type { AddResult } from '../../../_shared/adsWrite'
import { ADDS, sendAdd, type Add } from '../adds'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { count, money, readNumber } from '../format'
import { Go, GoesTo, KeepFocus } from '../parts'
import { getJson, noteChange } from '../read'
import { isProductNumber } from '../small'
import type { WindowProps } from './Windows'
import { addedWords } from '../../../_shared/serverWords'
import { startsLow } from '../../../_shared/startsLow'

interface Said { line: AdsManagerSearchLine; what: string; r: AddResult }
/** Read the campaigns of the ticked searches: a block goes to the campaign by its number at Amazon. */
function useCampaigns(ids: string[]): Map<string, AdsManagerCampaignLine> | null {
  const [got, setGot] = useState<Map<string, AdsManagerCampaignLine> | null>(null), key = ids.join()
  useEffect(() => { if (!key) { setGot(new Map()); return } void getJson<{ lines: AdsManagerCampaignLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', campaign: key, size: '200', status: 'on,sleeping,paused,draft' })}`).then((a) => setGot(new Map(a.lines.map((l) => [l.id, l])))).catch(() => setGot(new Map())) }, [key])
  return got
}

export function SearchWindow({ act: a0, lines, testMode, onClose, onChanged }: WindowProps & { act: 'keyword' | 'block'; lines: AdsManagerSearchLine[] }) {
  const [act, setAct] = useState<'keyword' | 'block'>(a0), kw = act === 'keyword'
  const first = lines[0]!, markets = [...new Set(lines.map((l) => l.market))], market = markets.length === 1 ? markets[0] ?? '' : '', cur = first.currency ?? 'EUR'
  const camps = useCampaigns([...new Set(lines.flatMap((l) => (l.campaign ? [l.campaign.id] : [])))])
  const [groups, setGroups] = useState<AdsManagerGroupLine[] | null>(null), [group, setGroup] = useState(''), [match, setMatch] = useState('EXACT'), [blockMatch, setBlockMatch] = useState('NEGATIVE_EXACT'), [also, setAlso] = useState(true)
  // What a click costs now is a fair first bid: the middle of these searches.
  const [bid, setBid] = useState(() => { const spent = lines.reduce((a, l) => a + (l.numbers.spendCents ?? 0), 0), clicks = lines.reduce((a, l) => a + (l.numbers.clicks ?? 0), 0); return clicks ? (Math.max(5, spent / clicks) / 100).toFixed(2) : '0.50' })
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Said[] | null>(null)
  useEffect(() => {
    if (!kw || !market) return
    let mine = true
    // The best place: a manual campaign of the same product; the one with an exact keyword list first.
    void getJson<{ lines: AdsManagerGroupLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'groups', size: '200', kind: 'sp_manual', status: 'on,paused', markets: market, channels: 'amazon', sort: 'spend' })}`)
      .then((a) => { if (!mine) return; setGroups(a.lines); const from = first.campaign?.name.split(' | ')[0]?.toLowerCase() ?? '', near = a.lines.filter((g) => from && g.campaign.name.toLowerCase().startsWith(from)); setGroup((near.find((g) => /exact/i.test(g.campaign.name)) ?? near[0])?.id ?? '') }).catch(() => { if (mine) setGroups([]) })
    return () => { mine = false }
  }, [kw, market, first])
  const target = groups?.find((g) => g.id === group), n = readNumber(bid)
  const blocks = useMemo(() => lines.flatMap((l): Array<Add & { line: AdsManagerSearchLine }> => {
    if (isProductNumber(l.name)) return l.group && l.group.id !== target?.id ? [{ line: l, add: 'blockProduct', body: { adGroupId: l.group.id, asin: l.name.trim().toUpperCase() } }] : []
    const c = l.campaign && camps?.get(l.campaign.id); return c?.shopId && l.market && !(kw && c.id === target?.campaign.id) ? [{ line: l, add: 'blockWord', body: { externalCampaignId: c.shopId, keywordText: l.name, matchType: kw ? 'NEGATIVE_EXACT' : blockMatch, scope: 'CAMPAIGN', marketplace: l.market } }] : [] }), [lines, camps, kw, blockMatch, target])
  const same = kw && target ? lines.filter((l) => l.campaign?.id === target.campaign.id).length : 0, noPlace = lines.length - blocks.length - same
  const send = async (only?: Said[]) => {
    setBusy(true)
    const out: Said[] = [], left = [...lines], again = (line: AdsManagerSearchLine, what: string) => !only || only.some((o) => o.line === line && o.what === what)
    // First the new keyword, then the block: when the keyword is refused, the old place must go on showing the ad.
    const work = async () => {
      for (let line = left.shift(); line; line = left.shift()) {
        let there = true
        if (kw && again(line, 'Keyword')) { const r = await (isProductNumber(line.name) ? ADDS.product({ adGroupId: group, kind: 'PRODUCT', value: line.name.trim().toUpperCase(), bidEur: n! }) : ADDS.keyword({ adGroupId: group, keywordText: line.name, matchType: match, bidEur: n! })); there = r.added || !!r.savedOnly; out.push({ line, what: 'Keyword', r }) }
        const block = !kw || also ? blocks.find((b) => b.line === line) : undefined
        if (there && block && (again(line, 'Block') || again(line, 'Keyword'))) out.push({ line, what: 'Block', r: await sendAdd(block) })
      }
    }
    await Promise.all(Array.from({ length: 3 }, work))
    noteChange()
    const all = [...(done ?? []).filter((d) => !only?.includes(d)), ...out].sort((a, b) => Number(a.r.added) - Number(b.r.added))
    setDone(all); setBusy(false)
    if (out.some((o) => o.r.added || o.r.savedOnly)) onChanged(out.filter((o) => o.r.added || o.r.savedOnly).map((o) => ({ step: { id: o.line.key, kind: 'name', line: o.line, now: '', next: '', to: 'shop', req: { method: 'POST', path: '', body: {} } }, state: 'saved' })))
  }
  const added = done?.filter((d) => d.r.added).length ?? 0, only = done?.filter((d) => d.r.savedOnly).length ?? 0, bad = done?.filter((d) => !d.r.added && !d.r.savedOnly) ?? []
  const held = kw ? (markets.length > 1 ? 'These searches are of different markets: take one market at a time' : !group ? 'Pick where first' : !(n && n > 0) ? 'Type a bid first' : null) : !camps ? 'Reading the campaigns' : !blocks.length ? 'Their campaign is not known at Amazon' : null
  const headTitle = done ? `${added ? `${added} added at Amazon` : ''}${only ? `${added ? ', ' : ''}${only} saved in Nexus only` : ''}${bad.length ? `${added || only ? ', ' : ''}${bad.length} refused` : ''}` : lines.length === 1 ? first.name : `${lines.length} searches`
  return (
    <Modal className="am-win" open onClose={onClose} size="xl" title={headTitle} subtitle={done ? undefined : kw ? 'Bid on exactly this search, and stop paying for it in the old place.' : 'Your ads do not show for this search any more.'}
      headerActions={done ? undefined : <SegmentedControl size="sm" ariaLabel="What to do" value={act} onChange={(v) => setAct(v as 'keyword')} options={[{ value: 'keyword', label: 'Make it a keyword' }, { value: 'block', label: 'Block it' }]} />}
      footer={done ? <><KeepFocus /><span className={`am-check ${bad.length ? 'warn' : 'ok'}`}>{bad.length ? <Info size={15} aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}<span>{testMode ? 'Test mode: nothing went to Amazon.' : bad.length ? 'What was refused is not at Amazon.' : 'Amazon has them. You take one back on the page of its campaign.'}</span></span><span className="am-grow" />{bad.length > 0 && <Go busy={busy} onClick={() => void send(bad)}>Send the refused again</Go>}<Button variant="primary" onClick={onClose}>Done</Button></>
        : <><GoesTo to={testMode ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go room={`Make ${lines.length} ${lines.length === 1 ? 'keyword' : 'keywords'}`} variant="primary" busy={busy} heldReason={held} onClick={() => void send()}>{kw ? `Make ${lines.length} ${lines.length === 1 ? 'keyword' : 'keywords'}` : `Block ${blocks.length || lines.length}`}</Go></>}>
      {done ? <SummaryTable label="What happened" density="roomy" stackOnPhone columns={['Search', 'What', 'What happened', 'Why']} widths={['34%', '14%', '18%', '34%']} align={[undefined, undefined, undefined, 'left']} rows={done.map((d, i) => ({ id: `${i}`, cells: [<b key="n">{d.line.name}</b>, d.what, <Tag key="t" tone={d.r.added ? 'positive' : d.r.savedOnly ? 'warning' : 'danger'}>{d.r.added ? 'Added' : d.r.savedOnly ? 'Only in Nexus' : 'Refused'}</Tag>, <span key="w" className="am-sub">{addedWords(d.r, { currency: d.line.currency })}</span>] }))} /> : (
        <div className="am-col am-gap">
          {kw ? <div className="am-three"><Field label="Where" hint={target ? 'Picked for you: a campaign of the same product' : undefined}><Listbox width="100%" searchable value={group} emptyIsPlaceholder placeholder={groups ? 'Pick an ad group' : 'Reading the ad groups…'} onChange={setGroup} options={(groups ?? []).map((g) => ({ value: g.id, label: g.campaign.name, description: g.name }))} /></Field><Field label="Match"><Listbox width="100%" value={match} onChange={setMatch} options={[{ value: 'EXACT', label: 'Exact' }, { value: 'PHRASE', label: 'Phrase' }, { value: 'BROAD', label: 'Broad' }]} /></Field><Field label="Bid" hint={startsLow(target, n ? Math.round(n * 100) : null) ?? 'What a click costs now'}><Input prefix={currencySymbol(cur)} inputMode="decimal" value={bid} onChange={(e) => setBid(e.target.value)} /></Field></div>
            : <div className="am-two-cards"><Field label="Where" hint="Only one ad group: open the campaign"><Listbox width="100%" value="c" onChange={() => {}} options={[{ value: 'c', label: 'The whole campaign it came from' }]} /></Field><Field label="How"><Listbox width="100%" value={blockMatch} onChange={setBlockMatch} options={[{ value: 'NEGATIVE_EXACT', label: 'Only this exact search' }, { value: 'NEGATIVE_PHRASE', label: 'Every search with these words' }]} /></Field></div>}
          {kw && <Checkbox checked={also} onChange={(e) => setAlso(e.target.checked)} label="Block it in the old campaigns too, so you do not pay twice" />}
          {kw && also && same > 0 && <p className="am-check"><Info size={14} aria-hidden /><span>{same === lines.length ? 'They come' : `${same} of them come`} from this campaign itself: there nothing is blocked, or the new keyword could not show.</span></p>}
          {(!kw || also) && camps && noPlace > 0 && <p className="am-check warn"><Info size={14} aria-hidden /><span>{noPlace} of them cannot be blocked: their campaign is not known at Amazon.</span></p>}
          <SummaryTable label="Searches" density="roomy" stackOnPhone columns={['Search', 'From', 'Clicks', 'Spend', 'Orders', kw ? 'New keyword' : 'Blocked']} align={[undefined, undefined, 'right', 'right', 'right', undefined]} rows={lines.slice(0, 40).map((r) => ({ id: r.key, cells: [<b key="q">{r.name}</b>, <span key="f" className="am-sub">{r.campaign?.name ?? '–'}</span>, count(r.numbers.clicks), money(r.numbers.spendCents, r.currency), count(r.numbers.orders), kw ? `${isProductNumber(r.name) ? 'Product' : { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' }[match]}, ${n ? money(Math.round(n * 100), cur) : '–'}` : isProductNumber(r.name) ? 'Product, in its ad group' : blockMatch === 'NEGATIVE_EXACT' ? 'Exact' : 'Phrase'] }))} />
        </div>
      )}
    </Modal>
  )
}
