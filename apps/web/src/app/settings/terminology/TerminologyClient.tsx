'use client'

/**
 * Settings › Catalog set-up › Word list: the words AI says and never says in titles, bullets and descriptions, for one language, for one
 * brand or for all. Content › Brand kit shows the same words of ONE brand; only here stand the words of all brands together.
 * New build of 25 December 2026; every action of the page before is here, and new: "never say" words can be changed, search, the
 * languages as a filter, Undo after Delete, and the repair of words that were saved under a language that does not exist.
 */
import { useEffect, useMemo, useState } from 'react'
import { BookOpenText, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal, SuggestField } from '@/design-system/components'
import { Button, FilterChip, Input, SegmentedControl, Tag } from '@/design-system/primitives'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { finds } from '../../_shared/plain-list/plainList'
import { get, send, useRead } from '../../channels/_lib/api'
import { plural } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../_parts/Lines'
import { backOf, bodyOf, formOf, kindOf, LANGUAGE_CHOICES, languageName, languageOf, languagesOf, mainWord, MARKET_CHOICES, marketName, NEW_WORD, rightLanguage, whyHeld, wordsShown, type Kind, type WordForm, type WordRow } from './wordsModel'

const PATH = '/terminology'

export default function TerminologyClient() {
  const list = useRead<{ items: WordRow[] }>(PATH), { done, failed } = useUndo(false)
  const [search, setSearch] = useState(''), [language, setLanguage] = useState<string | null>(null), [edit, setEdit] = useState<{ row: WordRow | null } | null>(null), [fixing, setFixing] = useState(false)
  const all = list.data?.items ?? null, rows = useMemo(() => all && wordsShown(all, { search, language }), [all, search, language])
  const lost = (all ?? []).filter((row) => rightLanguage(row) !== null)
  const columns = useMemo<PlainColumn<WordRow>[]>(() => [
    { id: 'say', head: 'We say', grow: 1.6, min: 190, by: (w) => (kindOf(w) === 'USE' ? w.preferred : w.preferred || null), phone: 'title', draw: (w) => <><b>{w.preferred || <span className={p.quiet}>No other word</span>}</b>{w.english && <span className={p.sub}> {kindOf(w) === 'USE' ? w.english : ''}</span>}</> },
    { id: 'not', head: 'We never say', grow: 1.4, min: 170, by: (w) => w.avoid[0] ?? null, phone: 'field', draw: (w) => (w.avoid.length ? <span title={w.avoid.join(', ')}>{w.avoid.join(', ')}</span> : <span className={p.quiet}>—</span>) },
    { id: 'language', head: 'Language', width: 126, first: 'asc', by: (w) => languageName(w.language), phone: 'aside', draw: (w) => (rightLanguage(w) ? <Tag tone="warning">Not used: {languageName(w.language)}</Tag> : languageName(w.language)) },
    { id: 'market', head: 'Market', width: 118, by: (w) => marketName(w.marketplace), draw: (w) => marketName(w.marketplace) },
    { id: 'brand', head: 'Brand', width: 112, by: (w) => w.brand, draw: (w) => w.brand ?? <span className={p.quiet}>All brands</span> },
    { id: 'why', head: 'When, or why', grow: 1, min: 150, by: (w) => w.context, draw: (w) => (w.context ? <span title={w.context}>{w.context}</span> : <span className={p.quiet}>—</span>) },
  ], [])
  const fix = async () => {
    setFixing(true)
    const answers = await Promise.all(lost.map((row) => send('PATCH', `${PATH}/${row.id}`, { language: rightLanguage(row) })))
    setFixing(false); void list.reload()
    const no = answers.find((one) => one.error !== null)
    if (no) failed(no.error!); else done(`${plural(lost.length, 'word')} repaired. AI uses ${lost.length === 1 ? 'it' : 'them'} from the next text on.`)
  }
  const drop = async (row: WordRow) => {
    setEdit(null)
    const { error } = await send('DELETE', `${PATH}/${row.id}`)
    void list.reload()
    if (error) { failed(error); return }
    done(`“${mainWord(row)}” is deleted.`, async () => { const back = await send('POST', PATH, backOf(row)); void list.reload(); return back.error })
  }
  const add = <Button size="sm" variant="primary" onClick={() => setEdit({ row: null })}><Plus size={13} aria-hidden /> New word</Button>
  const empty = list.error && !all ? <EmptyState title="The words could not be read" description={list.error} action={<Button size="sm" onClick={() => void list.reload()}>Try again</Button>} />
    : all?.length === 0 ? <EmptyState icon={<BookOpenText size={20} aria-hidden />} title="No word yet" description="AI writes “Giubbotto” and you say “Giacca”? Put it here once, and AI says it your way." action={add} />
      : <EmptyState title="No word found" action={<Button size="sm" onClick={() => { setSearch(''); setLanguage(null) }}>Show all words</Button>} />
  return (
    <div id="set-words" className={p.stack}>
      {lost.length > 0 && <Banner tone="warning" title={`${plural(lost.length, 'word')} under a language that does not exist`} action={<Button size="sm" heldReason={fixing ? 'One moment…' : null} onClick={() => void fix()}>Repair</Button>}>AI looks for the words of one language, so it never finds {lost.length === 1 ? 'this one' : 'these'}. “Repair” gives {lost.length === 1 ? 'it' : 'each'} the language of its market.</Banner>}
      {list.error && all && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void list.reload()}>Try again</Button>}>{list.error} You see what was read before.</Banner>}
      <PlainList label="Word list" noun={['word', 'words']} rows={list.error && !all ? [] : rows} of={all?.length} rowId={(w) => w.id} columns={columns} oneLine onOpen={(row) => setEdit({ row })} opens="change the word" empty={empty}
        search={<Input type="search" size="sm" aria-label="Find a word" placeholder="Find a word" value={search} onChange={(e) => setSearch(e.target.value)} />}
        chips={all && languagesOf(all).length > 1 ? <>{languagesOf(all).map((one) => <FilterChip key={one.language} pressed={language === one.language} count={one.count} onClick={() => setLanguage(language === one.language ? null : one.language)}>{languageName(one.language)}</FilterChip>)}</> : undefined}
        tools={add} />
      <WordWindow open={edit} words={all ?? []} onClose={() => setEdit(null)} onDrop={(row) => void drop(row)} onSaved={(words) => { setEdit(null); void list.reload(); done(words) }} />
    </div>
  )
}

function WordWindow({ open, words, onClose, onDrop, onSaved }: { open: { row: WordRow | null } | null; words: readonly WordRow[]; onClose: () => void; onDrop: (row: WordRow) => void; onSaved: (words: string) => void }) {
  const [f, setF] = useState<WordForm>(NEW_WORD), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [brands, setBrands] = useState<string[]>([])
  const row = open?.row ?? null, held = busy ? 'Saving…' : whyHeld(f, row), use = f.kind === 'USE', set = (more: Partial<WordForm>) => setF((old) => ({ ...old, ...more }))
  useEffect(() => { if (open) { setF(open.row ? formOf(open.row) : NEW_WORD); setProblem(null) } }, [open])
  // The brands of the products; a person without the right for Content gets the brands of the words.
  useEffect(() => { if (open && !brands.length) void get<{ brands: Array<{ brand: string }> }>('/brand-kits/_meta/brands').then(({ data }) => setBrands([...new Set([...(data?.brands ?? []).map((one) => one.brand), ...words.flatMap((one) => one.brand ?? [])])])) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const fits = f.brand.trim() && !brands.includes(f.brand.trim()) ? brands.filter((one) => finds(f.brand, one)).slice(0, 6) : []
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const { error } = row ? await send('PATCH', `${PATH}/${row.id}`, bodyOf(f)) : await send('POST', PATH, bodyOf(f))
    setBusy(false)
    if (error) setProblem(error); else onSaved(`“${f.word.trim()}” is saved. AI uses it from the next text on.`)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="md" busy={busy} title={row ? 'Change the word' : 'New word'}
      footer={<>{row && <Button onClick={() => onDrop(row)}><Trash2 size={13} aria-hidden /> Delete</Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save</Button></>}>
      <div className={p.pair}>
        {problem && <div className={p.wide}><Banner tone="danger" title="Not saved">{problem}</Banner></div>}
        <div className={p.wide}><SegmentedControl ariaLabel="What kind of word" options={[{ value: 'USE', label: 'Say this word' }, { value: 'AVOID', label: 'Never say this word' }]} value={f.kind} onChange={(kind) => set({ kind: kind as Kind })} /></div>
        <div className={p.wide}><Field label={use ? 'We say' : 'We never say'} hint={use ? undefined : 'More words with a comma'}><Input data-autofocus lang={f.language} value={f.word} maxLength={200} placeholder={use ? 'Giacca' : 'indistruttibile'} onChange={(e) => set({ word: e.target.value })} /></Field></div>
        <div className={p.wide}>{use ? <Field label="And not" hint="Words AI writes that are wrong for you, with a comma between"><Input lang={f.language} value={f.not} placeholder="Giubbotto, Bomber" onChange={(e) => set({ not: e.target.value })} /></Field>
          : <Field label="Say this in its place" hint="Empty: AI finds another way to say it"><Input lang={f.language} value={f.instead} onChange={(e) => set({ instead: e.target.value })} /></Field>}</div>
        <Field label="Market"><Listbox ariaLabel="Market" width="100%" value={f.market} onChange={(market) => set({ market, language: languageOf(market) })} options={MARKET_CHOICES} /></Field>
        <Field label="Language" hint="It counts for every text in this language"><Listbox ariaLabel="Language" width="100%" value={f.language} onChange={(language) => set({ language })} options={LANGUAGE_CHOICES} /></Field>
        <Field label="Brand" hint="Empty: all brands"><SuggestField className={p.even} ariaLabel="Brand" value={f.brand} onChange={(brand) => set({ brand })} items={fits.map((one) => ({ id: one, name: one, onSelect: () => set({ brand: one }) }))} /></Field>
        <Field label="In English"><Input value={f.english} maxLength={120} placeholder="Jacket" onChange={(e) => set({ english: e.target.value })} /></Field>
        <div className={p.wide}><Field label={use ? 'When' : 'Why'} hint={use ? 'Empty: always. For example: motorcycle jacket' : 'For example: nobody can prove it'}><Input value={f.why} maxLength={200} onChange={(e) => set({ why: e.target.value })} /></Field></div>
      </div>
    </Modal>
  )
}
