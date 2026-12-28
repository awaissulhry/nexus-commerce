'use client'

/** "Copy from": portfolio → campaign → ad group, or a set of before. What is ticked are ad groups; the lines above follow them. */
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Moon, Search } from 'lucide-react'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Button, Input, ToolbarButton } from '@/design-system/primitives'
import { NotRead, ReadingLines } from '../../_parts/states'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { count, money } from '../../campaigns/_manager/format'
import type { Read } from '../_makers/api'
import { Card, Planned } from '../_makers/parts'
import { TriTick } from '../_makers/TriTick'
import type { SavedSet, Sets, SourceTree } from '../_start/sets'
import { findIn, groupsOf, otherKind, type Picked } from './copy'

const n = (k: number, one: string, more: string) => `${count(k)} ${k === 1 ? one : more}`
export function Source({ market, markets, onMarket, tree, picked, onPicked, sets, onSet, sum, orphans, low, currency }: { market: string; markets: readonly string[]; onMarket: (m: string) => void; tree: Read<SourceTree>; picked: readonly string[]; onPicked: (ids: string[]) => void; sets: Sets; onSet: (s: SavedSet) => void; sum: Picked; orphans: number; low: number; currency: string }) {
  const [find, setFind] = useState(''), [open, setOpen] = useState<string[]>([]), on = useMemo(() => new Set(picked), [picked]), cash = (v: number) => money(Math.round(v * 100), currency)
  const list = tree.data ? findIn(tree.data, find) : [], flip = (ids: readonly string[], v: boolean) => { const s = new Set(picked); for (const id of ids) { if (v) s.add(id); else s.delete(id) } onPicked([...s]) }
  // A portfolio with something ticked in it is open from the start; the person can close it.
  const isOpen = (id: string, some: boolean) => (open.includes(`-${id}`) ? false : open.includes(id) || !!find.trim() || (some && id.startsWith('p:'))), turn = (id: string, now: boolean) => setOpen((o) => [...o.filter((x) => x !== id && x !== `-${id}`), now ? `-${id}` : id])
  return (
    <Card step={1} done={sum.campaigns.length > 0} title="Copy from" sub="Portfolios, campaigns, or only some ad groups. Or a set you saved." right={<Listbox size="sm" width={240} ariaLabel="My saved sets" value="" emptyIsPlaceholder placeholder={sets.state === 'notRead' ? 'Your sets could not be read' : 'My saved sets'} emptyLabel="No sets for this market" onChange={(id) => { const s = sets.items?.find((x) => x.id === id); if (s) onSet(s) }} options={(sets.items ?? []).map((s) => ({ value: s.id, label: s.name, disabled: !!tree.data && !groupsOf(tree.data, s.sourceCampaignIds).length, trailing: tree.data && !groupsOf(tree.data, s.sourceCampaignIds).length ? 'Its campaigns are gone' : `${s.sourceCampaignIds.length} campaigns` }))} />}>
      <div className="ads-two"><Field label="Market"><Listbox width="100%" ariaLabel="Market to copy from" value={market} placeholder="Pick a market" onChange={onMarket} options={markets.map((m) => ({ value: m, label: MARKET_NAME[m] ?? m }))} /></Field><Field label="Find"><Input leadingIcon={<Search size={14} />} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Campaign or portfolio" /></Field></div>
      {tree.state === 'notRead' && !tree.data ? <NotRead what="Your campaigns" onRetry={tree.again}>Nothing was changed.</NotRead> : !tree.data ? <ReadingLines rows={6} label="your campaigns" /> : !list.length ? <p className="ads-sub">{find.trim() ? `Nothing with “${find.trim()}”.` : 'No campaigns in this market yet.'}</p>
        : <div className="mk-tree" role="tree" aria-label="Campaigns to copy">{list.map((p) => {
          const can = p.campaigns.filter((c) => !otherKind(c)), ids = can.flatMap((c) => c.adGroups.map((g) => g.id)), some = ids.some((id) => on.has(id)), all = ids.length > 0 && ids.every((id) => on.has(id)), key = `p:${p.portfolioId ?? ''}`, o = isOpen(key, some), name = p.portfolioId ? p.name : 'No portfolio', k = p.campaigns.filter((c) => c.adGroups.some((g) => on.has(g.id))).length
          return <div key={key} role="treeitem" aria-expanded={o} aria-selected={all}><div className="r" data-d="0"><ToolbarButton size="sm" icon={o ? <ChevronDown size={14} /> : <ChevronRight size={14} />} label={o ? `Close ${name}` : `Open ${name}`} onClick={() => turn(key, o)} /><TriTick on={all} some={some} disabled={!ids.length} onChange={(v) => flip(ids, v)} label={<b>{name}</b>} /><span className="ads-small ads-sub ads-keep">{k} of {n(p.campaigns.length, 'campaign', 'campaigns')}</span></div>
            {o && p.campaigns.map((c) => {
              const other = otherKind(c), mine = other ? [] : c.adGroups.map((g) => g.id), cs = mine.some((id) => on.has(id)), ca = mine.length > 0 && mine.every((id) => on.has(id)), g = isOpen(c.id, false)
              return <div key={c.id}><div className="r" data-d="1"><ToolbarButton size="sm" icon={g ? <ChevronDown size={14} /> : <ChevronRight size={14} />} label={g ? `Hide the ad groups of ${c.name}` : `Show the ad groups of ${c.name}`} onClick={() => turn(c.id, g)} /><TriTick on={ca} some={cs} disabled={!mine.length} onChange={(v) => flip(mine, v)} label={c.name} />{mine.length ? <><span className="n">{n(c.positives, 'word', 'words')}</span><span className="n">{count(c.negatives)} blocked</span></> : <span className="n wide">{other ? `${other}: only Sponsored Products can be copied` : 'No ad group: nothing to copy'}</span>}<span className="n">{c.dailyBudget == null ? '–' : `${cash(c.dailyBudget)} a day`}</span></div>
                {g && c.adGroups.map((x) => <div key={x.id} className="r" data-d="2"><TriTick on={!other && on.has(x.id)} some={false} disabled={!!other} onChange={(v) => flip([x.id], v)} label={`Ad group ${x.name}`} /><span className="n">{n(x.positives, 'word', 'words')}</span></div>)}</div>
            })}</div>
        })}</div>}
      {sum.campaigns.length > 0 && <div className="ads-row"><p className="ads-sub ads-grow">{n(sum.campaigns.length, 'campaign', 'campaigns')}, {n(sum.groups.length, 'ad group', 'ad groups')}, {n(sum.words, 'word', 'words')}, {count(sum.blocked)} blocked, {n(sum.ads, 'product ad', 'product ads')}. The old ones may spend {cash(sum.day)} a day.{sum.part && ' Only a part of a campaign is ticked: its copy gets only that part.'}{orphans > 0 && ` ${n(orphans, 'of the lines is', 'of the lines are')} not at Amazon any more: they are copied all the same.`}</p><Button size="sm" onClick={() => onPicked([])}>Clear</Button></div>}
      {low > 0 && <Banner tone="warning" icon={<Moon size={16} aria-hidden />} title={`${n(low, 'bid is', 'bids are')} at the lowest now`}>A copy takes the bid of this moment. When an hourly plan holds a bid low just now, the copy gets that low bid too: give the copies a bid of their own in “Look”. Taking your normal bid by itself: <Planned /></Banner>}
    </Card>
  )
}
