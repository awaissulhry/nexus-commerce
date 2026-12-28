'use client'

/** Keywords, or blocked words, in two panels: ideas or typing on the left, what goes into the campaign on the right. */
import { useEffect, useMemo, useState } from 'react'
import { Check, MousePointerClick, Plus, Trash2, X } from 'lucide-react'
import { EmptyState, Listbox, Tabs } from '@/design-system/components'
import { Button, Tag, Textarea, ToolbarButton } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { unitsOf } from '../../campaigns/_manager/format'
import { read } from '../../rules-automation/_maker/api'
import { addWords, bidWhy, hasWord, MATCH_WORDS, typedWords, type Block, type Match, type Product, type Word } from './plans'
import { ideasOf, type Idea, type WireIdea } from './words'
import { MoneyCell } from './parts'

interface Common { currency: string; height?: number }
interface WordsProps extends Common { value: readonly Word[]; onChange: (v: Word[]) => void; ideas: readonly Idea[]; reading?: boolean; kinds?: readonly Match[]; /** The start bid of the campaign: a word without a bid of its own takes it. */ bid?: string; /** All words share the bid of the campaign. */ oneBid?: string; /** The least the shop takes for a word. */ least?: number; /** Where ideas come from, before there are any. */ first?: string }

export function WordsPanel({ value, onChange, ideas, reading, kinds = ['BROAD', 'PHRASE', 'EXACT'], bid = '', oneBid, least, first = 'Add products first: the ideas come from their sales and their titles.', currency, height = 190 }: WordsProps) {
  const [tab, setTab] = useState('ideas'), [match, setMatch] = useState<Match>(kinds[0]!), [own, setOwn] = useState(''), [text, setText] = useState('')
  useEffect(() => { if (!kinds.includes(match)) setMatch(kinds[0]!) }, [kinds, match])
  const put = (list: ReadonlyArray<{ text: string; bidCents?: number | null }>) => onChange(addWords(value, list.map((w): Word => ({ text: w.text, match, bid: oneBid != null ? '' : own.trim() || (w.bidCents ? (w.bidCents / unitsOf(currency)).toFixed(2) : '') }))))
  const left = ideas.filter((i) => !hasWord(value, { text: i.text, match })), typed = typedWords(text), bad = own.trim() ? bidWhy(own, currency, least) : null
  return (
    <div className="ads-pick-room mk-pick"><div className="ads-pick">
      <div className="ads-pick-l">
        <Tabs ariaLabel="Add keywords" tabs={[{ id: 'ideas', label: 'Ideas' }, { id: 'type', label: 'Type or paste' }, { id: 'lists', label: 'My lists' }]} active={tab} onChange={setTab} />
        <div className="ads-pick-tools">
          <Listbox size="sm" width={120} ariaLabel="Match" value={match} onChange={(m) => setMatch(m as Match)} options={kinds.map((k) => ({ value: k, label: MATCH_WORDS[k] }))} />
          {oneBid == null && <MoneyCell aria="Bid for the words you add" currency={currency} value={own} placeholder={bid || '0.40'} onChange={setOwn} bad={bad} />}
          <span className="ads-grow" />
          <Button size="sm" heldReason={bad ? 'The bid is not right' : tab === 'type' ? (typed.length ? null : 'Type a word first') : tab === 'ideas' && left.length ? null : 'Nothing to add here'} onClick={() => { if (tab === 'type') { put(typed.map((t) => ({ text: t }))); setText('') } else put(left) }}>{tab === 'type' ? (typed.length ? `Add ${typed.length}` : 'Add') : 'Add all'}</Button>
        </div>
        {tab === 'type' ? <div className="mk-paste" style={{ minHeight: height }}><Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="One word or search on each line" aria-label="Keywords to add" /></div>
          : <ul className="ads-pick-list" data-lines="" style={{ height }} aria-label="Ideas for keywords">
            {tab === 'lists' ? <li className="ads-pick-fill"><EmptyState title="Lists of words: planned" description="Nexus keeps no lists of words yet. Paste one in “Type or paste”." /></li>
              : !ideas.length ? <li className="ads-pick-fill"><EmptyState title={reading ? 'Looking for ideas' : 'No ideas yet'} description={reading ? 'Nexus reads what your products were sold by.' : first} /></li>
              : ideas.map((i) => <li key={i.text} className="ads-pick-row"><span className="nm">{i.text}<em>{i.from}{oneBid == null && i.bidCents ? ` · ${currencySymbol(currency)}${(i.bidCents / unitsOf(currency)).toFixed(2)}` : ''}</em></span><span className="do">{hasWord(value, { text: i.text, match }) ? <span className="added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" aria-label={`Add ${i.text}`} onClick={() => put([i])}><Plus size={12} aria-hidden /> Add</Button>}</span></li>)}
          </ul>}
      </div>
      <div className="ads-pick-r">
        <div className="rh"><b>{value.length} {value.length === 1 ? 'keyword' : 'keywords'}</b>{value.length > 0 && <Button size="xs" variant="quiet" onClick={() => onChange([])}><Trash2 size={12} aria-hidden /> Remove all</Button>}</div>
        <ul className="ads-pick-list" data-lines={value.length ? '' : undefined} style={{ minHeight: height + 45 }} aria-label="Keywords of the campaign">
          {value.length ? value.map((w, i) => <li key={`${w.text}|${w.match}`} className="ads-pick-row"><span className="nm">{w.text}</span><Tag>{MATCH_WORDS[w.match]}</Tag>{oneBid == null && <MoneyCell size="xs" aria={`Bid for ${w.text}`} currency={currency} value={w.bid} placeholder={bid || undefined} bad={w.bid.trim() ? bidWhy(w.bid, currency, least) : null} onChange={(b) => onChange(value.map((x, j) => (j === i ? { ...x, bid: b } : x)))} />}<ToolbarButton size="sm" icon={<X size={13} />} label={`Remove ${w.text}`} onClick={() => onChange(value.filter((_, j) => j !== i))} /></li>)
            : <li className="ads-pick-fill"><EmptyState icon={<MousePointerClick size={20} />} title="No keywords yet" description="Press Add in the list." /></li>}
        </ul>
        {oneBid != null && <p className="ads-small ads-sub mk-paste">All words of a campaign share its one bid{oneBid ? `, ${currencySymbol(currency)}${oneBid}` : ''}. After the start you can give each word its own.</p>}
      </div>
    </div></div>
  )
}

const BLOCK: ReadonlyArray<{ value: Block['match']; label: string }> = [{ value: 'EXACT', label: 'Exact' }, { value: 'PHRASE', label: 'Phrase' }]
/** `apart`: how many of them "keep them apart" set. They are counted here and can only go away with that choice. */
export function BlocksPanel({ value, onChange, height = 150 }: { value: readonly Block[]; onChange: (v: Block[]) => void; height?: number }) {
  const [match, setMatch] = useState<Block['match']>('EXACT'), [text, setText] = useState(''), typed = typedWords(text), hand = value.filter((b) => !b.auto), auto = value.length - hand.length
  return (
    <div className="ads-pick-room mk-pick"><div className="ads-pick">
      <div className="ads-pick-l">
        <div className="ads-pick-tools"><Listbox size="sm" width={120} ariaLabel="Block" value={match} onChange={(m) => setMatch(m as Block['match'])} options={[...BLOCK]} /><span className="ads-grow" /><Button size="sm" heldReason={typed.length ? null : 'Type a word first'} onClick={() => { onChange(addWords(value, typed.map((t): Block => ({ text: t, match })))); setText('') }}>{typed.length ? `Block ${typed.length}` : 'Block'}</Button></div>
        <div className="mk-paste" style={{ minHeight: height }}><Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="One word or search on each line" aria-label="Words to block" /></div>
      </div>
      <div className="ads-pick-r">
        <div className="rh"><b>{hand.length} blocked {hand.length === 1 ? 'word' : 'words'}</b>{hand.length > 0 && <Button size="xs" variant="quiet" onClick={() => onChange(value.filter((b) => b.auto))}><Trash2 size={12} aria-hidden /> Remove all</Button>}</div>
        <ul className="ads-pick-list" data-lines={hand.length ? '' : undefined} style={{ minHeight: height }} aria-label="Blocked words">
          {hand.length ? hand.map((b) => <li key={`${b.text}|${b.match}`} className="ads-pick-row"><span className="nm">{b.text}</span><Tag>{b.match === 'EXACT' ? 'Exact' : 'Phrase'}</Tag><ToolbarButton size="sm" icon={<X size={13} />} label={`Take ${b.text} away`} onClick={() => onChange(value.filter((x) => x !== b))} /></li>)
            : <li className="ads-pick-fill"><EmptyState title="No blocked words" description="The ad is not shown for a blocked word." /></li>}
        </ul>
        {auto > 0 && <p className="ads-small ads-sub mk-paste">And {auto} that keep your campaigns apart. They come and go with that choice.</p>}
      </div>
    </div></div>
  )
}

interface Suggest { keywords?: WireIdea[]; keywordSource?: string }
/** What these products were sold by, and their titles. A read that failed leaves the titles. */
export function useIdeas(market: string, products: readonly Product[], currency: string): { ideas: Idea[]; reading: boolean } {
  const asins = useMemo(() => [...new Set(products.flatMap((p) => (p.asin ? [p.asin] : [])))].slice(0, 100).sort().join(','), [products])
  const key = market && asins ? `${market}|${asins}` : '', [state, setState] = useState<{ of: string; got: Suggest }>({ of: '', got: {} })
  useEffect(() => {
    if (!key) return
    const stop = new AbortController(), t = setTimeout(() => { read<Suggest>(`ai-goals/suggest?asins=${encodeURIComponent(asins)}&marketplace=${encodeURIComponent(market)}`, stop.signal).catch((): Suggest => ({})).then((got) => { if (!stop.signal.aborted) setState({ of: key, got }) }) }, 400)
    return () => { clearTimeout(t); stop.abort() }
  }, [key, asins, market])
  const here = state.of === key && key !== ''
  return { ideas: useMemo(() => ideasOf(here ? state.got.keywords ?? [] : [], here && state.got.keywordSource === 'ngrams', products.map((p) => p.name), currency), [here, state, products, currency]), reading: key !== '' && !here }
}
