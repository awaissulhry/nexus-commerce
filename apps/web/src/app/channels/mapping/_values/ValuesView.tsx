'use client'

/** Values and sizes: how our words become the words of each market. A press on a word changes it; "Fill" proposes words for the gaps and saves nothing before Accept. */
import { useEffect, useMemo, useState } from 'react'
import { Check, Plus, Search, Sparkles, Wand2 } from 'lucide-react'
import { Banner, EmptyState, Field, Menu, Modal, useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, NexusGrid, type ColDef, type ColGroupDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input, Pill, Skeleton } from '@/design-system/primitives'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { useUndo } from '../../../marketing/content/_parts/useUndo'
import { seg, send, useRead } from '../../_lib/api'
import type { FieldView, Proposal, ValueEdit, ValueRow, ValuesHead } from '../../_lib/types'
import { count, plural } from '../../_lib/words'
import { MappingFrame } from '../files/MappingViews'
import { SizesCard } from './SizesCard'
import { WordCell } from './WordCell'
import s from './values.module.css'

type Cell = ICellRendererParams<ValueRow>
const ROW_ID = (p: { data: ValueRow }) => p.data.value
interface Offer { proposals: Proposal[]; open: number; note: string | null }
/** The dot of a colour: our own few dyes, the same in light and dark. */
const DYE: Record<string, string> = { black: 'black', red: 'red', blue: 'blue', navy: 'blue', white: 'white', yellow: 'yellow', beige: 'sand', sand: 'sand', green: 'green', brown: 'brown', grey: 'grey', gray: 'grey', silver: 'grey', orange: 'orange' }
const CHANNEL: Record<string, string> = { EBAY: 'eBay', AMAZON: 'Amazon' }

export function ValuesView() {
  const search = useSearchParams(), router = useRouter(), pathname = usePathname()
  const narrow = useNarrow()
  const { done, failed } = useUndo()
  const head = useRead<ValuesHead>('/channel-desk/values')
  const fields = head.data?.fields ?? []
  const asked = search.get('field')
  const field = asked ?? fields.find((f) => f.missing > 0)?.attribute ?? fields[0]?.attribute ?? null
  const read = useRead<FieldView>(field ? `/channel-desk/values/${seg(field)}` : null)
  const v = read.data
  const [offer, setOffer] = useState<Offer | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [only, setOnly] = useState(false)
  const [where, setWhere] = useState('')
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  useEffect(() => { setOffer(null); setOnly(false); setQ('') }, [field])

  const pick = (attribute: string) => { const p = new URLSearchParams(search.toString()); p.set('view', 'values'); p.set('field', attribute); router.replace(`${pathname}?${p}`, { scroll: false }) }
  const reload = () => { void read.reload(); void head.reload() }
  /** The no, or null. `say: false`: the window that asked shows it itself. */
  const save = async (edits: ValueEdit[], words: string, say = true): Promise<string | null> => {
    if (!field) return 'Choose a field first.'
    // At once on the screen; the server answers what stood there, and that is the Undo.
    read.set((now) => ({ ...now, rows: now.rows.map((r) => {
      const mine = edits.filter((e) => e.value === r.value)
      return mine.length === 0 ? r : { ...r, cells: { ...r.cells, ...Object.fromEntries(mine.map((e) => [`${e.channel}|${e.market}`, { state: e.word ? 'list' as const : 'missing' as const, word: e.word }])) } }
    }) }))
    const { data, error } = await send<{ before: ValueEdit[] }>('POST', `/channel-desk/values/${seg(field)}`, { edits })
    reload()
    if (!data) { if (say) failed(error); return error }
    done(words, async () => { const back = await send('POST', `/channel-desk/values/${seg(field)}`, { edits: data.before }); reload(); return back.error })
    return null
  }
  const accept = async (list: Proposal[], words: string) => {
    setBusy('accept')
    const refused = await save(list.map(({ from: _from, ...e }) => e), words)
    setBusy(null)
    if (refused === null) setOffer((o) => { const left = o?.proposals.filter((p) => !list.includes(p)) ?? []; return left.length ? { ...o!, proposals: left } : null })
  }
  const fill = async () => {
    if (!field) return
    setBusy('fill')
    const { data, error } = await send<Offer>('POST', `/channel-desk/values/${seg(field)}/propose`)
    setBusy(null)
    if (data) setOffer(data); else failed(error)
  }

  const rows = useMemo(() => (v?.rows ?? []).filter((r) => (!only || r.missing > 0) && `${r.value} ${r.english ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [v, only, q])
  const places = useMemo(() => (v?.places ?? []).filter((p) => !where || p.channel === where), [v, where])
  const channels = [...new Set((v?.places ?? []).map((p) => p.channel))]
  const proposedFor = (value: string, id: string) => offer?.proposals.find((p) => p.value === value && `${p.channel}|${p.market}` === id)
  const label = v?.label ?? 'words'
  const noun = label.toLowerCase()

  const cols = useMemo<(ColDef<ValueRow> | ColGroupDef<ValueRow>)[]>(() => {
    const cell = (id: string, name: string): ColDef<ValueRow> => ({
      colId: id, headerName: id.split('|')[1], headerTooltip: name, minWidth: 96, flex: 1, sortable: false, autoHeight: false, suppressKeyboardEvent: () => true,
      cellRenderer: ({ data }: Cell) => data && <WordCell label={`${data.value} on ${name}`} cell={data.cells[id]} proposed={proposedFor(data.value, id)} placeholder={data.value} held={null} onSave={(word) => void save([{ value: data.value, channel: id.split('|')[0], market: id.split('|')[1], word }], word ? `“${data.value}” is “${word}” on ${name}.` : `“${data.value}” has no own word on ${name} now.`)} />,
    })
    return [
      { colId: 'ours', headerName: 'Our value', width: 196, pinned: narrow ? undefined : 'left', sortable: false, cellRenderer: ({ data }: Cell) => data && (
        <span className={s.ours}>
          {field === 'color' && <span className={s.swatch} data-none={!data.code || undefined} data-many={/multi/.test(data.code ?? '') || undefined} style={data.code && DYE[data.code] ? { background: `var(--sw-${DYE[data.code]})` } : undefined} aria-hidden />}
          <span className={s.two}><b title={data.value}>{data.value}</b><small>{[data.english && data.english !== data.value ? data.english : null, plural(data.products, 'product')].filter(Boolean).join(' · ')}</small></span>
        </span>
      ) },
      ...channels.filter((c) => !where || c === where).map((c): ColGroupDef<ValueRow> => ({ headerName: CHANNEL[c] ?? c, children: places.filter((p) => p.channel === c).map((p) => cell(p.id, p.name)) })),
      { colId: 'do', headerName: '', width: 122, sortable: false, cellRenderer: ({ data }: Cell) => {
        if (!data) return null
        const mine = offer?.proposals.filter((p) => p.value === data.value) ?? []
        if (mine.length) return <Button size="sm" heldReason={busy ? 'Saving…' : null} onClick={() => void accept(mine, `${plural(mine.length, 'word')} saved for ${data.value}.`)}><Check size={12} aria-hidden /> Accept {mine.length}</Button>
        return data.missing > 0 ? <Pill tone="warning" dot size="sm">{data.missing} missing</Pill> : data.products === 0 ? <Pill tone="neutral" size="sm">Not in use</Pill> : <Pill tone="success" dot size="sm">Complete</Pill>
      } },
    ]
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the cells read the newest `save` through the row data they are drawn with
  }, [offer, places, where, field, busy, narrow, v])

  return (
    <MappingFrame>
      <GridDensityProvider value="compact">
        <div className={s.page}>
          <div className={s.bar} role="group" aria-label="Which field">
            {fields.map((f) => <FilterChip key={f.attribute} pressed={field === f.attribute} onClick={() => pick(f.attribute)}>{f.label}{f.missing > 0 && <span className={s.chipGap}>{f.missing} missing</span>}</FilterChip>)}
            {field && !fields.some((f) => f.attribute === field) && <FilterChip pressed>{label}</FilterChip>}
            {!!head.data?.more.length && <Menu label={<><Plus size={13} aria-hidden /> Field with a value list</>} items={head.data.more.map((m) => ({ id: m.attribute, label: m.label, onSelect: () => pick(m.attribute) }))} />}
            <span className={s.grow} />
            {!narrow && head.data && <span className={s.muted}>Markets that speak {head.data.ours}, Shopify and Etsy use our words. All other markets use this list.</span>}
          </div>
          {(head.error || read.error) && <div className={s.note}><Banner tone="danger" title="The words could not be read" action={<Button size="sm" onClick={reload}>Try again</Button>}>{head.error ?? read.error}</Banner></div>}
          {offer && (
            <div className={s.aiBar} role="status">
              <Sparkles size={15} aria-hidden />
              <span>{offer.proposals.length > 0 ? <><b>{plural(offer.proposals.length, 'proposal')} for {offer.proposals.length + offer.open} missing {noun} words.</b> {sources(offer.proposals)} Nothing is saved before you accept.</> : <b>No proposal for the missing words.</b>}{offer.open > 0 && ` ${offer.open} ${offer.open === 1 ? 'stays' : 'stay'} open${offer.note ? `: ${offer.note}` : ': AI is not sure.'}`}</span>
              <span className={s.grow} />
              <Button size="sm" onClick={() => setOffer(null)}>{offer.proposals.length ? 'Throw away' : 'Close'}</Button>
              {offer.proposals.length > 0 && <Button size="sm" variant="primary" heldReason={busy ? 'Saving…' : null} onClick={() => void accept(offer.proposals, `${plural(offer.proposals.length, 'word')} saved. The next sending uses them.`)}><Check size={13} aria-hidden /> Accept all {offer.proposals.length}</Button>}
            </div>
          )}
          <div className={s.cols}>
            {!v ? (read.error ? <span /> : head.data && !field ? <EmptyState title="No field has a value list yet" description="A list appears when products have a colour, a material or a season." /> : <Skeleton height={420} />)
              : v.places.length === 0 ? <EmptyState title="All your markets speak our language" description="A column appears when you list on a market in another language." />
              : (
                <GridCard toolbar={(
                  <GridToolbar count={<b>{plural(rows.length, 'word')}</b>} right={!offer && v.missing > 0 ? <Button size="sm" variant="primary" heldReason={busy === 'fill' ? 'Nexus looks for words…' : null} onClick={() => void fill()}><Wand2 size={13} aria-hidden /> Fill {count(v.missing)}</Button> : undefined}>
                    <span className={s.search}><Input size="sm" type="search" aria-label="Find a value" placeholder="Find a value" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} /></span>
                    <FilterChip pressed={only} count={v.missing} onClick={() => setOnly((x) => !x)}>Missing</FilterChip>
                    {channels.length > 1 && [['', 'Both channels'], ...channels.map((c) => [c, CHANNEL[c] ?? c])].map(([id, words]) => <FilterChip key={id} pressed={where === id} onClick={() => setWhere(id)}>{words}</FilterChip>)}
                    <Button size="sm" variant="quiet" onClick={() => setAdding(true)}><Plus size={13} aria-hidden /> Add a value</Button>
                  </GridToolbar>
                )}>
                  {rows.length === 0 ? <EmptyState title="No word fits" action={<Button size="sm" onClick={() => { setQ(''); setOnly(false) }}>Clear</Button>} />
                    : narrow ? <GridCardList<ValueRow> label={label} rows={rows} rowId={(r) => r.value} columns={cols.flatMap((c) => ('children' in c ? c.children.map((x) => ({ ...x, headerName: `${c.headerName} ${x.headerName}` })) : [c])) as ColDef<ValueRow>[]} />
                    : <NexusGrid<ValueRow> rowData={rows} columnDefs={cols} getRowId={ROW_ID} density="compact" rows="two-line" domLayout="autoHeight" />}
                </GridCard>
              )}
            <SizesCard onDone={done} onFailed={failed} />
          </div>
        </div>
      </GridDensityProvider>
      {v && <AddValue open={adding} field={v} onClose={() => setAdding(false)} onSave={(edits, words) => save(edits, words, false)} />}
    </MappingFrame>
  )
}

/** Where the proposals come from, counted: "12 from the word book of Nexus, 3 from AI." */
function sources(list: readonly Proposal[]): string {
  const by = new Map<string, number>()
  for (const p of list) by.set(p.from, (by.get(p.from) ?? 0) + 1)
  return `${[...by].map(([from, n]) => `${n} from ${from}`).join(', ')}.`
}

function AddValue({ open, field, onClose, onSave }: { open: boolean; field: FieldView; onClose: () => void; onSave: (edits: ValueEdit[], words: string) => Promise<string | null> }) {
  const [value, setValue] = useState(''), [words, setWords] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null)
  useEffect(() => { if (open) { setValue(''); setWords({}); setNo(null) } }, [open])
  const edits = field.places.filter((p) => words[p.id]?.trim()).map((p): ValueEdit => ({ value: value.trim(), channel: p.channel, market: p.market, word: words[p.id].trim() }))
  const held = busy ? 'Saving…' : !value.trim() ? 'Type our word first' : field.rows.some((r) => r.value === value.trim()) ? 'This word is in the list already' : edits.length === 0 ? 'Type a word for one market first' : null
  return (
    <Modal open={open} onClose={onClose} busy={busy} size="md" title={`Add a ${field.label.toLowerCase()} value`} subtitle="For a word that no product has yet."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={async () => { setBusy(true); setNo(null); const refused = await onSave(edits, `“${value.trim()}” is in the list.`); setBusy(false); if (refused === null) onClose(); else setNo(refused) }}>Save</Button></>}>
      <div className={s.form}>
        {no && <div className={s.full}><Banner tone="danger" title="This did not work">{no}</Banner></div>}
        <div className={s.full}><Field label="Our word"><Input autoFocus value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} /></Field></div>
        {field.places.filter((p) => field.rows[0]?.cells[p.id].state !== 'notUsed').map((p) => <Field key={p.id} label={p.name}><Input value={words[p.id] ?? ''} maxLength={120} onChange={(e) => setWords((w) => ({ ...w, [p.id]: e.target.value }))} /></Field>)}
      </div>
    </Modal>
  )
}
