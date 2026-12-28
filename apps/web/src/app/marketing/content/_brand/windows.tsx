'use client'

/** The small windows of the Brand kit: a logo, a colour, a font, a word, a mark for photos, the test text, and what does not follow the kit. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { FlaskConical, ImagePlus, Trash2 } from 'lucide-react'
import { Field, FileDropzone, Listbox, Modal, ProgressBar } from '@/design-system/components'
import { Button, Input, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { failureWords, UNREACHABLE, upload } from '../_lib/api'
import { languageName } from '../_lib/words'
import { Picture } from '../_parts/Press'
import { Foot, PickFile, useSend } from '../_library/windows'
import { followHref, hexOf, listOf, MARKS, type Colour, type Follow, type Font, type Logo, type Mark, type Word } from './model'
import s from './brand.module.css'

const Drop = ({ onDrop, label }: { onDrop(): void; label: string }) => <Button size="sm" variant="danger-outline" onClick={onDrop}><Trash2 size={14} aria-hidden />{label}</Button>
const Form = ({ onSubmit, children }: { onSubmit(): void; children: ReactNode }) => <form className={s.form} onSubmit={event => { event.preventDefault(); onSubmit() }}>{children}</form>

export function LogoWindow({ logo, onClose, onSave, onDrop }: { logo: Logo | null; onClose(): void; onSave(logo: Logo): void; onDrop(): void }) {
  const [file, setFile] = useState<{ id?: string; url: string | null } | null>(logo ? { id: logo.assetId, url: logo.url ?? null } : null), [name, setName] = useState(logo?.name ?? ''), [words, setWords] = useState(logo?.words ?? ''), [pick, setPick] = useState(!logo), [part, setPart] = useState<number | null>(null), [error, setError] = useState<string | null>(null)
  const save = () => { if (file && name.trim()) onSave({ ...logo, name: name.trim(), words: words.trim(), assetId: file.id, url: file.url }) }
  const take = async (files: File[]) => { if (!files[0]) return; setPart(0); setError(null); const a = await upload<{ id: string; url: string }>('/library/upload', files[0], setPart); setPart(null); if (a.error !== null) { setError(a.error); return } setFile({ id: a.data.id, url: a.data.url }); setName(n => n || files[0].name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')); setPick(false) }
  return <Modal open onClose={onClose} size={pick ? 'xl' : 'md'} title={logo ? 'Change the logo' : 'Add a logo'} footer={<Foot busy={false} onClose={onClose} left={logo && <Drop onDrop={onDrop} label="Take it out" />}><Button variant="primary" heldReason={!file ? 'Choose the picture first.' : name.trim() ? null : 'Give it a name.'} onClick={save}>{logo ? 'Save' : 'Add it'}</Button></Foot>}>
    <Form onSubmit={save}>
      {file && !pick && <div className={s.logoNow}><span className={s.logoShot}><Picture source={{ url: file.url }} px={320} fit="contain" /></span><Button size="sm" variant="secondary" onClick={() => setPick(true)}><ImagePlus size={14} aria-hidden />Another picture</Button></div>}
      {!pick && <><Field label="Name"><Input data-autofocus value={name} maxLength={60} placeholder="Dark" onChange={e => setName(e.target.value)} /></Field><Field label="What it is for"><Input value={words} maxLength={80} placeholder="For light pages" onChange={e => setWords(e.target.value)} /></Field></>}
      {pick && <>{part === null ? <FileDropzone accept="image/*,.svg" onFiles={files => void take(files)} hint="Drop a logo here, or take one of the library below." /> : <ProgressBar value={Math.round(part * 100)} ariaLabel="Uploading the logo" />}{error && <p className={s.wrong} role="alert">{error}</p>}<PickFile onPick={t => { setFile({ id: t.id, url: t.url }); setName(n => n || t.title); setPick(false) }} /></>}
    </Form>
  </Modal>
}

export function ColourWindow({ colour, onClose, onSave, onDrop }: { colour: Colour | null; onClose(): void; onSave(colour: Colour): void; onDrop(): void }) {
  const [name, setName] = useState(colour?.name ?? ''), [text, setText] = useState(colour?.hex ?? ''), [words, setWords] = useState(colour?.words ?? ''), hex = hexOf(text), save = () => { if (hex && name.trim()) onSave({ ...colour, name: name.trim(), hex, words: words.trim() }) }
  return <Modal open onClose={onClose} size="sm" sheet title={colour ? 'Change the colour' : 'Add a colour'} footer={<Foot busy={false} onClose={onClose} left={colour && <Drop onDrop={onDrop} label="Take it out" />}><Button variant="primary" heldReason={!hex ? 'Write the colour first, like #2B3038.' : name.trim() ? null : 'Give it a name.'} onClick={save}>{colour ? 'Save' : 'Add it'}</Button></Foot>}>
    <Form onSubmit={save}><Field label="Colour" error={text && !hex ? 'A colour looks like #2B3038.' : undefined}><span className={s.hexRow}><Input type="color" fieldClassName={s.well} aria-label="Choose the colour" value={(hex ?? '#000000').toLowerCase()} onChange={e => setText(e.target.value.toUpperCase())} /><Input data-autofocus aria-label="Colour in letters and numbers" placeholder="#2B3038" value={text} maxLength={7} onChange={e => setText(e.target.value)} /></span></Field>
      <Field label="Name"><Input value={name} maxLength={60} placeholder="Night" onChange={e => setName(e.target.value)} /></Field><Field label="What it is for"><Input value={words} maxLength={80} placeholder="Text" onChange={e => setWords(e.target.value)} /></Field></Form>
  </Modal>
}

export function FontWindow({ font, onClose, onSave, onDrop }: { font: Font | null; onClose(): void; onSave(font: Font): void; onDrop(): void }) {
  const [f, setF] = useState<Font>(font ?? { name: 'Titles', family: '', weight: 'Bold', role: 'heading' }), set = (change: Partial<Font>) => setF(x => ({ ...x, ...change })), save = () => { if (f.family.trim()) onSave({ ...f, name: f.name.trim() || (f.role === 'body' ? 'Texts' : 'Titles'), family: f.family.trim(), sample: f.sample?.trim() || undefined }) }
  return <Modal open onClose={onClose} size="sm" sheet title={font ? 'Change the font' : 'Add a font'} subtitle="Its name, so that people and the AI use the same one. You see it here when it is on your computer." footer={<Foot busy={false} onClose={onClose} left={font && <Drop onDrop={onDrop} label="Take it out" />}><Button variant="primary" heldReason={f.family.trim() ? null : 'Write the name of the font first.'} onClick={save}>{font ? 'Save' : 'Add it'}</Button></Foot>}>
    <Form onSubmit={save}><div className={s.row}><SegmentedControl size="sm" ariaLabel="For" value={f.role === 'body' ? 'body' : 'heading'} onChange={role => set({ role, name: role === 'body' ? 'Texts' : 'Titles', weight: role === 'body' ? 'Regular' : 'Bold' })} options={[{ value: 'heading', label: 'For titles' }, { value: 'body', label: 'For texts' }]} /></div>
      <Field label="Name of the font"><Input data-autofocus value={f.family} maxLength={80} placeholder="Barlow Condensed" onChange={e => set({ family: e.target.value })} /></Field>
      <Field label="Thickness"><Listbox width="100%" ariaLabel="Thickness" value={f.weight ?? 'Regular'} onChange={weight => set({ weight })} options={[...new Set(['Light', 'Regular', 'Medium', 'Semibold', 'Bold', 'Black', f.weight ?? 'Regular'])].map(w => ({ value: w, label: w }))} /></Field>
      <Field label="Example"><Input value={f.sample ?? ''} maxLength={80} placeholder="Built for rain" onChange={e => set({ sample: e.target.value })} /></Field></Form>
  </Modal>
}

export function WordWindow({ base, kind, word, language, onClose, onSaved, onDrop }: { base: string; kind: Word['kind']; word: Word | null; language: string; onClose(): void; onSaved(words: string): void; onDrop(): void }) {
  const use = kind === 'USE', [main, setMain] = useState(word ? (word.kind === 'USE' ? word.say : word.word) : ''), [not, setNot] = useState(word?.kind === 'USE' ? word.not.join(', ') : ''), [instead, setInstead] = useState(word?.kind === 'AVOID' ? word.instead : ''), [why, setWhy] = useState(word?.why ?? ''), [english, setEnglish] = useState(word?.english ?? ''), { busy, error, run } = useSend()
  const save = async () => { if (!main.trim()) return; const r = await run(word ? 'PUT' : 'POST', `${base}/words${word ? `/${encodeURIComponent(word.id)}` : ''}`, { kind, language, word: main.trim(), ...(use ? { not: listOf(not) } : { instead: instead.trim() }), why: why.trim(), english: english.trim() }); if (r) onSaved(`“${main.trim()}” is ${word ? 'changed' : 'in the list'}.`) }
  return <Modal open onClose={onClose} size="sm" sheet title={`${word ? 'Change the word' : use ? 'A word to use' : 'A word to avoid'} · ${languageName(language)}`} subtitle={word?.everyBrand ? 'It counts for every brand.' : undefined} footer={<Foot busy={busy} onClose={onClose} left={word && <Drop onDrop={onDrop} label="Take it out" />}><Button variant="primary" heldReason={busy ? 'Saving…' : main.trim() ? null : 'Write the word first.'} onClick={() => void save()}>{word ? 'Save' : 'Add it'}</Button></Foot>}>
    <Form onSubmit={() => void save()}>
      <Field label={use ? 'We say' : 'Word'}><Input data-autofocus lang={language} value={main} maxLength={120} onChange={e => setMain(e.target.value)} /></Field>
      {use ? <Field label="We do not say" hint="More than one? Put commas between them."><Input lang={language} value={not} maxLength={300} onChange={e => setNot(e.target.value)} /></Field> : <><Field label="We say instead" hint="The A+ editor changes it with one press."><Input lang={language} value={instead} maxLength={120} onChange={e => setInstead(e.target.value)} /></Field><Field label="Why"><Input value={why} maxLength={200} placeholder="Amazon wants proof" onChange={e => setWhy(e.target.value)} /></Field></>}
      {language !== 'en' && <Field label="In English"><Input value={english} maxLength={120} onChange={e => setEnglish(e.target.value)} /></Field>}
      {error && <p className={s.wrong} role="alert">{error}</p>}
    </Form>
  </Modal>
}

export function MarkWindow({ brand, mark, onClose, onSaved }: { brand: string; mark: Mark | null; onClose(): void; onSaved(words: string): void }) {
  const [name, setName] = useState(mark?.name ?? ''), [type, setType] = useState(mark?.type ?? 'corner_logo'), [config, setConfig] = useState<Record<string, unknown>>(mark?.config ?? { position: 'SE', widthPct: 18, opacity: 100 }), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), set = (change: Record<string, unknown>) => setConfig(c => ({ ...c, ...change })), text = String(config.text ?? ''), written = type === 'overlay_band' || type === 'diagonal_text'
  const call = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown, words: string) => { setBusy(true); setError(null); try { const r = await fetch(`${getBackendUrl()}/api/${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) }); if (r.ok) onSaved(words); else setError(failureWords(r.status, await r.json().catch(() => null))) } catch { setError(UNREACHABLE) } finally { setBusy(false) } }
  const save = () => void call(mark ? 'PATCH' : 'POST', mark ? `brand-watermarks/${encodeURIComponent(mark.id)}` : `brand-kits/${encodeURIComponent(brand)}/watermarks`, { name: name.trim(), type, config }, `The mark “${name.trim()}” is ${mark ? 'changed' : 'in the kit'}.`), why = busy ? 'Saving…' : !name.trim() ? 'Give it a name.' : written && !text.trim() ? 'Write the text first.' : null
  return <Modal open onClose={onClose} size="sm" sheet title={mark ? 'Change the mark' : 'Add a mark'} subtitle="One press puts it on a photo in “Make a version”. The original stays as it is." footer={<Foot busy={busy} onClose={onClose} left={mark && <Drop label="Delete" onDrop={() => void call('DELETE', `brand-watermarks/${encodeURIComponent(mark.id)}`, null, `The mark “${mark.name}” is gone.`)} />}><Button variant="primary" heldReason={why} onClick={save}>{mark ? 'Save' : 'Add it'}</Button></Foot>}>
    <Form onSubmit={() => { if (!why) save() }}><Field label="Name"><Input data-autofocus value={name} maxLength={80} onChange={e => setName(e.target.value)} /></Field>
      <Field label="Kind"><Listbox width="100%" ariaLabel="Kind" value={type} onChange={v => { setType(v); set({ position: v === 'overlay_band' ? 'bottom' : v === 'corner_logo' ? 'SE' : 'center' }) }} options={MARKS.map(m => ({ value: m.id, label: m.label }))} /></Field>
      {written && <Field label="Text"><Input value={text} maxLength={type === 'overlay_band' ? 120 : 40} onChange={e => set({ text: e.target.value })} /></Field>}
      {type === 'corner_logo' && <Field label="Place"><Listbox width="100%" ariaLabel="Place" value={String(config.position ?? 'SE')} onChange={position => set({ position })} options={[['NW', 'Top left'], ['NE', 'Top right'], ['SW', 'Bottom left'], ['SE', 'Bottom right']].map(([value, label]) => ({ value, label }))} /></Field>}
      {type === 'overlay_band' && <Field label="Place"><Listbox width="100%" ariaLabel="Place" value={String(config.position ?? 'bottom')} onChange={position => set({ position })} options={[{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }]} /></Field>}
      {!written && <Field label="Size"><Listbox width="100%" ariaLabel="Size" value={String(config.widthPct ?? 18)} onChange={v => set({ widthPct: Number(v) })} options={[...new Set([10, 12, 18, 26, 36, 50, Number(config.widthPct ?? 18)])].sort((a, b) => a - b).map(n => ({ value: String(n), label: `${n} % of the photo` }))} /></Field>}
      {error && <p className={s.wrong} role="alert">{error}</p>}</Form>
  </Modal>
}

/** One text in the voice of the brand, to read and to feel. Nothing is kept. */
export function VoiceWindow({ base, languages, first, onClose }: { base: string; languages: string[]; first: string; onClose(): void }) {
  const [language, setLanguage] = useState(first), [text, setText] = useState<{ text: string; english: string; about: string | null } | null>(null), { busy, error, run } = useSend(), asked = useRef('')
  const ask = useCallback((l: string) => { asked.current = l; setText(null); void run<{ text: string; english: string; about: string | null }>('POST', `${base}/test-voice`, { language: l }).then(r => { if (r && asked.current === l) setText(r) }) }, [base, run])
  useEffect(() => { ask(first) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Modal open onClose={onClose} size="md" sheet title="Test the voice" subtitle={text?.about ? `About ${text.about}. Nothing is saved.` : 'The AI writes two sentences. Nothing is saved.'} footer={<Foot busy={false} onClose={onClose}><Button variant="secondary" heldReason={busy ? 'Writing…' : null} onClick={() => ask(language)}><FlaskConical size={14} aria-hidden />Write another one</Button></Foot>}>
    <div className={s.form}><div className={s.row}><SegmentedControl size="sm" ariaLabel="Language" value={language} onChange={l => { setLanguage(l); ask(l) }} options={languages.map(l => ({ value: l, label: l.toUpperCase() }))} /></div>
      {error ? <p className={s.wrong} role="alert">{error}</p> : !text ? <Skeleton height={90} radius={8} /> : <div className={s.ai}><blockquote lang={language}>“{text.text}”</blockquote>{language !== 'en' && text.english && <p>English: “{text.english}”</p>}</div>}</div>
  </Modal>
}

export function FollowWindow({ line, onClose }: { line: Follow; onClose(): void }) {
  return <Modal open onClose={onClose} size="lg" title={line.title} subtitle={line.count === null ? undefined : `${line.count} to look at`}>
    <ul className={s.checkList} data-wide="">{line.items.map((item, i) => { const href = followHref(item.link); return <li key={i}><span><b>{item.name}</b>{item.words}</span>{href && <Button asChild size="xs" variant="secondary"><Link href={href}>Open</Link></Button>}</li> })}</ul>
  </Modal>
}
