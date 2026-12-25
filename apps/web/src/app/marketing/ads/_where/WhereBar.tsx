'use client'

/**
 * The bar "Where": which channels, which markets, or single places. It stands in the head of every page that follows the
 * choice, always at the same place, and is the design system's folding filter panel.
 *
 *   Where  [a Amazon ×] [eBay ×] · [Italy ×]                    Clear   Together|By channel|By market   Show ▾
 *   ───────────────────────────────────────────────────────────────────────────────────────────────────────────
 *   Quick picks  (All) (Amazon and eBay) (Only Amazon) (Only eBay) (⚑ Germany)   + Save this pick
 *   Channels            Markets              Or mix single places
 *   [Amazon, eBay ▾]    [All markets ▾]      [Like Amazon Italy with eBay Germany… ▦]
 *   6 places, ads cost €10,546 in 30 days. …                                                            Clear
 *
 * Open or closed is remembered for the person, apart for phone and desktop; the first time it is closed. The lists come
 * from the places of this business; past seven options they have a search, and markets in more than one region stand under
 * headings with a tick of their own. While the list of places is read, or when that failed, the bar says so: the choice
 * itself still counts, because it stands in the address.
 */
import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Bookmark, Grid3x3, Plus } from 'lucide-react'
import { MultiSelect } from '@/design-system/components/MultiSelect'
import { Banner } from '@/design-system/components/Banner'
import { useNarrow } from '@/design-system/components/useNarrow'
import { FilterField, FilterPanel } from '@/design-system/patterns/FilterPanel'
import { Button, FilterChip, SegmentedControl, TokenChip } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AdsLink } from '../_frame/AdsLink'
import { ChannelMark } from './ChannelMark'
import { PlacesWindow } from './PlacesWindow'
import { forgetPick, listPicks, savePick } from './savedPicks'
import { useWhere, useWhereInAddress } from './WhereProvider'
import {
  channelName, channelsIn, costNote, hasRegions, listWords, marketName, marketsIn, pickOf, plainWhere, quickPicks, regionOf, samePick, shortList, whereFoot,
  whereShort, type WherePick, type WhereSplit,
} from './whereModel'
import styles from './where.module.css'

const OPEN_KEY = 'nexus.ads.where.open'
const SPLITS: Array<{ value: WhereSplit; label: string }> = [{ value: 'none', label: 'Together' }, { value: 'channel', label: 'By channel' }, { value: 'market', label: 'By market' }]
/** The list's first row, "All channels". The design system's own "Select all" would stand unticked while everything is shown. */
const ALL = '*'

function useOpen(phone: boolean): [boolean, (next: boolean) => void] {
  const key = `${OPEN_KEY}.${phone ? 'phone' : 'desk'}`
  const [open, setOpen] = useState(false)
  useEffect(() => { try { setOpen(window.localStorage.getItem(key) === '1') } catch { /* closed */ } }, [key])
  return [open, (next) => { setOpen(next); try { window.localStorage.setItem(key, next ? '1' : '0') } catch { /* for this visit */ } }]
}

/** A person's own picks, read when the bar is first open. */
function useOwnPicks(open: boolean) {
  const [picks, setPicks] = useState<WherePick[] | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!open) return
    let alive = true
    listPicks().then((p) => { if (alive) setPicks(p) }).catch((e: unknown) => { if (alive) setSaid(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [open, round])
  const act = async (work: () => Promise<void>) => { setSaid(null); try { await work() } catch (e) { setSaid(e instanceof Error ? e.message : String(e)) } setRound((n) => n + 1) }
  return { picks: picks ?? [], said, act }
}

/** A tick list where nothing ticked means all: the first row "All …" is ticked then, and ticking one market shows only that one. */
function PickList({ label, all, options, value, words, held, onChange }: {
  label: string; all: string; options: Array<{ value: string; label: ReactNode; words: string; note: string; group?: string }>
  value: readonly string[] | null; words: string; held: string | null; onChange: (next: string[] | null) => void
}) {
  const id = useId()
  const every = options.map((o) => o.value)
  return (
    <FilterField label={label} labelId={id} wide>
      <MultiSelect
        labelledBy={id}
        options={[
          { value: ALL, label: <b>{all}</b>, searchText: all },
          ...options.map((o) => ({ value: o.value, searchText: o.words, group: o.group, label: <>{o.label}{o.note && <span className="nds-ms-count">{o.note}</span>}</> })),
        ]}
        value={value ? [...value] : [ALL]}
        // "All …" ticked while something else was: everything. Anything ticked while "All …" was: only that.
        onChange={(next) => onChange(next.includes(ALL) && value !== null ? null : pickOf(next.filter((v) => v !== ALL), every))}
        formatLabel={() => (value ? words : all)}
        // Takes the list's own "Select all" away: "All …" is the first option.
        onSearch={noSearch}
        searchable={options.length > 7}
        heldReason={held}
      />
    </FilterField>
  )
}
const noSearch = () => {}

export interface WhereBarProps {
  /** The page can draw parts side by side: "Together · By channel · By market". */
  split?: boolean
  /** The page knows only these channels; the others have nothing here, and the bar says so. Default: every channel. */
  only?: readonly string[]
}

export function WhereBar({ split, only }: WhereBarProps) {
  const where = useWhere()
  useWhereInAddress()
  const phone = useNarrow()
  const [open, setOpen] = useOpen(phone)
  const [window_, setWindow] = useState(false)
  const { status, has } = useAuth()
  const mayKeep = status !== 'authed' || has('products.edit')
  const own = useOwnPicks(open)
  // A cross and "Clear" go away with what they take away: the keyboard goes on from the bar's own button.
  const root = useRef<HTMLElement>(null)
  // What the open bar adds to the page head: the button of the second menu keeps its place beside it (`frame.module.css`).
  useLayoutEffect(() => {
    const bar = root.current, band = bar?.closest<HTMLElement>('[data-ads-band]')
    if (!bar || !band) return
    const tell = () => { const line = bar.querySelector<HTMLElement>('.nds-fpanel-head'); band.style.setProperty('--ads-bar-more', `${Math.max(0, bar.offsetHeight - (line?.offsetHeight ?? 28) - 14)}px`) }
    const sizes = new ResizeObserver(tell); sizes.observe(bar); tell()
    return () => { sizes.disconnect(); band.style.removeProperty('--ads-bar-more') }
  }, [])
  const take = (next: Parameters<typeof where.set>[0]) => {
    where.set(next)
    window.setTimeout(() => { if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus() }, 50)
  }

  const { choice, list } = where
  const cards = list.answer?.channels ?? []
  const all = list.answer?.places ?? []
  const live = all.filter((p) => p.hasAds)
  const name = (c: string) => channelName(c, cards)
  const here = (c: string) => !only || only.includes(c)
  // The channels and markets a person can pick: those with ads, and those of the choice while the list is on its way.
  const channels = (list.answer ? channelsIn(live) : [...(choice.channels ?? [])]).filter(here)
  const markets = list.answer ? marketsIn(all) : [...(choice.markets ?? [])]
  const picked = choice.channels?.filter(here) ?? null
  const everyChannel = !choice.places && (picked === null || (channels.length > 0 && channels.every((c) => picked.includes(c))))
  const everyMarket = !choice.places && choice.markets === null
  const everything = everyChannel && everyMarket
  const held = list.state === 'reading' ? 'Reading the channels and markets…' : list.state === 'failed' ? 'The channels and markets were not read' : live.length === 0 ? 'No channel has ads yet' : null

  // ── the closed line: what you see, each part with a cross ──
  const chips = (items: Array<{ id: string; label: string; mark?: ReactNode; off: () => void }>, most: number) => (
    <>
      {items.slice(0, most).map((i) => (
        <TokenChip key={i.id} onRemove={i.off} removeLabel={`Take ${i.label} away`}><span className={styles.mark}>{i.mark}{i.label}</span></TokenChip>
      ))}
      {items.length > most && <Button size="xs" variant="link" onClick={() => setOpen(true)}>+{items.length - most} more</Button>}
    </>
  )
  const closed = (
    <span className={styles.chips}>
      {choice.places
        ? where.places.length
          ? chips(where.places.map((p) => ({ id: p.id, label: p.name, mark: <ChannelMark channel={p.channel} size={14} />, off: () => take({ places: rest(choice.places!, p.id) }) })), 4)
          : <b>{list.answer ? 'None of these places has ads' : `${choice.places.length} ${choice.places.length === 1 ? 'place' : 'places'}`}</b>
        : (
          <>
            {everyChannel ? <b>All channels</b> : chips((picked?.length ? picked : choice.channels ?? []).map((c) => ({ id: c, label: name(c), mark: <ChannelMark channel={c} size={14} />, off: () => take({ channels: rest(choice.channels!, c) }) })), 3)}
            <span aria-hidden>·</span>
            {everyMarket ? <b>All markets</b> : chips(choice.markets!.map((m) => ({ id: m, label: marketName(m), off: () => take({ markets: rest(choice.markets!, m) }) })), 3)}
          </>
        )}
    </span>
  )

  // ── the quick picks ──
  const now = plainWhere(choice, all)
  const isNow = (p: WherePick) => samePick(plainWhere(p.choice, all), now)
  const picks = list.answer ? [...quickPicks(live, cards), ...own.picks] : []
  const current = own.picks.find(isNow)
  const lookHere = { channels: choice.channels, markets: choice.markets, places: choice.places, split: 'none' as const }
  const keepHeld = mayKeep ? null : "You need 'Edit products' to save picks."
  const presets = picks.length > 0 && (
    <>
      <span className={styles.quiet}>Quick picks</span>
      {picks.map((p) => (
        <FilterChip key={p.id} size="md" pressed={isNow(p)} onClick={() => where.set({ channels: p.choice.channels, markets: p.choice.markets, places: p.choice.places })}>
          {p.own && <Bookmark size={12} role="img" aria-label="Yours:" className={styles.own} />}{p.label}
        </FilterChip>
      ))}
      {!picks.some(isNow) && where.places.length > 0 && (
        <Button size="sm" variant="link" heldReason={keepHeld} onClick={() => void own.act(() => savePick(where.words, lookHere))}><Plus size={13} aria-hidden /> Save this pick</Button>
      )}
      {current && <Button size="sm" variant="link" heldReason={keepHeld} onClick={() => void own.act(() => forgetPick(current.id))}>Forget “{current.label}”</Button>}
      {own.said && <span className={styles.quiet} role="status">{own.said}</span>}
    </>
  )

  const show = split && (
    <SegmentedControl size="sm" ariaLabel="Show" value={choice.split} onChange={(v) => where.set({ split: v as WhereSplit })} options={SPLITS} />
  )
  const foot = whereFoot(where, list.answer?.window.days ?? 30, cards)
  const others = only ? channelsIn(live).filter((c) => !here(c)) : []
  const grouped = hasRegions(markets)
  const channelNote = (c: string) => {
    const mine = live.filter((p) => p.channel.toLowerCase() === c)
    const inMarkets = mine.filter((p) => !choice.markets || (p.market !== null && choice.markets.includes(p.market)))
    // Its ads cost something, but in no market we could name: that is not "No ads".
    return !inMarkets.length && mine.some((p) => p.market === null) ? 'Without a market' : costNote(inMarkets)
  }
  const inChannels = (m: string) => all.filter((p) => p.market === m && (!choice.channels || choice.channels.includes(p.channel.toLowerCase())))

  return (
    <section ref={root} className={styles.bar} aria-label="Channels and markets">
      <span className="nds-vh" role="status">{where.words}</span>
      <FilterPanel
        title="Where"
        open={open}
        onOpenChange={setOpen}
        summary={closed}
        summaryShort={whereShort(everything ? { ...choice, channels: null } : choice, where, cards)}
        headEnd={!phone && show}
        presets={presets || undefined}
        // Closed on a phone, the line keeps its room for what is picked; "Clear" stands in the open bar.
        onReset={phone && !open ? undefined : () => take({ channels: null, markets: null, places: null })}
        resetLabel="Clear"
        resetDisabled={everything}
        labels={{ toggleName: (isOpen) => `${isOpen ? 'Hide' : 'Show'} channels and markets` }}
        footerExtra={(
          <p className={styles.foot}>
            {list.state === 'read'
              ? live.length === 0
                ? <>No channel has ads here yet. <AdsLink href="/marketing/ads/settings">Connect a channel</AdsLink></>
                : <><b>{foot.count}</b>{foot.text ? `, ${foot.text}` : ''} Your choice stays when you go to another page.{others.length > 0 && ` ${listWords(others.map(name))} ${others.length === 1 ? 'has' : 'have'} nothing on this page.`}</>
              : held}
          </p>
        )}
      >
        <PickList
          label="Channels" all="All channels" held={held}
          options={channels.map((c) => ({ value: c, words: name(c), note: channelNote(c), label: <span className={styles.mark}><ChannelMark channel={c} />{name(c)}</span> }))}
          value={choice.places || everyChannel ? null : picked}
          words={shortList((picked ?? []).map(name), 2)}
          onChange={(channelsNow) => where.set({ channels: channelsNow })}
        />
        <PickList
          label="Markets" all="All markets" held={held ?? (markets.length === 0 ? 'These channels do not say a market' : null)}
          options={markets.map((m) => ({ value: m, words: marketName(m), note: costNote(inChannels(m)), label: marketName(m), group: grouped ? regionOf(m) : undefined }))}
          value={choice.places ? null : choice.markets}
          words={shortList((choice.markets ?? []).map(marketName), 3)}
          onChange={(marketsNow) => where.set({ markets: marketsNow })}
        />
        <FilterField label="Or mix single places" wide>
          <Button block wrap className={styles.places} heldReason={held} aria-haspopup="dialog" onClick={() => setWindow(true)}>
            <span className={choice.places ? styles.placesOn : undefined}>{choice.places ? (where.places.length ? shortList(where.places.map((p) => p.name), 2) : 'None') : 'Like Amazon Italy with eBay Germany…'}</span>
            <Grid3x3 size={14} aria-hidden />
          </Button>
        </FilterField>
        {phone && show && <FilterField label="Show" wide>{show}</FilterField>}
      </FilterPanel>
      {list.state === 'failed' && (
        <Banner tone="warning" title="The list of channels and markets was not read" action={<Button size="sm" onClick={list.retry}>Try again</Button>}>
          {list.error} The page still shows your choice.
        </Banner>
      )}
      {only && list.answer && live.length > 0 && !where.channels.some(here) && (
        <Banner tone="info" title={`${listWords(where.channels.map(name)) || 'This choice'} ${where.channels.length > 1 ? 'have' : 'has'} nothing on this page`}
          action={<Button size="sm" wrap onClick={() => where.set({ channels: [...only], markets: null })}>Show {listWords(only.map(name))}</Button>} />
      )}
      {window_ && <PlacesWindow places={live} cards={cards} days={list.answer?.window.days ?? 30} value={where.places.map((p) => p.id)} onClose={() => setWindow(false)} onPick={(places) => { where.set({ places }); setWindow(false) }} />}
    </section>
  )
}

/** A list without one part; the last one taken away is "all", never nothing. */
function rest(xs: readonly string[], x: string): string[] | null {
  const kept = xs.filter((y) => y !== x)
  return kept.length ? kept : null
}
