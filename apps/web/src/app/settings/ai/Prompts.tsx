'use client'

/**
 * AI › Prompts: what Nexus asks the AI when it writes titles, bullet points, descriptions and search words. Nexus has its own words built
 * in; one that is "in use" here takes their place. A draft can be changed, one in use cannot: copy it, change the copy, take it into use.
 */
import { useEffect, useMemo, useState } from 'react'
import { Archive, Copy } from 'lucide-react'
import { Banner, EmptyState, Field, Modal } from '@/design-system/components'
import { Button, FilterChip, Pill, Tag, Textarea } from '@/design-system/primitives'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { seg, send, useRead } from '../../channels/_lib/api'
import { agoWords, count, plural } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../_parts/Lines'
import { AskWindow, type Ask } from '../_parts/windows'
import { languageName, marketName } from '../terminology/wordsModel'
import { keptWords, promptOrder, PROMPT_USES, promptState, racesOf, useWords, type PromptRow, type Race } from './aiModel'
import { NotRead } from './parts'
import c from './ai.module.css'

const PATH = '/ai/prompt-templates'
const placeWords = (r: PromptRow) => [r.language ? languageName(r.language) : 'All languages', r.marketplace ? marketName(r.marketplace) : ''].filter(Boolean).join(', ')
const COLUMNS: PlainColumn<PromptRow>[] = [
  { id: 'use', head: 'For', width: 150, draw: (r) => <b>{useWords(r.feature, PROMPT_USES)}</b> },
  { id: 'name', head: 'Prompt', grow: 1.6, min: 220, phone: 'title', draw: (r) => <span className={p.name}><span>{r.name} <span className={p.sub}>version {r.version}</span></span><span className={`${p.sub} ${c.cut}`} title={r.description ?? undefined}>{r.description}</span></span> },
  { id: 'state', head: 'State', width: 110, phone: 'aside', draw: (r) => { const s = promptState(r.status); return <Pill size="sm" dot tone={s.tone}>{s.label}</Pill> } },
  { id: 'place', head: 'Where', width: 170, draw: placeWords },
  { id: 'asked', head: 'Asked', width: 160, number: true, draw: (r) => (r.callCount ? <>{plural(r.callCount, 'time')}{r.lastUsedAt && <span className={p.sub}> · {agoWords(new Date(r.lastUsedAt), new Date())}</span>}</> : <span className={p.quiet}>Never</span>) },
  { id: 'kept', head: 'What people did with the text', grow: 1.2, min: 200, draw: (r) => keptWords(r) ?? <span className={p.quiet}>Nobody judged one yet</span> },
]

export function Prompts() {
  const read = useRead<{ rows: PromptRow[] }>(PATH), { done, failed } = useUndo(false), [open, setOpen] = useState<PromptRow | null>(null), [ask, setAsk] = useState<Ask | null>(null), [away, setAway] = useState(false)
  const all = read.data?.rows ?? null, rows = useMemo(() => all && all.filter((r) => (r.status === 'ARCHIVED') === away).sort(promptOrder), [all, away]), races = all ? racesOf(all) : [], put = all?.filter((r) => r.status === 'ARCHIVED').length ?? 0
  const patch = (id: string, body: Record<string, unknown>) => send<{ row?: PromptRow }>('PATCH', `${PATH}/${seg(id)}`, body)
  const turn = async (row: PromptRow, status: string, words: string) => {
    setOpen(null)
    const { error } = await patch(row.id, { status })
    void read.reload()
    if (error) failed(error); else done(words, async () => { const back = await patch(row.id, { status: row.status }); void read.reload(); return back.error })
  }
  const use = (row: PromptRow) => { setOpen(null); const beside = all?.filter((r) => r.status === 'ACTIVE' && r.feature === row.feature && r.language === row.language && r.marketplace === row.marketplace).length ?? 0; setAsk({
    title: `Use “${row.name}” from now on?`, verb: 'Use it', calm: true, words: beside ? `${plural(beside, 'other')} ${beside === 1 ? 'is' : 'are'} in use for the same thing. Then each gets its part of the questions, and you can keep the better one later.` : `For ${useWords(row.feature, PROMPT_USES).toLowerCase()}, ${placeWords(row)}, AI is asked with these words in place of the ones Nexus has built in.`,
    run: async () => { const { error } = await patch(row.id, { status: 'ACTIVE' }); if (!error) { void read.reload(); done(`“${row.name}” is in use.`) } return error },
  }) }
  const copy = async (row: PromptRow) => {
    const { data, error } = await send<{ row: PromptRow }>('POST', `${PATH}/${seg(row.id)}/clone`, {})
    void read.reload()
    if (error || !data) failed(error ?? 'Try again.'); else { setAway(false); setOpen(data.row) }
  }
  const settle = (race: Race) => setAsk({
    title: `Keep “${race.best.name}”?`, verb: `Keep it, put ${race.others.length === 1 ? 'the other' : 'the others'} away`, calm: true, words: `It is the better one: ${race.why}. ${race.others.map((r) => `“${r.name}”`).join(' and ')} can come back later.`,
    run: async () => { for (const other of race.others) { const { error } = await patch(other.id, { status: 'ARCHIVED' }); if (error) { void read.reload(); return error } } void read.reload(); done(`“${race.best.name}” stays.`); return null },
  })
  return (
    <div id="set-prompts" className={c.stack}>
      <p className={p.note}>Nexus has its own words built in. A prompt that is in use here takes their place.</p>
      {read.data && <NotRead what="The prompts" read={read} />}
      {races.map((race) => <Banner key={race.best.id} tone="info" title={`${useWords(race.feature, PROMPT_USES)}: ${race.others.length + 1} prompts are in use at the same time`} action={<Button size="sm" onClick={() => settle(race)}>Keep the better one…</Button>}>{[race.best, ...race.others].map((r) => `“${r.name}”: ${keptWords(r) ?? `asked ${plural(r.callCount, 'time')}`}`).join(' · ')}</Banner>)}
      <PlainList label="Prompts" noun={['prompt', 'prompts']} rows={read.error && !all ? [] : rows} rowId={(r) => r.id} columns={COLUMNS} onOpen={setOpen} opens="open the prompt"
        chips={put > 0 || away ? <FilterChip pressed={away} count={put} onClick={() => setAway(!away)}>Put away</FilterChip> : undefined}
        empty={read.error && !all ? <EmptyState title="The prompts could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} /> : <EmptyState title={away ? 'Nothing is put away' : 'No prompt yet'} description={away ? undefined : 'Nexus writes with its own words. Its four drafts come when the server starts again.'} />} />
      <PromptWindow row={open} onClose={() => setOpen(null)} onCopy={(row) => void copy(row)} onUse={use} onAway={(row) => void turn(row, 'ARCHIVED', `“${row.name}” is put away.`)} onBack={(row) => void turn(row, 'DRAFT', `“${row.name}” is a draft again.`)}
        onSave={async (row, body) => { const { error } = await patch(row.id, { body }); if (!error) { void read.reload(); done(`“${row.name}” is saved. Take it into use when it is ready.`) } return error }} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}

function PromptWindow({ row, onClose, onCopy, onUse, onAway, onBack, onSave }: { row: PromptRow | null; onClose: () => void; onCopy: (row: PromptRow) => void; onUse: (row: PromptRow) => void; onAway: (row: PromptRow) => void; onBack: (row: PromptRow) => void; onSave: (row: PromptRow, body: string) => Promise<string | null> }) {
  const [text, setText] = useState(''), [saved, setSaved] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { setText(row?.body ?? ''); setSaved(row?.body ?? ''); setProblem(null) }, [row])
  if (!row) return null
  const draft = row.status === 'DRAFT', changed = text !== saved, marks = [...new Set(text.match(/\{\w+\}/g) ?? [])]
  const save = async () => { setBusy(true); const no = await onSave(row, text); setBusy(false); setProblem(no); if (!no) setSaved(text) }
  return (
    <Modal open onClose={onClose} size="xl" busy={busy} title={`${useWords(row.feature, PROMPT_USES)}: ${row.name}`} subtitle={`Version ${row.version} · ${promptState(row.status).label.toLowerCase()} · ${placeWords(row)}`}
      footer={<><Button onClick={() => onCopy(row)}><Copy size={13} aria-hidden /> Copy as a draft</Button>{row.status === 'ARCHIVED' ? <Button onClick={() => onBack(row)}>Bring back as a draft</Button> : <Button onClick={() => onAway(row)}><Archive size={13} aria-hidden /> Put away</Button>}<span className="grow" /><Button onClick={onClose}>Close</Button>
        {draft && <><Button heldReason={busy ? 'Saving…' : !changed ? 'Nothing is changed yet.' : text.trim() ? null : 'It cannot be empty.'} onClick={() => void save()}>Save</Button><Button variant="primary" heldReason={changed ? 'Save it first.' : null} onClick={() => onUse(row)}>Use it…</Button></>}</>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        {!draft && <Banner tone="info">{row.status === 'ACTIVE' ? 'It is in use, so it stays as it is. Copy it, change the copy, and take that into use.' : 'It is put away. Bring it back to change it.'}</Banner>}
        <Field label="What Nexus asks" hint={`${count(text.length)} letters`}><Textarea className={p.mono} rows={18} readOnly={!draft} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        {marks.length > 0 && <p className={p.note}>Nexus fills these in: {marks.map((mark) => <Tag key={mark}>{mark}</Tag>)}</p>}
      </div>
    </Modal>
  )
}
