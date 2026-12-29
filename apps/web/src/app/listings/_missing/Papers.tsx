'use client'

/**
 * The tab Papers of "one product in all markets": which law papers a country really asks, how each one stands, and the paper itself
 * beside the list. A PDF fills the form; a person looks, then saves. The old paper stays in the history.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, FileText, Sparkles, Trash2, Upload } from 'lucide-react'
import { Card, Combobox, DateField, EmptyState, Field, FileRow, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, Select, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { failureWords, saveFile, UNREACHABLE } from '../../insights/_lib/api'
import { read, send } from '../../products/_tabs/api'
import { plural } from '../../products/_tabs/places'
import { useSay } from '../../products/_tabs/useUndoBar'
import { BuyerPaper } from './BuyerPaper'
import { askOf, emptyForm, formOf, heldWords, kindName, kindOf, KINDS, LEVELS, RULES, someNames, withFacts, type Form, type PaperFacts, type PaperFile, type PapersPage, type PaperUndo } from './papersModel'
import s from './listings.module.css'

const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
/** Opens the computer's own window for a file. */
function pickPdf(onFile: (file: File) => void) { const field = document.createElement('input'); field.type = 'file'; field.accept = 'application/pdf,.pdf'; field.onchange = () => { const f = field.files?.[0]; if (f) onFile(f) }; field.click() }
/** Rows that are no paper with a form. */
const PLAIN = ['MANUAL', 'PERSON', 'HS']

export function Papers({ id, held, onGo, onChanged }: { id: string; held: string | null; onGo: (id: string) => void; onChanged: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, say = useSay()
  const [page, setPage] = useState<PapersPage | null>(null), [problem, setProblem] = useState<string | null>(null), [at, setAt] = useState<string | null>(null), [form, setForm] = useState<Form | null>(null), [had, setHad] = useState<Form | null>(null)
  const [facts, setFacts] = useState<PaperFacts | null>(null), [note, setNote] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [more, setMore] = useState<string[]>([]), [show, setShow] = useState<'ending' | 'without' | 'warn' | 'history' | null>(null), [hs, setHs] = useState('')
  const [warn, setWarn] = useState<{ days: string; mail: boolean; people: string[] } | null>(null)
  /** The file of "Add a paper", kept until the kind is known: a paper for the buyer goes to another place. */
  const [taken, setTaken] = useState<File | null>(null)
  const last = useRef<string | null>(null), side = useRef<HTMLDivElement>(null)

  const fill = useCallback((next: Form | null, was: Form | null) => { setForm(next); setHad(was); setFacts(null); setNote(null); setMore([]) }, [])
  /** Opens a row: its paper to repair, or an empty form. A paper that ended or ends soon opens as "New": that is what a person comes for. */
  const openRow = useCallback((p: PapersPage, rowId: string) => {
    const row = p.rows.find((r) => r.id === rowId), cert = p.papers.find((c) => c.id === row?.certId) ?? null
    setAt(rowId); last.current = rowId
    if (PLAIN.includes(rowId)) { fill(null, null); setHs(p.hsCode ?? ''); return }
    if (cert && row?.tone === 'success') fill(formOf(cert), formOf(cert)); else fill(emptyForm(cert ? kindOf(cert.kind) : KINDS.some(([k]) => k === rowId) ? rowId : 'CE', cert?.id ?? null), null)
  }, [fill])
  const load = useCallback(async () => {
    const a = await read<PapersPage>(`/products-tabs/papers/${id}`)
    if (a.data === null) { setProblem(a.error); return }
    setPage(a.data); setProblem(null)
    setWarn({ days: String(a.data.warn.days), mail: a.data.warn.mail, people: a.data.warn.people.filter((x) => x.on).map((x) => x.id) })
    const rows = a.data.rows, first = rows.find((r) => r.id === last.current) ?? rows.find((r) => r.tone === 'warning' || r.tone === 'danger') ?? rows[0]
    if (first) openRow(a.data, first.id)
  }, [id, openRow])
  useEffect(() => { last.current = null; setPage(null); setShow(null); void load() }, [load])

  const row = page?.rows.find((r) => r.id === at) ?? null, old = page?.papers.find((p) => p.id === (form?.replaces ?? form?.certId)) ?? null
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => f && { ...f, [key]: value })
  const openFile = async (href: string, name: string) => { const no = await saveFile(href, name); if (no) say.failed(no) }
  const upload = async (file: File) => {
    setTaken(file); setBusy('Nexus reads the PDF…'); setNote(null)
    try {
      const data = new FormData(); data.append('file', file)
      const res = await fetch(`${getBackendUrl()}/api/products-tabs/papers/file`, { method: 'POST', body: data }), answer = (await res.json().catch(() => null)) as { file: PaperFile; read: PaperFacts | null; noFiles: string | null } | null
      if (!res.ok || !answer) { setNote(failureWords(res.status, answer)); return }
      setForm((f) => { const next = { ...(f ?? emptyForm('CE', null)), file: answer.file.key ? answer.file : f?.certId ? f.file : null }; return answer.read ? withFacts(next, answer.read, facts) : next })
      setFacts(answer.read)
      setNote([answer.read ? null : 'Nexus found no words it knows in this PDF. It may be a scanned picture: type the fields.', answer.noFiles ? `${answer.noFiles} Nexus read the PDF, but cannot keep it.` : null].filter(Boolean).join(' ') || null)
    } catch { setNote(UNREACHABLE) } finally { setBusy(null) }
  }
  const press = async <T,>(words: string, path: string, body: unknown, then: (data: T) => void) => {
    setBusy(words)
    const a = await send<T>(path, body)
    setBusy(null)
    if (a.error !== null) { setNote(a.error); return }
    then(a.data as T); void load(); onChanged()
  }
  const back = (path: string, body: unknown) => async () => { const b = await send(path, body); void load(); onChanged(); return b.error }
  const save = () => form && page && press<{ undo: PaperUndo }>('Saving…', `/products-tabs/papers/${page.id}`, askOf(form), (a) => say.done(`The ${form.certId ? '' : 'new '}${kindName(form.kind)} is saved${form.also.length ? ` for ${plural(form.also.length + 1, 'product')}` : ''}.${form.until ? ` Nexus tells you ${page.warn.days} days before it ends.` : ''}`, back('/products-tabs/papers/undo', { undo: a.undo })))
  const remove = () => form?.certId && press<{ undo: PaperUndo; products: number }>('Deleting…', `/products-tabs/papers/delete/${form.certId}`, {}, (a) => say.done(`The ${kindName(form.kind)} is deleted${a.products > 1 ? `, for ${plural(a.products, 'product')}` : ''}.`, back('/products-tabs/papers/undo', { undo: a.undo })))
  const saveCode = () => page && press<{ undo: unknown }>('Saving…', `/products-tabs/papers/${page.id}/customs`, { code: hs }, (a) => say.done('The customs code is saved.', back('/products-tabs/papers/customs/undo', { undo: a.undo })))
  const saveWarn = () => { if (!warn || !page) return; const was = { days: page.warn.days, mail: page.warn.mail, people: page.warn.people.filter((x) => x.on).map((x) => x.id) }; void press('Saving…', '/products-tabs/papers/warn', { ...warn, days: Number(warn.days) }, () => { setShow(null); say.done(`Nexus tells you ${warn.days} days before a paper ends.`, back('/products-tabs/papers/warn', was)) }) }

  if (!page) return problem ? <EmptyState title="Nexus could not read the papers" description={problem} action={<Button size="sm" onClick={() => void load()}>Try again</Button>} /> : <div className={s.papers} aria-busy="true"><Skeleton height={380} /><Skeleton height={380} /></div>
  const people = page.warn.people.filter((x) => x.on).map((x) => x.name), history = page.papers.filter((p) => p.replaced), unfinished = page.all.without.filter((x) => x.unfinished).length, { ending, without, endingBefore } = page.all
  const ticks = [...page.others.filter((o) => o.same && !o.hasPaper).slice(0, 2), ...page.others.filter((o) => more.includes(o.id))].filter((o, i, all) => all.findIndex((x) => x.id === o.id) === i)
  const file = form?.file === undefined ? old?.file ?? null : form.file ? { ...form.file, href: '' } : null, daysOk = !!warn && /^\d+$/.test(warn.days) && Number(warn.days) >= 7 && Number(warn.days) <= 365
  const toggle = (what: NonNullable<typeof show>, label = 'Show') => <Button size={size} touch={narrow} aria-expanded={show === what} heldReason={what === 'warn' ? held : null} onClick={() => setShow(show === what ? null : what)}>{show === what ? 'Hide' : label}</Button>
  const names = (list: ReadonlyArray<{ id: string; name: string }>) => <ul className={s.names}>{list.map((x) => <li key={x.id}><Button variant="link" inline wrap onClick={() => onGo(x.id)}>{x.name}</Button></li>)}</ul>
  const pickRow = (rowId: string) => { openRow(page, rowId); if (narrow) window.setTimeout(() => side.current?.scrollIntoView({ block: 'start' }), 60) }
  return (
    <div className={s.papers}>
      <div className={s.col}>
        <Card header="Papers of this product" description="Only what a country really asks" headingLevel={3} padded={false} headerAction={<Button size={size} touch={narrow} heldReason={held ?? busy} onClick={() => { setAt(null); setTaken(null); last.current = null; fill(emptyForm('CE', null), null); pickPdf((f) => void upload(f)) }}><Upload size={13} aria-hidden /> Add a paper</Button>}>
          {page.rows.map((x) => (
            <Button variant="quiet" block key={x.id} className={s.paper} aria-current={x.id === at ? 'true' : undefined} onClick={() => pickRow(x.id)}>
              <span><b>{x.kind}</b><small>{x.what}</small></span>
              <span><Pill tone={x.tone} dot={x.tone !== 'neutral'} size="sm">{x.word}</Pill>{x.until && <small>until {x.until}</small>}</span>
              <span>{x.places}</span>
            </Button>
          ))}
          {history.length > 0 && <div className={s.all}><span><b>History</b><small>{plural(history.length, 'older paper')}</small></span>{toggle('history')}</div>}
          {show === 'history' && <ul className={s.names}>{history.map((p) => <li key={p.id}>{kindName(kindOf(p.kind))}{p.number ? ` ${p.number}` : ''}{p.until ? `, until ${day(p.until)}` : ''}{p.file && <> · <Button variant="link" inline onClick={() => void openFile(p.file!.href, p.file!.name)}>Open the file</Button></>}</li>)}</ul>}
        </Card>
        <Card header="In all your products" headingLevel={3} padded={false}>
          <div className={s.all}><span><b>{ending.length ? `${plural(ending.length, 'paper')} ${ending.length === 1 ? 'ends' : 'end'} before ${endingBefore}` : `No paper ends before ${endingBefore}`}</b><small>{ending.length ? someNames(ending) : 'Nothing to do'}</small></span>{ending.length > 0 && toggle('ending')}</div>
          {show === 'ending' && names(ending.map((x) => ({ id: x.id, name: `${x.name} · ${x.until}` })))}
          <div className={s.all}><span><b>{without.length ? `${plural(without.length, 'product')} ${without.length === 1 ? 'has' : 'have'} no CE test paper` : 'Every protective product has its CE test paper'}</b><small>{without.length ? (unfinished ? `${unfinished} of them ${unfinished === 1 ? 'is' : 'are'} not finished yet` : someNames(without)) : 'Nothing to do'}</small></span>{without.length > 0 && toggle('without')}</div>
          {show === 'without' && names(without)}
          <div className={s.all}><span><b>Nexus tells you {page.warn.days} days before a paper ends</b><small>In the bell{page.warn.mail ? ` and by e-mail${page.warn.mailsOn === false ? ' (when Nexus can send mails)' : ''}` : ''}, to {people.length ? people.join(' and ') : 'nobody yet'}</small></span>{toggle('warn', 'Change')}</div>
          {show === 'warn' && warn && (
            <div className={s.warn}>
              <Field label="Days before" error={daysOk ? undefined : 'Between 7 and 365.'}><Input size={size} touch={narrow} inputMode="numeric" value={warn.days} onChange={(e) => setWarn({ ...warn, days: e.target.value.trim() })} /></Field>
              <Checkbox label="By e-mail too" checked={warn.mail} onChange={() => setWarn({ ...warn, mail: !warn.mail })} />
              <div className={s.more} role="group" aria-label="Who">{page.warn.people.map((x) => <Checkbox key={x.id} label={x.name} checked={warn.people.includes(x.id)} onChange={() => setWarn({ ...warn, people: warn.people.includes(x.id) ? warn.people.filter((p) => p !== x.id) : [...warn.people, x.id] })} />)}</div>
              <Button size={size} touch={narrow} variant="primary" heldReason={busy ?? (!warn.people.length ? 'Choose at least one person.' : !daysOk ? 'Between 7 and 365 days.' : null)} onClick={saveWarn}>Save</Button>
            </div>
          )}
        </Card>
      </div>
      <div ref={side}>
        {form?.kind === 'MANUAL' ? (
          <BuyerPaper key="new" buyer={page.buyer} held={held} narrow={narrow} say={say} start={taken} onKind={(k) => set('kind', k)} onChanged={() => { last.current = 'MANUAL'; void load(); onChanged() }} />
        ) : form ? (
          <Card header={form.certId ? kindName(form.kind) : `New ${kindName(form.kind)}`} description={form.replaces && old ? `It takes the place of the one that ${old.until ? `ends on ${day(old.until)}` : 'is there now'}` : form.certId ? (old?.by ? `Put in by ${old.by}` : 'Repair a word, or put in the file') : 'Take the PDF: Nexus reads it'} headingLevel={3}>
            <div className={s.form}>
              <div className={s.span}>{file
                ? <FileRow name={file.name} size={file.bytes ?? undefined} status={file.pages ? plural(file.pages, 'page') : undefined} onReplace={held ? undefined : () => pickPdf((f) => void upload(f))} onRemove={held ? undefined : () => set('file', null)} actions={file.href ? (/^https?:/.test(file.href) ? <Button asChild size="sm" variant="quiet"><a href={file.href} target="_blank" rel="noreferrer">Open <ExternalLink size={12} aria-hidden /></a></Button> : <Button size="sm" variant="quiet" onClick={() => void openFile(file.href, file.name)}>Open</Button>) : undefined} />
                : <Button touch={narrow} heldReason={held ?? busy} onClick={() => pickPdf((f) => void upload(f))}><Upload size={14} aria-hidden /> {busy ?? 'Take the PDF'}</Button>}</div>
              {facts && <div className={`${s.readBy} ${s.span}`}><Sparkles size={16} aria-hidden /><span>Nexus read these from the PDF. Look at them, then save.</span></div>}
              {note && <p className={`${s.note} ${s.span}`} role="status">{note}</p>}
              <Field label="Kind"><Select size={size} touch={narrow} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, level: LEVELS[e.target.value]?.includes(form.level) ? form.level : '' })}>{KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></Field>
              <Field label="Number"><Input size={size} touch={narrow} value={form.number} maxLength={80} onChange={(e) => set('number', e.target.value)} /></Field>
              <Field label="Rule it follows"><Input size={size} touch={narrow} list="nexus-paper-rules" value={form.rule} maxLength={80} onChange={(e) => set('rule', e.target.value)} /></Field>
              <Field label="Class"><Select size={size} touch={narrow} value={form.level} onChange={(e) => set('level', e.target.value)}><option value="">none</option>{[...new Set([...(LEVELS[form.kind] ?? []), ...(form.level ? [form.level] : [])])].map((l) => <option key={l} value={l}>{l}</option>)}</Select></Field>
              <Field label="Given by"><Input size={size} touch={narrow} value={form.givenBy} maxLength={120} onChange={(e) => set('givenBy', e.target.value)} /></Field>
              <Field label="For"><Select size={size} touch={narrow} value={form.colour} onChange={(e) => set('colour', e.target.value)}><option value="">All colours and sizes</option>{page.colours.length > 1 && page.colours.map((c) => <option key={c} value={c}>Only {c}</option>)}</Select></Field>
              <Field label="From"><DateField size={size} value={form.from} onChange={(v) => set('from', v)} ariaLabel="From" /></Field>
              <Field label="Until"><DateField size={size} value={form.until} onChange={(v) => set('until', v)} ariaLabel="Until" /></Field>
              <div className={s.span}><b className={s.label}>The same paper is also for</b><div className={s.more}>{old && form.certId && old.also.map((o) => <span key={o.id} className={s.quiet}>{o.name}</span>)}{ticks.map((o) => <Checkbox key={o.id} label={o.name.split(',')[0]} checked={form.also.includes(o.id)} onChange={() => set('also', form.also.includes(o.id) ? form.also.filter((x) => x !== o.id) : [...form.also, o.id])} />)}<Combobox className={s.other} placeholder="Another product" value="" onChange={(v) => { if (!v) return; setMore((m) => [...m, v]); set('also', [...new Set([...form.also, v])]) }} options={page.others.filter((o) => !form.also.includes(o.id)).map((o) => ({ value: o.id, label: `${o.name} · ${o.sku}` }))} /></div></div>
              <div className={`${s.btns} ${s.span}`}>
                <Button touch={narrow} variant="primary" heldReason={held ?? busy ?? heldWords(form, had)} onClick={() => void save()}><FileText size={14} aria-hidden /> Save the paper</Button>
                {form.certId && <Button touch={narrow} variant="quiet" heldReason={held ?? busy} onClick={() => void remove()}><Trash2 size={14} aria-hidden /> Delete</Button>}
                {form.replaces && <span className={s.quiet}>The old paper stays in the history. <Button variant="link" inline onClick={() => old && fill(formOf(old), formOf(old))}>Open the old one</Button></span>}
                {form.certId && <Button variant="link" size="sm" heldReason={held} onClick={() => fill(emptyForm(form.kind, form.certId), null)}>A new one in its place</Button>}
              </div>
            </div>
            <datalist id="nexus-paper-rules">{(RULES[form.kind] ?? []).map((r) => <option key={r} value={r} />)}</datalist>
          </Card>
        ) : row?.id === 'HS' ? (
          <Card header="Customs code" description="A parcel to a country outside the EU needs it. The first 6 numbers are the same everywhere" headingLevel={3}>
            <div className={s.form}><Field label="Customs code"><Input size={size} touch={narrow} inputMode="numeric" placeholder="6 to 10 numbers" value={hs} maxLength={14} onChange={(e) => setHs(e.target.value)} /></Field>
              {note && <p className={`${s.note} ${s.span}`} role="alert">{note}</p>}
              <div className={`${s.btns} ${s.span}`}><Button touch={narrow} variant="primary" heldReason={held ?? busy ?? (hs.trim() === (page.hsCode ?? '') ? 'Nothing changed.' : null)} onClick={() => void saveCode()}>Save the code</Button><span className={s.quiet}>For all colours and sizes. A size with another code keeps it.</span></div></div>
          </Card>
        ) : row?.id === 'PERSON' ? (
          <Card header="Responsible person in the EU" description={row.what} headingLevel={3}><p className={s.quiet}>A company in the EU stands for each product. For your own brand it is you: the name and the address of your company. <Button asChild variant="link" inline><Link href="/settings/company">Open Settings, Company</Link></Button></p></Card>
        ) : row?.id === 'MANUAL' ? (
          <BuyerPaper key="row" buyer={page.buyer} held={held} narrow={narrow} say={say} start={null} onChanged={() => { void load(); onChanged() }} />
        ) : null}
      </div>
    </div>
  )
}
