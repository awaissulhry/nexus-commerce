'use client'

/** The lists of words that a person watches in one market: a list left, its words right. A list changes no bid. */
import { useState } from 'react'
import { AlertTriangle, CheckCircle2, ListPlus, Plus, Star, Trash2, Undo2 } from 'lucide-react'
import { Banner, Field, Listbox, Modal, PressableRow } from '@/design-system/components'
import { Button, Checkbox, Input, Tag, Textarea } from '@/design-system/primitives'
import { marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { ReadingRows } from '../_searches/parts'
import { useDetail } from '../_searches/useDetail'
import { plural } from '../_searches/words'
import { fits, type Row } from './rank'
import { addWords, bringSet, dropList, dropWords, makeList, markBrand, openWith, readTerms, readWords, renameList } from './rankApi'
import type { WordList } from './rankTypes'

const FROM: Readonly<Record<string, string>> = { manual: 'Made by hand', seeded: 'Made by Nexus', imported: 'Copied from another list' }
const wordsIn = (t: string): string[] => [...new Set(t.split(/[\n,;\t]+/).map((x) => x.trim()).filter(Boolean))]
interface Said { ok: boolean; words: string; back?: () => Promise<{ ok: boolean; words: string }> }

export function ListsWindow({ market, lists, error, rows, first, held, again, onClose }: {
  market: string; lists: WordList[] | null; error: string | null; rows: readonly Row[]; /** Words that wait to be put on a list. */ first: readonly string[]; held: string | null
  again: () => Promise<unknown>; onClose: () => void
}) {
  const land = marketName(market), [at, setAt] = useState<string | null>(null), l = lists?.find((x) => x.id === at) ?? lists?.find((x) => x.isDefault) ?? lists?.[0] ?? null
  const [name, setName] = useState(''), [edit, setEdit] = useState<string | null>(null), [paste, setPaste] = useState(first.join('\n')), [from, setFrom] = useState(''), [off, setOff] = useState<string[]>([]), [del, setDel] = useState(false), [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<Said | null>(null)
  const terms = useDetail(l?.id ?? null, readTerms, l?.words.join('|')), sources = useDetail(market, readWords), taken = (n: string, mine?: string) => !!lists?.some((x) => x.id !== mine && x.name.trim().toLowerCase() === n.trim().toLowerCase()), many = wordsIn(paste), nobid = rows.filter((r) => fits(r, 'nobid')).map((r) => r.q)
  const run = async (key: string, does: () => Promise<Said>) => { setBusy(key); setSaid(null); const out = await does(); await again(); setBusy(null); setSaid(out); return out.ok }
  const no = held ?? (busy ? 'One moment…' : null), go = (id: string) => { setAt(id); setOff([]); setEdit(null); setDel(false); setSaid(null) }

  const make = () => run('make', async () => { const o = await makeList(market, name.trim()); if (!o.ok) return { ok: false, words: o.words }; setName(''); setAt(o.data.watchlist.id); return { ok: true, words: `The list “${name.trim()}” is made. Now give it words.` } })
  const rename = () => run('name', async () => { const o = await renameList(l!.id, edit!.trim()); if (o.ok) setEdit(null); return { ok: o.ok, words: o.ok ? 'The name is saved.' : o.words } })
  const added = (o: Awaited<ReturnType<typeof addWords>>): Said => (o.ok ? { ok: true, words: `${plural(o.data.result.added, 'word')} added${o.data.result.duplicates ? `. ${o.data.result.duplicates} stood there already` : ''}.` } : { ok: false, words: o.words })
  const add = () => run('add', async () => { const s = added(await addWords(l!.id, many)); if (s.ok) setPaste(''); return s })
  const bring = () => run('bring', async () => { const w = sources.a, words = from === 'k' ? w?.exact ?? [] : from === 'h' ? w?.harvested ?? [] : nobid, s = added(from.startsWith('set:') ? await bringSet(l!.id, from.slice(4)) : await addWords(l!.id, words, from === 'k' ? 'keywords' : from === 'h' ? 'harvest' : 'no-bid')); if (s.ok) setFrom(''); return s })
  const take = () => run('off', async () => {
    const gone = (terms.a ?? []).filter((x) => off.includes(x.id)), id = l!.id, o = await dropWords(id, off)
    if (o.ok) setOff([])
    return { ok: o.ok, words: o.ok ? `${plural(gone.length, 'word')} off the list.` : o.words, ...(o.ok ? { back: async () => { const b = await addWords(id, gone.map((x) => x.term)); return { ok: b.ok, words: b.ok ? 'They are on the list again.' : b.words } } } : {}) }
  })
  const drop = () => run('del', async () => { const was = l!.name, o = await dropList(l!.id); setDel(false); if (o.ok) setAt(null); return { ok: o.ok, words: o.ok ? `The list “${was}” is deleted.${o.data.deleted.promoted ? ` The page opens with “${o.data.deleted.promoted}” now.` : ''}` : o.words } })
  const next = lists?.find((x) => x.id !== l?.id)?.name
  return (
    <Modal open size="xxl" initialFocus="dialog" onClose={onClose} title="Lists and words" subtitle={`A list says which words you watch in ${land}. It changes no bid.`}
      footer={del && l ? <><span className="ads-check warn ads-h-foot"><AlertTriangle size={15} aria-hidden /><span><b>Delete “{l.name}”?</b> Its {plural(l.words.length, 'word')} {l.words.length === 1 ? 'goes' : 'go'} off your list for good. No bid changes.{l.isDefault && next ? ` The page then opens with “${next}”.` : ''}</span></span><span className="ads-grow" /><Button onClick={() => setDel(false)}>Keep it</Button><Button variant="danger" heldReason={no} onClick={() => void drop()}><Swap now={busy === 'del' ? 'Deleting…' : 'Delete the list'} all={['Delete the list']} /></Button></>
        : <>{l && <Button variant="danger-outline" heldReason={no} onClick={() => setDel(true)}><Trash2 size={13} aria-hidden /> Delete this list…</Button>}<span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      {error && !lists ? <NotRead what="Your lists" onRetry={() => void again()}>{error}</NotRead> : !lists ? <ReadingRows label="your lists" n={4} /> : <div className="ads-r-lists">
        <div className="side"><h4 className="ads-h-group">My lists, {land}</h4>
          {lists.length ? <div className="ads-r-pick">{lists.map((x) => <PressableRow key={x.id} label={<span className="ads-two-line ads-h-long"><b>{x.name}</b><em>{plural(x.words.length, 'word')}{x.isDefault ? ', the page opens with it' : ''}</em></span>} onClick={() => go(x.id)} active={l?.id === x.id} />)}</div> : <p className="ads-sub">{land} has no list yet. A list belongs to one market.</p>}
          <Field label="New list" error={name && taken(name) ? 'You have a list with this name' : undefined}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Summer" /></Field>
          <Button heldReason={no ?? (!name.trim() ? 'Type a name first' : taken(name) ? 'You have a list with this name' : null)} onClick={() => void make()}><Plus size={13} aria-hidden /> <Swap now={busy === 'make' ? 'Making it…' : 'Make the list'} all={['Make the list']} /></Button></div>
        <div className="main">
          {said && <div className="ads-r-news"><Banner tone={said.ok ? 'success' : 'danger'} title={said.words} onDismiss={() => setSaid(null)} action={said.back && <Button size="sm" heldReason={no} onClick={() => void run('back', async () => said.back!())}><Undo2 size={13} aria-hidden /> Take back</Button>} /></div>}
          {held && <p className="ads-sub">{held}.</p>}
          {!l ? <p className="ads-sub">Make a list first. Then give it the words that matter to you.</p> : <>
            {edit !== null ? <div className="ads-row ads-r-name"><span className="ads-grow"><Field label="New name of the list" error={taken(edit, l.id) ? 'You have a list with this name' : undefined}><Input value={edit} onChange={(e) => setEdit(e.target.value)} /></Field></span><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" heldReason={no ?? (!edit.trim() ? 'Type a name first' : taken(edit, l.id) ? 'You have a list with this name' : edit.trim() === l.name ? 'Nothing changed' : null)} onClick={() => void rename()}>Save the name</Button></div>
              : <div className="ads-row"><b className="ads-h-group ads-h-wrap">{l.name}</b><span className="ads-sub ads-grow">{plural(l.words.length, 'word')}. {FROM[l.source] ?? 'Copied from a list of Nexus'}.</span><Button size="sm" heldReason={held} onClick={() => setEdit(l.name)}>Rename…</Button><Button size="sm" heldReason={l.isDefault ? 'The page opens with this list already' : no} onClick={() => void run('open', async () => { const o = await openWith(l.id); return { ok: o.ok, words: o.ok ? `The page opens with “${l.name}” now.` : o.words } })}><Star size={13} aria-hidden /> Open the page with it</Button></div>}
            <div className="ads-r-two">
              <div className="ads-col"><Field label="Add words" hint="One on each line, or with commas. Double words are left out."><Textarea rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'leather gloves\nheated vest'} /></Field><span><Button heldReason={no ?? (many.length ? null : 'Type or paste words first')} onClick={() => void add()}><Plus size={13} aria-hidden /> <Swap now={busy === 'add' ? 'Adding…' : many.length ? `Add ${plural(many.length, 'word')}` : 'Add words'} all={['Add words']} /></Button></span></div>
              <div className="ads-col"><Field label="Or bring in words you have" hint={sources.error ? `These places could not be read: ${sources.error}` : 'It copies them. The old place stays as it is.'}><Listbox width="100%" value={from} placeholder={sources.a || sources.error ? 'Pick a place' : 'Reading…'} onChange={setFrom} options={[{ value: 'k', label: `All my exact keywords in ${land} (${sources.a?.exact.length ?? '…'})` }, { value: 'h', label: `Searches I harvested (${sources.a?.harvested.length ?? '…'})` }, { value: 'n', label: `Searches with no bid yet (${nobid.length})` }, ...(sources.a?.sets ?? []).map((s) => ({ value: `set:${s.id}`, label: `Ready list: ${s.name} (${s.words})` }))]} /></Field><span><Button heldReason={no ?? (!from ? 'Pick a place first' : !sources.a && from !== 'n' ? 'Reading…' : null)} onClick={() => void bring()}><ListPlus size={13} aria-hidden /> <Swap now={busy === 'bring' ? 'Copying…' : 'Bring them in'} all={['Bring them in']} /></Button></span></div>
            </div>
            {terms.error ? <NotRead what="The words" onRetry={terms.again}>{terms.error}</NotRead> : !terms.a ? <ReadingRows label="the words" /> : !terms.a.length ? <p className="ads-sub">This list is empty. Write words above, or bring in words that you have.</p>
              : <><div className="ads-r-words" role="group" aria-label={`Words of ${l.name}`}>{terms.a.map((w) => <Checkbox key={w.id} checked={off.includes(w.id)} onChange={(e) => setOff(e.target.checked ? [...off, w.id] : off.filter((x) => x !== w.id))} label={<span className="ads-h-wrap">{w.term} {w.isBranded && <Tag>My brand</Tag>}</span>} />)}</div>
                {off.length > 0 && <div className="ads-row ads-r-picked"><Button size="sm" heldReason={no} onClick={() => void take()}><Trash2 size={13} aria-hidden /> Take {plural(off.length, 'word')} off the list</Button>{off.length === 1 && (() => { const w = terms.a!.find((x) => x.id === off[0]); return w && <Button size="sm" heldReason={no} onClick={() => void run('brand', async () => { const o = await markBrand(l.id, w.id, !w.isBranded); if (o.ok) setOff([]); terms.again(); return { ok: o.ok, words: o.ok ? `“${w.term}” ${w.isBranded ? 'is no word of your brand' : 'is a word of your brand'} on this list.` : o.words } })}>{w.isBranded ? 'Not my brand' : 'It is my brand'}</Button> })()}<span className="ads-check ok"><CheckCircle2 size={14} aria-hidden /><span>No bid changes. You can take it back.</span></span></div>}</>}
          </>}
        </div>
      </div>}
    </Modal>
  )
}
