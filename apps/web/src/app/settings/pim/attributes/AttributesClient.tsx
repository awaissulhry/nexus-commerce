'use client'

/**
 * Settings › Catalog set-up › Attributes: the fields a product can have, in groups, with their choices.
 * One window for an attribute (name, group, choices, archive, delete) in place of three; a press on a line opens it.
 * New build of 25 December 2026; every action of the page before is here, and new: change a name, a group or a choice, archive and bring
 * back, who uses it, search, and the ones that nothing uses.
 */
import { useEffect, useMemo, useState } from 'react'
import { Archive, ListTree, Pencil, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, FilterChip, Input, Skeleton, Tag, Textarea } from '@/design-system/primitives'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { PlainList, type PlainColumn } from '../../../_shared/plain-list/PlainList'
import { send, useRead } from '../../../channels/_lib/api'
import { plural } from '../../../channels/_lib/words'
import { useUndo } from '../../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../../_parts/Lines'
import { AskWindow, type Ask } from '../../_parts/windows'
import { codeFrom, codeProblem, hasChoices, KINDS, kindWords, refusalWords } from '../catalogWords'
import { attributesShown, changeBody, codeOf, countOf, createBody, formOf, marksOf, newForm, NO_FILTER, perLanguageHeld, usageWords, whyHeld, type AttributeForm, type AttributeRow, type ChoiceRow, type GroupRow, type Show, type UsageRow } from './attributesModel'
import c from './attributes.module.css'

type Open = { what: 'attribute'; row: AttributeRow | null } | { what: 'group'; row: GroupRow | null }

export default function AttributesClient() {
  const groups = useRead<{ groups: GroupRow[] }>('/attribute-groups'), list = useRead<{ attributes: AttributeRow[] }>('/attributes'), used = useRead<{ attributes: UsageRow[] }>('/attributes/usage')
  const { done, failed } = useUndo(false)
  const [show, setShow] = useState<Show>(NO_FILTER), [open, setOpen] = useState<Open | null>(null), [ask, setAsk] = useState<Ask | null>(null)
  const all = list.data?.attributes ?? null, own = groups.data?.groups ?? null
  const usage = useMemo(() => (used.data ? new Map(used.data.attributes.map((one) => [one.code, one])) : null), [used.data])
  const rows = useMemo(() => all && attributesShown(all, show, usage), [all, show, usage])
  const reload = () => { void groups.reload(); void list.reload(); void used.reload() }
  const columns = useMemo<PlainColumn<AttributeRow>[]>(() => [
    { id: 'name', head: 'Attribute', grow: 1.2, min: 190, first: 'asc', by: (a) => a.label, phone: 'title', draw: (a) => <span className={p.name}><b className={c.cut} title={a.description ?? undefined}>{a.label}</b><span className={`${p.sub} ${p.mono} ${c.cut}`}>{a.code}</span></span> },
    { id: 'kind', head: 'Kind', grow: 0.8, min: 158, by: (a) => kindWords(a.type), draw: (a) => <span className={p.name}><span>{kindWords(a.type)}</span>{marksOf(a).length > 0 && <span className={`${p.sub} ${c.cut}`}>{marksOf(a).join(', ')}</span>}</span> },
    { id: 'group', head: 'Group', grow: 1.1, min: 150, by: (a) => a.group?.label ?? null, draw: (a) => a.group?.label ?? '—' },
    { id: 'choices', head: 'Choices', width: 84, number: true, by: (a) => (hasChoices(a.type) ? a._count?.options ?? 0 : null), draw: (a) => (hasChoices(a.type) ? a._count?.options || <span className={p.warn}>none</span> : <span className={p.quiet}>—</span>) },
    { id: 'families', head: 'Families', width: 88, number: true, help: 'How many families ask for it', by: (a) => a._count?.familyAttributes ?? 0, draw: (a) => a._count?.familyAttributes ?? 0 },
    { id: 'channels', head: 'Used by', grow: 1.2, min: 216, help: 'The channels you sell on that take this attribute', by: (a) => usageWords(a, usage).words, draw: (a) => { const said = usageWords(a, usage); return a.archivedAt ? <Tag tone="neutral">Archived</Tag> : <span className={said.quiet ? p.quiet : undefined}>{said.words}</span> } },
  ], [usage])
  const only = (what: 'archived' | 'unused') => setShow((old) => ({ ...old, only: old.only === what ? null : what }))
  const chosen = own?.find((one) => one.id === show.group) ?? null, archived = all ? countOf(all, { only: 'archived' }, usage) : 0, unused = all ? countOf(all, { only: 'unused' }, usage) : 0
  const problem = list.error ?? groups.error
  const add = <Button size="sm" variant="primary" heldReason={own?.length === 0 ? 'Make a group first.' : null} onClick={() => setOpen({ what: 'attribute', row: null })}><Plus size={13} aria-hidden /> New attribute</Button>
  const empty = problem && !all ? <EmptyState title="The attributes could not be read" description={problem} action={<Button size="sm" onClick={reload}>Try again</Button>} />
    : own?.length === 0 ? <EmptyState icon={<ListTree size={20} aria-hidden />} title="No group yet" description="Attributes stand in groups, for example “Safety” or “Size and fit”. Make the first group, then its attributes." action={<Button size="sm" variant="primary" onClick={() => setOpen({ what: 'group', row: null })}>New group</Button>} />
      : all?.length === 0 ? <EmptyState icon={<ListTree size={20} aria-hidden />} title="No attribute yet" action={add} />
        : <EmptyState title="No attribute found" action={<Button size="sm" onClick={() => setShow(NO_FILTER)}>Show all attributes</Button>} />
  const say = (words: string) => { setOpen(null); reload(); done(words) }

  const dropGroup = (group: GroupRow) => { setOpen(null); setAsk({
    title: `Delete the group “${group.label}”?`, verb: 'Delete', words: 'It is empty, so no attribute changes.',
    run: async () => { const { error } = await send('DELETE', `/attribute-groups/${group.id}`); if (error) return refusalWords(error); setShow(NO_FILTER); say(`The group “${group.label}” is deleted.`); return null },
  }) }
  const archive = async (row: AttributeRow) => {
    setOpen(null)
    const turn = (to: 'archive' | 'restore') => send('POST', `/attributes/${row.id}/${to}`)
    const { error } = await turn(row.archivedAt ? 'restore' : 'archive')
    reload()
    if (error) failed(refusalWords(error))
    else done(row.archivedAt ? `“${row.label}” is back.` : `“${row.label}” is archived. Its values stay.`, async () => { const back = await turn(row.archivedAt ? 'archive' : 'restore'); reload(); return back.error && refusalWords(back.error) })
  }
  const drop = (row: AttributeRow) => { setOpen(null); setAsk({
    title: `Delete “${row.label}”?`, verb: 'Delete', words: 'Only an attribute that no product and no family uses can go for good. If something uses it, nothing happens and Nexus tells you: then archive it, and its values stay.',
    run: async () => { const { error } = await send('DELETE', `/attributes/${row.id}`); if (error) return refusalWords(error); say(`“${row.label}” is deleted.`); return null },
  }) }

  return (
    <div id="set-attributes" className={p.stack}>
      {problem && all && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={reload}>Try again</Button>}>{problem} You see what was read before.</Banner>}
      <div className={p.facts} role="group" aria-label="Group">
        <FilterChip pressed={show.group === null} count={all ? countOf(all, { only: show.only }, usage) : '…'} onClick={() => setShow((old) => ({ ...old, group: null }))}>All groups</FilterChip>
        {own?.map((one) => <FilterChip key={one.id} pressed={show.group === one.id} count={all ? countOf(all, { group: one.id, only: show.only }, usage) : '…'} title={one.description ?? undefined} onClick={() => setShow((old) => ({ ...old, group: one.id }))}>{one.label}</FilterChip>)}
        <Button size="sm" variant="quiet" onClick={() => setOpen({ what: 'group', row: null })}><Plus size={13} aria-hidden /> New group</Button>
        {!!own?.length && <Button size="sm" variant="quiet" heldReason={chosen ? null : 'Choose a group first.'} onClick={() => chosen && setOpen({ what: 'group', row: chosen })}><Pencil size={13} aria-hidden /> Change the group…</Button>}
      </div>
      <PlainList label="Attributes" noun={['attribute', 'attributes']} rows={problem && !all ? [] : own?.length === 0 ? [] : rows} of={all ? countOf(all, { only: show.only }, usage) : undefined} rowId={(a) => a.id} columns={columns} onOpen={(row) => setOpen({ what: 'attribute', row })} opens="open the attribute" empty={empty}
        search={<Input type="search" size="sm" aria-label="Find an attribute" placeholder="Find an attribute" value={show.search} onChange={(e) => setShow((old) => ({ ...old, search: e.target.value }))} />}
        chips={<>{(unused > 0 || show.only === 'unused') && <FilterChip pressed={show.only === 'unused'} count={unused} title="No family asks for it, and no channel you sell on takes it" onClick={() => only('unused')}>Not used</FilterChip>}{(archived > 0 || show.only === 'archived') && <FilterChip pressed={show.only === 'archived'} count={archived} onClick={() => only('archived')}>Archived</FilterChip>}</>}
        tools={add} />
      <AttributeWindow open={open?.what === 'attribute' ? open : null} groups={own ?? []} first={show.group ?? own?.[0]?.id ?? ''} usage={usage} onClose={() => { setOpen(null) }} onSaved={say} onMade={(row) => { reload(); setOpen({ what: 'attribute', row }) }} onChoices={() => void list.reload()} onArchive={(row) => void archive(row)} onDrop={drop} />
      <GroupWindow open={open?.what === 'group' ? open : null} onClose={() => setOpen(null)} onSaved={say} onDrop={dropGroup} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}

function GroupWindow({ open, onClose, onSaved, onDrop }: { open: { row: GroupRow | null } | null; onClose: () => void; onSaved: (words: string) => void; onDrop: (row: GroupRow) => void }) {
  const [label, setLabel] = useState(''), [words, setWords] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const row = open?.row ?? null, code = codeFrom(label), held = busy ? 'Saving…' : !label.trim() ? 'Give it a name first.' : !row && !code ? 'The name needs a letter.' : null, inside = row?._count?.attributes ?? 0
  useEffect(() => { if (open) { setLabel(open.row?.label ?? ''); setWords(open.row?.description ?? ''); setProblem(null) } }, [open])
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const body = { label: label.trim(), description: words.trim() || null }, { error } = row ? await send('PATCH', `/attribute-groups/${row.id}`, body) : await send('POST', '/attribute-groups', { ...body, code })
    setBusy(false)
    if (error) setProblem(refusalWords(error)); else onSaved(`The group “${label.trim()}” is saved.`)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="sm" busy={busy} title={row ? 'Change the group' : 'New group'}
      footer={<>{row && <Button heldReason={inside ? `${plural(inside, 'attribute')} in it. Move ${inside === 1 ? 'it' : 'them'} into another group first.` : null} onClick={() => onDrop(row)}><Trash2 size={13} aria-hidden /> Delete</Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        <Field label="Name" hint={row ? `Code: ${row.code}` : code ? `Code: ${code}. It never changes.` : undefined}><Input data-autofocus value={label} maxLength={80} placeholder="Size and fit" onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label="What belongs in it"><Input value={words} maxLength={200} onChange={(e) => setWords(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function AttributeWindow({ open, groups, first, usage, onClose, onSaved, onMade, onChoices, onArchive, onDrop }: {
  open: { row: AttributeRow | null } | null; groups: readonly GroupRow[]; first: string; usage: ReadonlyMap<string, UsageRow> | null; onClose: () => void; onSaved: (words: string) => void
  /** A new "choice" attribute: the window stays open for its choices. */ onMade: (row: AttributeRow) => void; onChoices: () => void; onArchive: (row: AttributeRow) => void; onDrop: (row: AttributeRow) => void
}) {
  const [f, setF] = useState<AttributeForm>(newForm(first)), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const row = open?.row ?? null, set = (more: Partial<AttributeForm>) => setF((old) => ({ ...old, ...more })), code = codeOf(f), language = perLanguageHeld(f.type), choices = hasChoices(f.type)
  const same = row !== null && JSON.stringify(changeBody(f)) === JSON.stringify(changeBody(formOf(row))), held = busy ? 'Saving…' : whyHeld(f) ?? (same ? 'Nothing is changed yet.' : null)
  useEffect(() => { if (open) { setF(open.row ? formOf(open.row) : newForm(first)); setProblem(null) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const answer = row ? await send<{ attribute: AttributeRow }>('PATCH', `/attributes/${row.id}`, changeBody(f)) : await send<{ attribute: AttributeRow }>('POST', '/attributes', createBody(f))
    setBusy(false)
    if (answer.error !== null) setProblem(refusalWords(answer.error))
    else if (!row && choices) onMade(answer.data.attribute); else onSaved(`“${f.label.trim()}” is saved.`)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="lg" busy={busy} title={row ? row.label : 'New attribute'} subtitle={row ? `${kindWords(row.type)} · ${row.code} · used by ${usageWords(row, usage).words}` : undefined}
      footer={<>{row && <><Button onClick={() => onArchive(row)}><Archive size={13} aria-hidden /> {row.archivedAt ? 'Bring back' : 'Archive'}</Button><Button heldReason={row._count?.familyAttributes ? `${plural(row._count.familyAttributes, 'family', 'families')} asks for it. Archive it instead.` : null} onClick={() => onDrop(row)}><Trash2 size={13} aria-hidden /> Delete…</Button></>}
        <span className="grow" /><Button onClick={onClose}><SteadyWords now={row && same ? 'Close' : 'Cancel'} all={['Close', 'Cancel']} /></Button><Button variant="primary" heldReason={held} onClick={() => void save()}>{row ? 'Save' : choices ? 'Next: its choices' : 'Make it'}</Button></>}>
      <div className={p.pair}>
        {problem && <div className={p.wide}><Banner tone="danger" title="Not saved">{problem}</Banner></div>}
        <Field label="Name"><Input data-autofocus value={f.label} maxLength={120} placeholder="CE certification" onChange={(e) => set({ label: e.target.value })} /></Field>
        <Field label="Group"><Listbox ariaLabel="Group" width="100%" searchable={groups.length > 10} value={f.groupId} onChange={(groupId) => set({ groupId })} options={groups.map((one) => ({ value: one.id, label: one.label }))} /></Field>
        {!row && <><Field label="Kind" hint="It never changes: products keep their values in it"><Listbox ariaLabel="Kind" width="100%" value={f.type} onChange={(type) => set({ type })} options={KINDS.map((one) => ({ ...one }))} /></Field>
          <Field label="Code" hint="Files and channels use it. It never changes." error={codeProblem(code)}><Input className={p.mono} value={code} maxLength={64} onChange={(e) => set({ code: e.target.value.toLowerCase(), ownCode: true })} /></Field></>}
        <div className={p.wide}><Field label="What it is for"><Textarea rows={2} honourRows value={f.description} maxLength={400} onChange={(e) => set({ description: e.target.value })} /></Field></div>
        <Checkbox checked={f.perSize} onChange={(e) => set({ perSize: e.target.checked })} label="Each size or colour has its own value" />
        <span title={language ?? undefined}><Checkbox checked={f.perLanguage && !language} disabled={language !== null} onChange={(e) => set({ perLanguage: e.target.checked })} label={language ? 'Each language has its own words (a choice has them already)' : 'Each language has its own words'} /></span>
      </div>
      {row && (choices || (row._count?.options ?? 0) > 0) && <Choices row={row} onChanged={onChoices} />}
    </Modal>
  )
}

/** The choices of one attribute: each saves by itself, so nothing here waits for "Save". */
function Choices({ row, onChanged }: { row: AttributeRow; onChanged: () => void }) {
  const read = useRead<{ attribute: { options: ChoiceRow[] } }>(`/attributes/${row.id}`), { done, failed } = useUndo(false)
  const [name, setName] = useState(''), [busy, setBusy] = useState(false), list = read.data?.attribute.options ?? null, code = codeFrom(name)
  const again = () => { void read.reload(); onChanged() }
  const add = async () => {
    if (!code || busy) return
    setBusy(true)
    const { error } = await send('POST', `/attributes/${row.id}/options`, { code, label: name.trim(), sortOrder: list?.length ?? 0 })
    setBusy(false)
    if (error) failed(refusalWords(error)); else { setName(''); again() }
  }
  const rename = async (one: ChoiceRow, label: string) => {
    if (!label.trim() || label.trim() === one.label) return
    const { error } = await send('PATCH', `/attribute-options/${one.id}`, { label: label.trim() })
    if (error) failed(refusalWords(error)); else done(`“${one.label}” is now “${label.trim()}”.`, async () => { const back = await send('PATCH', `/attribute-options/${one.id}`, { label: one.label }); again(); return back.error })
    again()
  }
  const drop = async (one: ChoiceRow, place: number) => {
    const { error } = await send('DELETE', `/attribute-options/${one.id}`)
    again()
    if (error) failed(refusalWords(error)); else done(`“${one.label}” is taken out. Products that have it keep the code “${one.code}”.`, async () => { const back = await send('POST', `/attributes/${row.id}/options`, { code: one.code, label: one.label, sortOrder: place }); again(); return back.error && refusalWords(back.error) })
  }
  return (
    <section className={c.choices} aria-label="Choices">
      <h3>Choices <small className={p.count}>{list ? list.length : '…'}</small></h3>
      {read.error && <Banner tone="danger" title="The choices could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner>}
      {!list && !read.error && <Skeleton height={80} />}
      {list?.length === 0 && <p className={p.note}>No choice yet. Without one, nobody can fill this attribute.</p>}
      <ul>{list?.map((one, place) => (
        <li key={`${one.id}:${one.label}`}>
          <Input size="sm" aria-label={`Name of the choice ${one.code}`} defaultValue={one.label} maxLength={120} onBlur={(e) => void rename(one, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          <span className={`${p.sub} ${p.mono}`}>{one.code}</span>
          <Button size="sm" variant="quiet" className="icon" aria-label={`Take out ${one.label}`} title="Take out" onClick={() => void drop(one, place)}><Trash2 size={13} aria-hidden /></Button>
        </li>
      ))}</ul>
      <div className={c.add}><Input size="sm" aria-label="New choice" placeholder="New choice, for example Red" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }} />
        <Button size="sm" heldReason={busy ? 'Saving…' : code ? null : 'Write the choice first.'} onClick={() => void add()}><Plus size={13} aria-hidden /> Add</Button></div>
    </section>
  )
}
