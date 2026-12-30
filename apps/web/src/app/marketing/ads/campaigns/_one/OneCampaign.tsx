'use client'

/**
 * The page of one campaign (every kind, Amazon and eBay) or of one ad group: a line of facts, six numbers, and its tabs.
 * The lists are the ones of the Ad Manager with a scope (`_manager/LevelList.tsx`), so a bid, a filter, "Look and save"
 * and every window work here as there.
 *
 *   head       GET /advertising/one/campaign|group/:id   facts, numbers, counts
 *   about      …/about                                   its product, the other campaigns of it; read when the page stands
 *   the tab    a list of the Ad Manager, or its own part (`Settings`, `Automation`, `Blocked`, `History`)
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Copy, ExternalLink, Info, Pencil, Plus, RefreshCw, Users } from 'lucide-react'
import type { AdsManagerAdLine, AdsManagerKeywordLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import type { AdsOneAbout, AdsOneCampaign, AdsOneGroup } from '@nexus/shared/ads-one'
import { adsMarketName } from '@nexus/shared/ads-places'
import { Banner, EmptyState, Menu, Tabs, ToolbarButton, type MenuItemDef } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, ChannelMark } from '../../_frame'
import { heldWhy, isBrand, isTest, shopHeldWhy, type Step } from '../_manager/changes'
import { dayWords } from '../_manager/format'
import { HeadDates } from '../_manager/HeadDates'
import { useLevelList, type Scope } from '../_manager/LevelList'
import { metricsOf, twoLines, type MetricKey } from '../_manager/overview'
import { Name, NotRead, Reading, Steady } from '../_manager/parts'
import { getJson, onePath, useRead } from '../_manager/read'
import { isLine, type Row } from '../_manager/rows'
import { post, type Outcome } from '../_manager/send'
import { Stamps } from '../_manager/stamps'
import { NONE, Tiles, TilesReading } from '../_manager/Tiles'
import type { EbayListing } from '../_manager/ebayListings'
import type { ManagerView } from '../_manager/view'
import { FactBar } from './FactBar'
import { listingOf } from './listings'
import { oneTiles, shortName } from './numbers'
import { readWords } from './unread'
import { openShop } from './settings'
import { KIND_LONG, LEVEL_OF, TAB_WORDS, campaignTabs, groupTabs, isId, type Tab } from './tabs'
import { useAskedDays, useRecord } from './useRecord'
import type { WordsKind } from './windows/words'
import '../_manager/manager.css'
import './one.css'
import { serverWords } from '../../_shared/serverWords'

const later = <P extends object>(load: () => Promise<React.ComponentType<P>>, label: string) => dynamic(load, { ssr: false, loading: () => <Reading rows={6} label={label} /> })
const pop = <P extends object>(load: () => Promise<React.ComponentType<P>>) => dynamic(load, { ssr: false })
const ManagerGraph = dynamic(() => import('../_manager/ManagerGraph').then((m) => m.ManagerGraph), { ssr: false, loading: () => <Skeleton height={290} /> })
const Blocked = later(() => import('./Blocked').then((m) => m.Blocked), 'the blocked words')
const Settings = later(() => import('./Settings').then((m) => m.Settings), 'the settings')
const GroupSettings = later(() => import('./Settings').then((m) => m.GroupSettings), 'the settings')
const AmazonAutomation = later(() => import('./Automation').then((m) => m.AmazonAutomation), 'the automation')
const EbayAutomation = later(() => import('./Automation').then((m) => m.EbayAutomation), 'the automation')
const History = later(() => import('./History').then((m) => m.History), 'the history')
const AddWordsWindow = pop(() => import('./windows/AddWordsWindow').then((m) => m.AddWordsWindow))
const AddProductsWindow = pop(() => import('./windows/AddProductsWindow').then((m) => m.AddProductsWindow))
const AddListingsWindow = pop(() => import('./windows/AddListingsWindow').then((m) => m.AddListingsWindow))
const GroupWindow = pop(() => import('./windows/GroupWindow').then((m) => m.GroupWindow))
const CampaignNameWindow = pop(() => import('./windows/SmallQuestions').then((m) => m.CampaignNameWindow))
const GiveBackWindow = pop(() => import('./windows/SmallQuestions').then((m) => m.GiveBackWindow))
const RateWindow = pop(() => import('../_manager/windows/EbayWindows').then((m) => m.RateWindow))
const TakeOutWindow = pop(() => import('../_manager/windows/EbayWindows').then((m) => m.TakeOutWindow))
const CostWindow = pop(() => import('../_manager/windows/EbayWindows').then((m) => m.CostWindow))
const MatchWindow = pop(() => import('../_manager/windows/EbayWindows').then((m) => m.MatchWindow))

const ADS = '/marketing/ads', ALL = 'on,sleeping,paused,draft,archived,ended'
type Win =
  | { kind: 'words'; what: WordsKind; start?: { group: string | null; words: Array<{ word: string; bidCents?: number | null }> } }
  | { kind: 'products' | 'listings' | 'group' | 'rename' | 'giveback' } | { kind: 'rates' | 'out'; list: EbayListing[] } | { kind: 'cost' | 'match'; l: EbayListing }
/** Where each list starts: the dearest line first, a hundred on a page, so that most campaigns stand on one. */
const start = (_tab: Tab): Partial<ManagerView> => ({ sort: 'spend', dir: 'desc', size: 100 })
const IDEAS_FOR = 10
/** eBay gives ideas for bids only there. */
const IDEAS_IN = new Set(['DE', 'UK', 'GB', 'AU', 'US'])

export function OneCampaign({ id, groupId, channel }: { id: string; groupId?: string; channel: 'AMAZON' | 'EBAY' }) {
  const router = useRouter(), phone = useCardList(), ebay = channel === 'EBAY', inGroup = !!groupId, shop = ebay ? 'eBay' : 'Amazon'
  // ── what the page is about ──
  const asked0 = useAskedDays(), [days, setDays] = useState<ManagerView['days']>(asked0)
  const read = useRead<AdsOneCampaign | AdsOneGroup>(onePath(inGroup ? `group/${encodeURIComponent(groupId!)}` : `campaign/${encodeURIComponent(id)}`, days))
  const head = read.data, line = head ? (head.of === 'group' ? head.campaign : head.line) : null, group = head?.of === 'group' ? head.line : null
  // The tabs of a campaign of Amazon are known before it is read, so its list is asked at the same time.
  const has = inGroup ? groupTabs(channel) : line ? campaignTabs(line.kind) : ebay ? null : campaignTabs('sp_manual')
  const { tab, view, set, go, asked } = useRecord(has, start)
  useEffect(() => { setDays(view.days) }, [view.days?.from, view.days?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const about = useRead<AdsOneAbout>(head && !inGroup ? onePath(`campaign/${encodeURIComponent(line!.id)}/about`, days) : null).data
  const campaignId = line?.id ?? id, over = line?.status === 'archived' || line?.status === 'ended', kind = line?.kind, smart = kind === 'ebay_smart', general = kind === 'ebay_general', rule = line?.settings?.rateBy === 'by_rule'

  // ── its list ──
  const level = LEVEL_OF[tab]
  const query = useMemo((): Record<string, string> => ({ ...(inGroup ? { group: group?.id ?? groupId! } : { campaign: campaignId }), ...(over && level !== 'searches' ? { status: ALL } : {}) }), [inGroup, group?.id, groupId, campaignId, over, level])
  const wantsGroups = !inGroup && !!head && (head.counts.groups ?? 0) > 1 && (level === 'keywords' || level === 'searches' || level === 'ads' || tab === 'blocked')
  const groups = useRead<{ lines: Array<{ id: string; name: string }> }>(wantsGroups ? `/advertising/manager/lines?${new URLSearchParams({ level: 'groups', campaign: campaignId, size: '200', status: ALL, sort: 'name', dir: 'asc' })}` : null)
  const names = useMemo(() => groups.data?.lines ?? (head && (head.counts.groups ?? 2) < 2 ? [] : null), [groups.data, head])
  const scope = useMemo((): Scope => ({ in: inGroup ? 'group' : 'campaign', id: group?.id ?? campaignId, name: group?.name ?? line?.name ?? '', channel, market: line?.market ?? null, groups: names }), [inGroup, group?.id, group?.name, campaignId, line?.name, line?.market, channel, names])
  const [win, setWin] = useState<Win | null>(null), opener = useRef<HTMLElement | null>(null)
  const show = (w: Win) => { opener.current = document.activeElement as HTMLElement | null; setWin(w) }
  const shut = () => { setWin(null); window.setTimeout(() => { if (document.activeElement === document.body && opener.current?.isConnected) opener.current.focus({ preventScroll: true }) }, 60) }

  // Amazon's own idea of each bid stands under the bid; eBay's is asked with a button. Amazon is asked once for each ad group and
  // Nexus keeps the answer for six hours; a campaign with very many ad groups shows it in the window of the bid only.
  const amazonIdeas = useRead<{ rows: Array<{ targetId: string; mid: number | null }> }>(!ebay && head && tab === 'keywords' && !over && !shopHeldWhy(line!) && !isTest(line!) && (inGroup || (head.counts.groups ?? 0) <= IDEAS_FOR) ? `/advertising/bids/suggested?${new URLSearchParams(inGroup ? { adGroupId: group!.id } : { campaignId })}` : null).data
  const [ebayIdeas, setEbayIdeas] = useState<{ ideas: Map<string, number> | null; busy: boolean; error: string | null }>({ ideas: null, busy: false, error: null })
  const ideas = useMemo(() => ebayIdeas.ideas ?? (amazonIdeas ? new Map(amazonIdeas.rows.flatMap((r) => (r.mid != null ? [[r.targetId, r.mid] as const] : []))) : undefined), [amazonIdeas, ebayIdeas.ideas])
  const rate = useMemo(() => (general ? { by: line!.settings!.rateBy, pct: line!.settings!.rateBy === 'shop' ? (head as AdsOneCampaign).ebay?.rateCapPct ?? line!.settings!.ratePct : line!.settings!.ratePct } : undefined), [general, line, head])

  const headAgain = read.again, [stamp, setStamp] = useState(0)
  // A window wrote: the head, and what the open tab reads by itself, are asked again. A yes or a no in a list of questions asks only the head.
  const changedHere = useCallback((_o?: readonly Outcome[]) => { headAgain(); setStamp((n) => n + 1) }, [headAgain]), answered = useCallback(() => headAgain(), [headAgain])
  const off = line ? shopHeldWhy(line) ?? (over ? 'It is over: nothing of it can change any more' : null) : 'Reading the campaign', listingsHeld = off ?? (rule ? 'eBay picks the listings of this campaign by its rule' : null)
  const adsOf = (rows: Row[]) => rows.filter(isLine).map((r) => r.line).filter((l): l is AdsManagerAdLine => l.level === 'ads'), searchesOf = (rows: Row[]) => rows.filter(isLine).map((r) => r.line).filter((l): l is AdsManagerSearchLine => l.level === 'searches')
  const wordsFrom = (what: WordsKind, ls: AdsManagerSearchLine[]) => show({ kind: 'words', what, start: { group: ls[0]?.group?.id ?? null, words: ls.map((l) => ({ word: l.name, bidCents: l.numbers.cpcCents })) } })
  const extra = {
    act: (what: string, row: Row): boolean => {
      if (!isLine(row)) return false
      if (row.line.level === 'ads' && ebay && ['rate', 'cost', 'match'].includes(what)) { const l = listingOf(row.line); show(what === 'rate' ? { kind: 'rates', list: [l] } : { kind: what as 'cost', l }); return true }
      if (row.line.level === 'searches' && ebay && (what === 'keyword' || what === 'block')) { wordsFrom(what === 'keyword' ? 'keywords' : 'block', [row.line]); return true }
      return false
    },
    menu: (row: Row): MenuItemDef[] => {
      if (!isLine(row) || !ebay) return undefined as unknown as MenuItemDef[]
      const l = row.line
      if (l.level === 'searches') { const ok = l.state === 'new' && !off && !smart, why = smart ? { description: 'Here eBay finds the searches' } : {}; return [{ id: 'k', label: 'Make it a keyword…', disabled: !ok, ...why, onSelect: () => wordsFrom('keywords', [l]) }, { id: 'b', label: 'Block it…', disabled: !ok, ...why, onSelect: () => wordsFrom('block', [l]) }] }
      if (l.level !== 'ads') return undefined as unknown as MenuItemDef[]
      const own = listingsHeld ? { disabled: true, description: listingsHeld } : {}
      return [...(general && !rule ? [{ id: 'r', label: 'Change the rate…', onSelect: () => show({ kind: 'rates', list: [listingOf(l)] }), ...(rate?.by === 'shop' ? { disabled: true, description: 'eBay sets the rate of each listing' } : own) }] : []), { id: 'w', label: 'Its numbers', onSelect: () => list.open({ kind: 'ad', line: l, all: [l] }) }, ...(l.shopItem ? [{ id: 'e', label: 'See it at eBay', href: `https://www.ebay.${({ DE: 'de', FR: 'fr', ES: 'es', UK: 'co.uk', GB: 'co.uk', US: 'com' } as Record<string, string>)[l.market ?? ''] ?? 'it'}/itm/${l.shopItem}`, target: '_blank' as const }] : []), { id: 'sep', separator: true } as MenuItemDef, { id: 't', label: 'Take out of the campaign…', onSelect: () => show({ kind: 'out', list: [listingOf(l)] }), ...own }]
    },
    bulk: (rows: Row[]): ReactNode => {
      if (level === 'ads' && ebay) { const ls = adsOf(rows).map(listingOf); return <>{general && <Button size="sm" variant="primary" heldReason={listingsHeld ?? (rate?.by === 'shop' ? 'eBay sets the rate of each listing' : undefined)} onClick={() => show({ kind: 'rates', list: ls })}>Change rate of {ls.length}…</Button>}<Button size="sm" heldReason={listingsHeld ?? undefined} onClick={() => show({ kind: 'out', list: ls })}>Take out…</Button></> }
      if (level === 'searches' && ebay) { const ls = searchesOf(rows).filter((l) => l.state === 'new'), why = smart ? 'Here eBay finds the searches: you cannot bid on one or block one' : off ?? (ls.length ? undefined : 'Only new searches can be used here'); return <><Button size="sm" variant="primary" heldReason={why} onClick={() => wordsFrom('keywords', ls)}>Make {ls.length} {ls.length === 1 ? 'keyword' : 'keywords'}…</Button><Button size="sm" heldReason={why} onClick={() => wordsFrom('block', ls)}>Block {ls.length}…</Button></> }
      return null
    },
  }
  const askEbay = async () => {
    setEbayIdeas({ ideas: null, busy: true, error: null })
    const lines = list.rows.filter(isLine).map((r) => r.line).filter((l): l is AdsManagerKeywordLine => l.level === 'keywords'), out = new Map<string, number>()
    try {
      for (const g of new Set(lines.map((l) => l.group.id))) {
        const own = lines.filter((l) => l.group.id === g), { status, body } = await post({ method: 'POST', path: `/api/ebay-ads/campaigns/${encodeURIComponent(campaignId)}/keyword-bid-suggestions`, body: { adGroupId: g, keywords: own.map((l) => ({ text: l.name, matchType: l.match.toUpperCase() })) } })
        if (status >= 300) throw new Error(serverWords(body.error, { shop: 'eBay', status }))
        for (const s of (body as { suggestions?: { suggestedBids?: Array<{ keywordText?: string; suggestedBid?: { value?: string } }> } }).suggestions?.suggestedBids ?? []) { const l = own.filter((x) => x.name.toLowerCase() === s.keywordText?.toLowerCase()); for (const x of l) if (s.suggestedBid?.value != null) out.set(x.id, Math.round(Number(s.suggestedBid.value) * 100)) }
      }
      setEbayIdeas({ ideas: out, busy: false, error: out.size ? null : 'eBay has no idea for these keywords now.' })
    } catch (e) { setEbayIdeas({ ideas: null, busy: false, error: e instanceof Error ? e.message : String(e) }) }
  }
  /** The rate of every listing at once: they are read in one go, also from another tab. */
  const askRates = () => { void getJson<{ lines: AdsManagerAdLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'ads', campaign: campaignId, size: '200', sort: 'spend' })}`).then((a) => show({ kind: 'rates', list: a.lines.map(listingOf) })).catch(() => go('products')) }
  const add = (words: string, w: Win, why: string | null) => <Button size="sm" variant="primary" heldReason={why ?? undefined} onClick={() => show(w)}><Plus size={14} aria-hidden /> {words}</Button>
  const actions = level === 'keywords' ? <>{ebay && <Button size="sm" heldReason={ebayIdeas.busy ? 'Asking eBay' : line && !IDEAS_IN.has(line.market ?? '') ? 'eBay gives ideas only in Germany, Great Britain, Australia and the USA' : undefined} onClick={() => void askEbay()}><RefreshCw size={13} aria-hidden className={ebayIdeas.busy ? 'am-spin' : undefined} /> Get eBay’s ideas</Button>}{add('Add keywords', { kind: 'words', what: 'keywords' }, off)}</>
    : level === 'ads' ? (ebay ? add('Add listings', { kind: 'listings' }, listingsHeld ?? (kind === 'ebay_priority' ? 'Planned: Nexus cannot put a listing into an ad group of eBay yet. Do it in Seller Hub' : null)) : add('Add products', { kind: 'products' }, off))
      : level === 'groups' ? add('New ad group', { kind: 'group' }, off) : null
  const list = useLevelList({
    view, set, replace: () => {}, query, ready: !!level && !!has && (!!head || !ebay), phone, onlyEbay: ebay, testMode: line ? isTest(line) : false, scope, channels: [channel], onChanged: changedHere, actions, extra, rate, ideas,
    ...(ebay && level === 'ads' ? { noun: { one: 'listing', many: 'listings', search: 'Search a listing' } } : level === 'ads' ? { noun: { one: 'product', many: 'products', search: 'Search a product or SKU' } } : {}), without: smart && level === 'searches' ? ['act'] : undefined, sums: level === 'groups' ? head?.counts : undefined, all: head && level ? (head.counts as unknown as Record<string, number | null>)[level === 'ads' ? 'products' : level] ?? null : null,
  })

  // An old link can name one keyword by its id: the list is narrowed to its words, and the box shows them.
  const focus = asked.get('focus'), looked = useRef<string | null>(null)
  useEffect(() => {
    if (!focus || !isId(focus) || looked.current === focus || !head || (tab !== 'keywords' && tab !== 'blocked')) return
    looked.current = focus
    const find = async (): Promise<string | undefined> => {
      if (tab === 'blocked') return (await getJson<{ lines: Array<{ id: string; word: string }> }>(`/advertising/one/blocked?${new URLSearchParams(inGroup ? { group: group!.id } : { campaign: campaignId })}`)).lines.find((b) => b.id === focus)?.word
      for (let page = 1, pages = 1; page <= pages && page <= 20; page++) { const a = await getJson<{ lines: AdsManagerKeywordLine[]; page: { pages: number } }>(`/advertising/manager/lines?${new URLSearchParams({ ...query, level: 'keywords', size: '200', page: String(page), status: ALL })}`); const hit = a.lines.find((l) => l.id === focus); if (hit) return hit.name; pages = a.page.pages }
      return undefined
    }
    void find().then((q) => { if (q) set({ q }) }).catch(() => undefined)
  }, [focus, head, tab]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── the numbers above ──
  const goal = line?.settings?.targetAcosPct ?? null
  const tiles = useMemo(() => (head ? oneTiles({ n: head.line.numbers, currency: head.line.currency, summary: head.summary, ebay, about: inGroup ? null : about, goal: inGroup || ebay ? null : goal, offsite: kind === 'ebay_offsite' }) : null), [head, about, ebay, inGroup, goal, kind])
  const [lines, setLines] = useState<MetricKey[]>(['spend', '']), onGraph = useMemo(() => (head ? twoLines(metricsOf(head.summary), lines).map((m) => m.key) : []), [head, lines])
  const press = useCallback((key: MetricKey) => { setLines(onGraph.includes(key) ? onGraph : [key, onGraph[0]!]); set({ graph: true }) }, [onGraph, set])
  const hideGraph = useCallback(() => set({ graph: false }), [set]), graphOf = useMemo(() => (inGroup ? { entityId: group?.id ?? groupId! } : { campaignId }), [inGroup, group?.id, groupId, campaignId])

  // ── the head ──
  const near = about?.campaigns ?? [], at = near.findIndex((c) => c.id === line?.id), base = `${ADS}/${ebay ? 'ebay/' : ''}campaigns`, step = (by: number) => { const to = near[(at + by + near.length) % near.length]; if (to) router.push(`${base}/${to.id}${tab === has?.[0] ? '' : `?tab=${tab}`}`) }
  const open = list.open, change = (what: string) => open({ kind: 'change', ids: [campaignId], what })
  const again = () => { read.again(); list.again() }
  const menu: MenuItemDef[] = [
    { id: 'r', label: 'Read the numbers again', icon: <RefreshCw size={14} />, onSelect: again },
    ...(line && !inGroup ? [
      ebay ? { id: 'c', label: 'Copy the campaign…', icon: <Copy size={14} />, onSelect: () => open({ kind: 'copy', line }), ...(heldWhy(line) ? { disabled: true, description: heldWhy(line)! } : {}) } : { id: 'c', label: 'Copy the campaign…', icon: <Copy size={14} />, onSelect: () => router.push(`${ADS}/create/replicate?campaigns=${encodeURIComponent(campaignId)}${line.market ? `&market=${line.market}` : ''}`) },
      { id: 'n', label: 'Rename…', icon: <Pencil size={14} />, onSelect: () => show({ kind: 'rename' }), ...(off ? { disabled: true, description: off } : {}) },
    ] : []),
    ...(group ? [{ id: 'n', label: 'Rename…', icon: <Pencil size={14} />, onSelect: () => open({ kind: 'groupName', line: group }), ...(off || ebay ? { disabled: true, description: off ?? 'Nexus cannot change this of eBay yet' } : {}) }] : []),
    ...(line ? [{ id: 'l', label: `See it at ${shop}`, icon: <ExternalLink size={14} />, onSelect: () => openShop(line) }] : []),
    ...(line && !inGroup ? [{ id: 's', separator: true } as MenuItemDef, { id: 'x', label: ebay ? 'End for ever…' : 'Archive for ever…', onSelect: () => open({ kind: 'change', ids: [line.id], what: 'onoff', start: 'archive' }), ...(off ? { disabled: true, description: off } : {}) }] : []),
  ]
  const headButtons = <>
    {!inGroup && at >= 0 && near.length > 1 && <span className="am-walk"><ToolbarButton icon={<ChevronLeft size={15} />} label="The campaign before" onClick={() => step(-1)} /><span className="am-small am-sub am-near" title={about!.product!.name}>{at + 1} of {near.length} for {shortName(about!.product!.name)}</span><ToolbarButton icon={<ChevronRight size={15} />} label="The next campaign" onClick={() => step(1)} /></span>}
    <HeadDates days={view.days} onDays={(days) => set({ days })} />
    <Menu align="right" label="More" triggerProps={{ className: 'nds-btn sm' }} items={menu} />
  </>
  const name = group?.name ?? line?.name ?? (inGroup ? 'Ad group' : 'Campaign'), since = line?.settings?.starts
  const what = !line ? null : kind === 'ebay_offsite' ? `Offsite: on Google and other sites${line.market ? ` · ${adsMarketName(line.market)}` : ''}` : `${KIND_LONG[line.kind]}${line.market ? ` · ${adsMarketName(line.market)}` : ''}`
  const sub: ReactNode = !line ? <Skeleton width={260} /> : inGroup ? <>Ad group in <AdsLink className="am-link" href={`${base}/${line.id}`}>{line.name}</AdsLink>{head && readWords(head.summary)}</> : <>{what}{line.portfolio && <> · <AdsLink className="am-link" href={`${ADS}/portfolios/${line.portfolio.id}`}>{line.portfolio.name}</AdsLink></>}{since && <> · since {dayWords(since)} {since.slice(0, 4)}</>}{head && readWords(head.summary)}</>
  const page = (children: ReactNode) => <AdsPage title={<span className="am-title"><ChannelMark channel={ebay ? 'ebay' : 'amazon'} size={22} /><Name>{name}</Name></span>} subtitle={<Steady className="am-subline">{sub}</Steady>} crumb={line ? (inGroup ? `${line.name} › ${name}` : name) : name} actions={headButtons}><Stamps channels={[channel.toLowerCase()]} />{children}</AdsPage>
  if (read.error && !head) return page(read.missing ? <EmptyState title={inGroup ? 'This ad group is not here' : 'This campaign is not here'} description="It may belong to another business, or the link is old." action={<Button onClick={() => router.push(`${ADS}/campaigns?level=${inGroup ? 'groups' : 'campaigns'}`)}>See all {inGroup ? 'ad groups' : 'campaigns'}</Button>} /> : <NotRead what={inGroup ? 'This ad group' : 'This campaign'} why={read.error} again={() => read.again()} />)

  // ── the tab ──
  const counts = head?.counts, tabWords = (t: Tab) => (ebay && t === 'products' ? 'Listings' : general && t === 'settings' ? 'Rate and settings' : TAB_WORDS[t]), onSteps = (steps: Step[]) => open({ kind: 'review', own: true, steps })
  const allHref = `${ADS}/changelog${line ? `?campaign=${encodeURIComponent(line.id)}${ebay ? '&chs=ebay&mks=all' : ''}` : ebay ? '?chs=ebay' : ''}`
  const body = (): ReactNode => {
    if (level) return <>
      {ebayIdeas.error && level === 'keywords' && <Banner tone="info" title="No ideas from eBay">{ebayIdeas.error}</Banner>}
      {list.list}{list.notes}
      {ebay && level === 'searches' && <p className="am-help"><Info size={14} aria-hidden /><span>eBay gives searches as one block of 30 days, not by day.{smart && ' Here eBay finds the searches: you cannot bid on one or block one.'}</span></p>}
      {!ebay && level === 'groups' && <p className="am-help"><Info size={14} aria-hidden /><span>Amazon gives no numbers for an ad group. Nexus shares out the numbers of the campaign by the products in each group.</span></p>}
    </>
    if (!head || !line) return <Reading rows={8} label="this campaign" />
    switch (tab) {
      case 'blocked': return <Blocked stamp={stamp} line={line} group={group?.id ?? null} groups={names ?? []} view={view} set={set} phone={phone} onAdd={() => show({ kind: 'words', what: 'block' })} onChanged={changedHere} />
      case 'settings': return head.of === 'group' ? <GroupSettings head={head} onSave={onSteps} onFlip={() => open({ kind: 'run', to: head.line.status === 'on' || head.line.status === 'sleeping' ? 'pause' : 'on', lines: [head.line] })} onMore={() => open({ kind: 'run', to: 'archive', lines: [head.line] })} />
        : <Settings head={head} about={about} onSave={onSteps} onRates={askRates} onArchive={() => open({ kind: 'change', ids: [line.id], what: 'onoff', start: 'archive' })} onNewPortfolio={() => open({ kind: 'cap', line: null })} onProducts={() => go('products')} onCopy={() => open({ kind: 'copy', line })} />
      case 'automation': return ebay ? <EbayAutomation stamp={stamp} line={line} onSteps={onSteps} onChanged={answered} /> : <AmazonAutomation stamp={stamp} line={line} onOpen={open} onSteps={onSteps} onChanged={answered} />
      case 'audience': return <section className="am-card"><EmptyState icon={<Users size={22} />} title={<>Who buys <Tag>Planned</Tag></>} description="Here you will see new and old buyers of this campaign, and bid more for some of them. Amazon’s numbers for it are not connected yet." /></section>
      default: return <History stamp={stamp} of={inGroup ? 'group' : 'campaign'} id={group?.id ?? line.id} ebay={ebay} line={line} held={off} onSteps={onSteps} onChanged={answered} allHref={allHref} />
    }
  }
  const held = line ? heldWhy(line) : null
  return page(<>
    {line && isBrand(line) && !held && <Banner tone="info" title={`${KIND_LONG[line.kind]}: Nexus changes only Sponsored Products for now`} action={<Button size="sm" onClick={() => openShop(line)}><ExternalLink size={13} aria-hidden /> Open Amazon</Button>}>You see all numbers here. {line.limitPause ? `${line.limitPause.asks ? 'It is off, and nobody knows if Nexus or a person did it' : 'Nexus paused it at the month limit'}: you can turn it on again here. The budget` : 'On and off, budget'}, places, words and products you change at Amazon. Target ACoS, limits and “Nexus may write” stay in Nexus: those you can change.</Banner>}
    {line && held && <Banner tone="info" title={`Nexus only reads ${shop}${line.market ? ` ${adsMarketName(line.market)}` : ''}`} action={<Button size="sm" onClick={() => router.push('/marketing/ads/settings?tab=connections')}>Let Nexus write</Button>}>You see all numbers. Changes, rules and plans wait until writing is open{line.market ? ` for ${adsMarketName(line.market)}` : ''}.</Banner>}
    {line && isTest(line) && <Banner tone="warning" title="Test mode: nothing on this page goes to the shops">You can try every button. Changes stay in Nexus.</Banner>}
    {line && over && <Banner tone="info" title={line.status === 'archived' ? 'This campaign is archived for ever' : 'This campaign has ended for ever'}>You see its numbers and its history. Nothing of it can change any more.</Banner>}
    {read.error && <NotRead what="The newest numbers" why={`You see the numbers of before. ${read.error}`} again={() => read.again()} />}
    <p className="am-only-phone am-sub"><b>{name}</b><br />{sub}</p>
    {!inGroup && (head?.of === 'campaign' ? <FactBar head={head} onOpen={(w) => (w === 'shop' ? open({ kind: 'shop', line: head.line }) : w === 'giveback' ? show({ kind: 'giveback' }) : w === 'rate' && (rule || rate?.by === 'shop') ? go('settings') : w === 'rate' ? askRates() : change(w))} /> : <Skeleton height={46} />)}
    {tiles ? <Tiles tiles={tiles} width={150} days={head!.summary.comparison?.days ?? null} on={view.graph ? onGraph : NONE} onPress={press} /> : <TilesReading n={6} />}
    {view.graph && head && <ManagerGraph summary={head.summary} lines={lines} onLines={setLines} onHide={hideGraph} of={graphOf} marks={!ebay} few />}
    {has ? <Tabs ariaLabel={inGroup ? 'Ad group' : 'Campaign'} overflow="scroll" active={tab} onChange={(t) => go(t as Tab)} tabs={has.map((t) => { const n = t === 'keywords' || t === 'searches' || t === 'blocked' || t === 'products' || t === 'groups' ? counts?.[t] : undefined; return { id: t, label: tabWords(t), count: n ?? undefined, ...(t === 'audience' ? { flag: <Tag>Planned</Tag> } : {}) } })} /> : <Skeleton height={40} />}
    <div role="tabpanel" className="am-col am-gap" aria-label={tabWords(tab)}>{has ? body() : <Reading rows={8} label="this campaign" />}</div>
    {list.overlays}
    {line && win?.kind === 'words' && <AddWordsWindow kind={win.what} start={win.start} line={line} group={group ? { id: group.id, name: group.name } : null} days={view.days} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'products' && <AddProductsWindow line={line} group={group ? { id: group.id, name: group.name } : null} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'listings' && <AddListingsWindow line={line} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'group' && <GroupWindow line={line} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'rename' && <CampaignNameWindow line={line} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'giveback' && <GiveBackWindow line={line} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'rates' && <RateWindow list={win.list} testMode={isTest(line)} onClose={shut} onChanged={list.changed} />}
    {line && win?.kind === 'out' && <TakeOutWindow list={win.list} testMode={isTest(line)} onClose={shut} onChanged={list.changed} />}
    {win?.kind === 'cost' && <CostWindow l={win.l} onClose={shut} onDone={again} />}
    {win?.kind === 'match' && <MatchWindow l={win.l} onClose={shut} onDone={again} />}
  </>)
}
