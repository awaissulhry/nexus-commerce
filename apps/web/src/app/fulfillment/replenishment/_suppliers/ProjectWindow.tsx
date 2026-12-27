'use client'

/** Suppliers › New products › one idea: Overview · Spec · Factories · Files · Papers · Pack. Each field is saved when you leave it. */
import { useCallback, useState } from 'react'
import { ArrowDown, ArrowUp, FileText, Package, Plus, Rocket, Send, Star, Trash2 } from 'lucide-react'
import { Banner, Card, Field, FileDropzone, Listbox, Modal, Thumbnail, useToast } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, Pill, Select, Tag, Textarea } from '@/design-system/primitives'
import { Hidden } from '@/app/_shared/hidden/Hidden'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useCommandKey } from '@/lib/command-key'
import { NOT_AN_AMOUNT, amountError, typedCents, typedWhole } from '@/lib/typed-money'
import Link from '@/lib/workspaces/Link'
import { DayField } from '../_buying/DayField'
import { openFile, PROJECTS_API, request, requestOnce, wordsOf } from '../_buying/api'
import { amount, LANGUAGES, plural } from '../_buying/buyingWords'
import { EMAIL } from '../_buying/orderModel'
import { useSupplierNames } from '../_buying/useSupplierNames'
import { useWindowRead } from '../_window/useWindowRead'
import { ProjectSpec } from './ProjectSpec'
import { SavedInput } from './SupplierProducts'
import { compareFactories, FILE_KINDS, isImage, paperName, PAPERS, PAPER_STATES, SAMPLES, STATUSES, type Project } from './projectTypes'
import type { ProjectTab } from './suppliersParams'
import s from '../_buying/buying.module.css'

type Run = (work: () => Promise<unknown>, words?: string) => Promise<boolean>
interface Part { p: Project; url: string; run: Run; narrow: boolean; held: string | null }

export function ProjectWindow({ id, tab, narrow, held, onTab, onClose, onChanged, onPo }: { id: string; tab: ProjectTab; narrow: boolean; held: string | null; onTab: (t: ProjectTab) => void; onClose: () => void; onChanged: () => void; onPo: (id: string) => void }) {
  const { toast } = useToast()
  const url = `${PROJECTS_API}/${encodeURIComponent(id)}`
  const read = useWindowRead<Project>(url)
  const [ask, setAsk] = useState<'launch' | 'sample' | null>(null)
  const { reload } = read
  const run: Run = useCallback(async (work, words) => { let ok = true; try { await work(); if (words) toast(words, 'success') } catch (e) { ok = false; toast(wordsOf(e), 'danger', { duration: 9000 }) } reload(); onChanged(); return ok }, [toast, reload, onChanged])
  const p = read.data
  if (!p) return <DetailModal open onClose={onClose} fixedHeight title="New product" loading={!read.error} error={read.error ?? undefined} onRetry={read.reload} />
  const missing = p.certifications.filter((c) => c.required && c.status !== 'APPROVED').length
  const chosen = p.candidates.find((c) => c.isSelected)
  const launchHeld = held ?? (missing ? `${plural(missing, 'paper')} must be here first` : null)
  const part: Part = { p, url, run, narrow, held }
  return (
    <>
      <DetailModal
        open onClose={onClose} fixedHeight title={<span className={s.windowTitle}>{p.name}</span>} subtitle={[p.code, p.productType, chosen ? `made by ${chosen.supplier.name}` : 'no factory chosen yet'].filter(Boolean).join(' · ')}
        meta={<><Tag>{STATUSES.find(([k]) => k === p.status)?.[1] ?? (p.linkedProductId ? 'Launched' : p.status)}</Tag>{p.targetCostCents !== null && <Tag>Target {amount(p.targetCostCents, 'EUR')}</Tag>}{missing > 0 && <Tag tone="warning">{plural(missing, 'paper')} missing</Tag>}</>}
        tabs={[{ id: 'overview', label: 'Overview' }, { id: 'spec', label: 'Spec', count: p.sizeChart?.rows.length ?? 0 }, { id: 'sourcing', label: 'Factories', count: p.candidates.length }, { id: 'files', label: 'Files', count: p.attachments.length }, { id: 'compliance', label: 'Papers', count: p.certifications.length }, { id: 'pack', label: 'Pack for the factory' }]}
        activeTab={tab} onTabChange={(t) => onTab(t as ProjectTab)} tabsLabel="Parts of the new product"
        footer={(
          <div className={s.foot}>
            <Button touch={narrow} heldReason={held ?? (chosen ? null : 'Choose a factory first')} onClick={() => setAsk('sample')}><Package size={14} aria-hidden /> Order a sample</Button>
            <span className={s.grow} />
            {p.linkedProductId ? <Button variant="primary" touch={narrow} asChild><Link href={`/products/${p.linkedProductId}/edit`}>Open the product</Link></Button> : <Button variant="primary" touch={narrow} heldReason={launchHeld} onClick={() => setAsk('launch')}><Rocket size={14} aria-hidden /> Make the product</Button>}
          </div>
        )}
      >
        <div className={s.body}>
          {read.error && <Banner tone="warning" title="Could not refresh this page" action={<Button size="sm" onClick={reload}>Try again</Button>}>{read.error}</Banner>}
          {tab === 'overview' && <Overview {...part} onPo={onPo} missing={missing} onTab={onTab} />}
          {tab === 'spec' && <ProjectSpec key={p.id} p={p} narrow={narrow} readOnly={!!held} onSave={(body) => void run(() => request('PATCH', url, body))} />}
          {tab === 'sourcing' && <Factories {...part} />}
          {tab === 'files' && <Files {...part} />}
          {tab === 'compliance' && <Papers {...part} />}
          {tab === 'pack' && <Pack {...part} email={null} />}
        </div>
      </DetailModal>
      {ask === 'launch' && <Launch p={p} url={url} narrow={narrow} onClose={() => setAsk(null)} onDone={() => { setAsk(null); reload(); onChanged() }} />}
      {ask === 'sample' && chosen && <Sample p={p} url={url} name={chosen.supplier.name} narrow={narrow} onClose={() => setAsk(null)} onDone={(poId) => { setAsk(null); reload(); onChanged(); onPo(poId) }} />}
    </>
  )
}

function Overview({ p, url, run, narrow, held, onPo, missing, onTab }: Part & { onPo: (id: string) => void; missing: number; onTab: (t: ProjectTab) => void }) {
  const { toast } = useToast()
  const save = (body: Record<string, unknown>) => void run(() => request('PATCH', url, body))
  const [brief, setBrief] = useState<string | null>(null)
  const chosen = p.candidates.find((c) => c.isSelected)
  const hero = p.linkedProductId ? { tone: 'success' as const, title: 'Launched', why: 'It is a product now. Texts, photos and prices are in the product.' }
    : !p.candidates.length ? { tone: 'info' as const, title: 'Who can make it?', why: 'Add the factories you want to ask.', tab: 'sourcing' as const, words: 'Add a factory' }
      : !chosen ? { tone: 'info' as const, title: 'Choose a factory', why: 'Type the prices, then press the star of the best one.', tab: 'sourcing' as const, words: 'Look at the factories' }
        : missing ? { tone: 'warning' as const, title: `${plural(missing, 'paper')} missing`, why: 'Without them it cannot be sold.', tab: 'compliance' as const, words: 'Look at the papers' } : { tone: 'success' as const, title: 'Ready', why: 'Press "Make the product" when the sample is good.' }
  return (
    <>
      <NextStepHero tone={hero.tone} title={hero.title} description={hero.why} action={'tab' in hero && hero.tab ? <Button size="sm" touch={narrow} onClick={() => onTab(hero.tab!)}>{hero.words}</Button> : undefined} />
      <div className={s.two}>
        <div className={s.col}>
          <Card header="What it must be"><Textarea aria-label="What it must be" rows={6} maxLength={8000} readOnly={!!held} placeholder="For whom, what for, what must be better than what we sell now" value={brief ?? p.brief ?? ''} onChange={(e) => setBrief(e.target.value)} onBlur={() => { if (brief !== null && brief !== (p.brief ?? '')) save({ brief }); setBrief(null) }} /></Card>
          <Card header="Samples we ordered" headerAction={<Tag>{p.purchaseOrders.length}</Tag>}>
            {p.purchaseOrders.length ? <div className={s.list}>{p.purchaseOrders.map((o) => <div key={o.id} className={s.item}><Button variant="link" inline className={s.tap} onClick={() => onPo(o.id)}><b>{o.poNumber}</b></Button><Tag>{o.poKind === 'SAMPLE' ? 'Sample' : 'Order'}</Tag><span className={s.grow} /><Button size="sm" touch={narrow} onClick={() => onPo(o.id)}>Open</Button></div>)}</div> : <span className={s.muted}>None yet. Press Order a sample below.</span>}
          </Card>
        </div>
        <Card header="Details">
          <div className={s.col}>
            <Field label="Name"><SavedInput narrow={narrow} readOnly={!!held} maxLength={200} value={p.name} onSave={(t) => { if (t.trim()) save({ name: t.trim() }) }} /></Field>
            <Field label="Kind of product"><SavedInput narrow={narrow} readOnly={!!held} maxLength={100} placeholder="Not known" value={p.productType ?? ''} onSave={(t) => save({ productType: t })} /></Field>
            <Field label="Step">{p.linkedProductId ? <Input size="sm" readOnly value="Launched" /> : <Select size="sm" touch={narrow} disabled={!!held} value={p.status} onChange={(e) => save({ status: e.target.value })}>{STATUSES.map(([v, words]) => <option key={v} value={v}>{words}</option>)}</Select>}</Field>
            <Field label="Target cost" hint="What one piece may cost us, in euro"><SavedInput narrow={narrow} readOnly={!!held || p.targetCostCents === undefined} suffix="EUR" placeholder={p.targetCostCents === undefined ? 'Hidden' : 'Not known'} value={p.targetCostCents == null ? '' : (p.targetCostCents / 100).toFixed(2)} onSave={(t) => { const c = typedCents(t); if (c === undefined) { toast(amountError(t) ?? NOT_AN_AMOUNT, 'danger'); return } save({ targetCostEur: c === null ? '' : c / 100 }) }} /></Field>
            <Field label="Launch"><DayField size="sm" ariaLabel="Launch" disabled={!!held} value={p.targetLaunchDate?.slice(0, 10) ?? ''} onChange={(d) => save({ targetLaunchDate: d })} /></Field>
          </div>
        </Card>
      </div>
    </>
  )
}

function Factories({ p, url, run, narrow, held }: Part) {
  const { toast } = useToast()
  const names = useSupplierNames()
  const marks = compareFactories(p.candidates, p.targetCostCents)
  const patch = (cid: string, body: Record<string, unknown>, words?: string) => void run(() => request('PATCH', `${url}/candidates/${cid}`, body), words)
  const remove = (c: Project['candidates'][number]) => void run(async () => {
    await request('DELETE', `${url}/candidates/${c.id}`)
    toast(<span className={s.row}>{c.supplier.name} is taken out. <Button size="sm" onClick={() => void run(async () => { const made = await request<{ id: string }>('POST', `${url}/candidates`, { supplierId: c.supplierId }); await request('PATCH', `${url}/candidates/${made.id}`, { quotedCostEur: c.quotedCostCents == null ? null : c.quotedCostCents / 100, sampleStatus: c.sampleStatus ?? '', isSelected: c.isSelected, notes: c.notes ?? '' }) })}>Undo</Button></span>, 'info', { duration: 10_000 })
  })
  const open = (names ?? []).filter((n) => !p.candidates.some((c) => c.supplierId === n.id))
  return (
    <Card header="Factories" description="Ask several, type their prices in euro, and press the star of the one you choose." headerAction={<div className={s.picker}><Listbox size="sm" width="100%" searchable ariaLabel="Add a factory" placeholder={names ? '+ Add a factory' : 'Reading suppliers…'} disabled={!!held || !open.length} options={open.map((n) => ({ value: n.id, label: n.name }))} value="" onChange={(supplierId) => { if (supplierId) void run(() => request('POST', `${url}/candidates`, { supplierId })) }} /></div>}>
      {p.candidates.length === 0 ? <span className={s.muted}>No factory yet. Pick one above. A new factory is added in All suppliers first.</span> : (
        <div className={s.list}>
          {p.candidates.map((c) => (
            <div key={c.id} className={s.item}>
              <Button variant={c.isSelected ? 'primary' : 'secondary'} size="sm" touch={narrow} aria-pressed={c.isSelected} heldReason={held} aria-label={c.isSelected ? `${c.supplier.name} is chosen` : `Choose ${c.supplier.name}`} onClick={() => patch(c.id, { isSelected: !c.isSelected }, c.isSelected ? undefined : `${c.supplier.name} is chosen`)}><Star size={13} aria-hidden /> {c.isSelected ? 'Chosen' : 'Choose'}</Button>
              <span className={s.stack}><b>{c.supplier.name}</b><span className={s.sub}>{plural(c.supplier.leadTimeDays, 'day')} to make{c.supplier.defaultCurrency && c.supplier.defaultCurrency !== 'EUR' ? ` · paid in ${c.supplier.defaultCurrency}` : ''}</span></span>
              {(marks.get(c.id) ?? []).map((m) => <Pill key={m} size="sm" tone={m === 'Over the target' ? 'danger' : m === 'Cheapest' ? 'success' : 'info'}>{m}</Pill>)}
              <span className={s.grow} />
              <span className={s.when}>{c.quotedCostCents === undefined ? <Hidden /> : held ? amount(c.quotedCostCents, 'EUR') : <Quote cents={c.quotedCostCents} name={c.supplier.name} narrow={narrow} onSave={(cents) => patch(c.id, { quotedCostEur: cents === null ? null : cents / 100 })} />}</span>
              <span className={s.when}><Select size="sm" touch={narrow} disabled={!!held} aria-label={`Sample of ${c.supplier.name}`} value={c.sampleStatus ?? ''} onChange={(e) => patch(c.id, { sampleStatus: e.target.value })}>{SAMPLES.map(([v, words]) => <option key={v} value={v}>{words}</option>)}</Select></span>
              <Button variant="quiet" size="sm" touch={narrow} heldReason={held} aria-label={`Take out ${c.supplier.name}`} onClick={() => remove(c)}><Trash2 size={13} aria-hidden /></Button>
              <div className={s.fullRow}><SavedInput narrow={narrow} readOnly={!!held} label={`Notes on ${c.supplier.name}`} placeholder="Notes: smallest order, colours, what they said" maxLength={1000} value={c.notes ?? ''} onSave={(notes) => patch(c.id, { notes })} /></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
/** A price: typed, then saved when you leave the field. */
function Quote({ cents, name, narrow, onSave }: { cents: number | null; name: string; narrow: boolean; onSave: (cents: number | null) => void }) {
  const { toast } = useToast()
  return <SavedInput narrow={narrow} label={`Price of ${name} in euro`} suffix="EUR" placeholder="Price" value={cents == null ? '' : (cents / 100).toFixed(2)} onSave={(t) => { const c = typedCents(t); if (c === undefined) toast(amountError(t) ?? NOT_AN_AMOUNT, 'danger'); else onSave(c) }} />
}

function Files({ p, url, run, narrow, held }: Part) {
  const { toast } = useToast()
  const at = `${url}/attachments`
  const upload = (files: File[]) => void run(async () => { for (const f of files) { const form = new FormData(); form.append('kind', /\.(jpe?g|png|webp|gif)$/i.test(f.name) ? 'REFERENCE' : 'TECH_PACK'); form.append('file', f); await request('POST', at, form) } }, files.length === 1 ? `${files[0].name} is added` : `${files.length} files are added`)
  const move = (i: number, by: -1 | 1) => { const list = [...p.attachments]; [list[i], list[i + by]] = [list[i + by], list[i]]; void run(() => Promise.all(list.map((a, sortOrder) => request('PATCH', `${at}/${a.id}`, { sortOrder })))) }
  return (
    <Card header="Files" description="Drawings, pictures to follow, photos of the sample. Ticked ones go into the pack, in this order.">
      <div className={s.col}>
        <div className={s.list}>
          {p.attachments.map((a, i) => (
            <div key={a.id} className={s.item}>
              <span className={s.updown}><Button variant="quiet" size="sm" aria-label={`Move ${a.filename ?? 'file'} up`} heldReason={held ?? (i ? null : 'It is the first one')} onClick={() => move(i, -1)}><ArrowUp size={12} aria-hidden /></Button><Button variant="quiet" size="sm" aria-label={`Move ${a.filename ?? 'file'} down`} heldReason={held ?? (i < p.attachments.length - 1 ? null : 'It is the last one')} onClick={() => move(i, 1)}><ArrowDown size={12} aria-hidden /></Button></span>
              {isImage(a) ? <Thumbnail src={a.url} alt={a.caption ?? a.filename ?? ''} size="lg" /> : <FileText size={20} aria-hidden />}
              <span className={s.stack}><Button variant="link" inline className={s.tap} onClick={() => openFile(a.url)}>{a.filename ?? 'File'}</Button></span>
              <span className={s.grow}><SavedInput narrow={narrow} readOnly={!!held} label={`Words for ${a.filename ?? 'this file'}`} placeholder="What it shows: where the logo goes" maxLength={300} value={a.caption ?? ''} onSave={(caption) => void run(() => request('PATCH', `${at}/${a.id}`, { caption }))} /></span>
              <Select size="sm" touch={narrow} disabled={!!held} aria-label={`Kind of ${a.filename ?? 'file'}`} value={a.kind} onChange={(e) => void run(() => request('PATCH', `${at}/${a.id}`, { kind: e.target.value }))}>{FILE_KINDS.map(([v, words]) => <option key={v} value={v}>{words}</option>)}</Select>
              <Checkbox checked={a.includeInPack !== false} disabled={!!held} onChange={(e) => void run(() => request('PATCH', `${at}/${a.id}`, { includeInPack: e.target.checked }))} label="In the pack" />
              <Button variant="quiet" size="sm" touch={narrow} heldReason={held} aria-label={`Remove ${a.filename ?? 'file'}`} onClick={() => void run(async () => { await request('DELETE', `${at}/${a.id}`); toast(`${a.filename ?? 'The file'} is removed`, 'info') })}><Trash2 size={13} aria-hidden /></Button>
            </div>
          ))}
        </div>
        {!held && <FileDropzone onFiles={upload} multiple hint="PDF, pictures, drawings. Up to 20 MB each." />}
      </div>
    </Card>
  )
}

function Papers({ p, url, run, narrow, held }: Part) {
  const at = `${url}/certifications`
  const patch = (id: string, body: Record<string, unknown>) => void run(() => request('PATCH', `${at}/${id}`, body))
  return (
    <Card header="Papers" description="A needed paper must be here before it becomes a product." headerAction={<div className={s.picker}><Listbox size="sm" width="100%" ariaLabel="Add a paper" placeholder="+ Add a paper" disabled={!!held} options={PAPERS.map(([value, label]) => ({ value, label }))} value="" onChange={(type) => { if (type) void run(() => request('POST', at, { type })) }} /></div>}>
      {p.certifications.length === 0 ? <span className={s.muted}>No paper on the list. Add the ones the law asks for: gloves EN 13594, protectors EN 1621, helmets ECE 22.06.</span> : (
        <div className={s.list}>
          {p.certifications.map((c) => {
            const over = c.expiresAt && Date.parse(c.expiresAt) < Date.now()
            const state = PAPER_STATES.find(([k]) => k === c.status)
            return (
              <div key={c.id} className={s.item}>
                <b>{paperName(c.type)}</b><Pill size="sm" dot tone={over ? 'danger' : state?.[2] ?? 'neutral'}>{over ? 'Ran out' : state?.[1] ?? c.status}</Pill>
                <span className={s.grow} />
                <Checkbox checked={c.required} disabled={!!held} onChange={(e) => patch(c.id, { required: e.target.checked })} label="Needed" />
                <Select size="sm" touch={narrow} disabled={!!held} aria-label={`State of ${paperName(c.type)}`} value={c.status} onChange={(e) => patch(c.id, { status: e.target.value })}>{PAPER_STATES.map(([v, words]) => <option key={v} value={v}>{words}</option>)}</Select>
                <span className={s.when}><SavedInput narrow={narrow} readOnly={!!held} label={`Number of ${paperName(c.type)}`} placeholder="Number" maxLength={120} value={c.certNumber ?? ''} onSave={(certNumber) => patch(c.id, { certNumber })} /></span>
                <span className={s.when}><DayField size="sm" disabled={!!held} ariaLabel={`${paperName(c.type)} runs out on`} placeholder="Runs out on" value={c.expiresAt?.slice(0, 10) ?? ''} onChange={(expiresAt) => patch(c.id, { expiresAt })} /></span>
                <Button variant="quiet" size="sm" touch={narrow} heldReason={held} aria-label={`Remove ${paperName(c.type)}`} onClick={() => void run(() => request('DELETE', `${at}/${c.id}`))}><Trash2 size={13} aria-hidden /></Button>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

function Pack({ p, url, run, narrow, held }: Part & { email: string | null }) {
  const { toast } = useToast()
  const names = useSupplierNames()
  const chosen = p.candidates.find((c) => c.isSelected)
  const [locale, setLocale] = useState('en')
  const [to, setTo] = useState<string | null>(null)
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  // Pressed once more after no answer: the factory reads one mail.
  const press = useCommandKey()
  const address = to ?? names?.find((n) => n.id === chosen?.supplierId)?.email ?? ''
  const files = p.attachments.filter((a) => a.includeInPack !== false).length
  const inside = [`version ${p.revision}`, plural(files, 'file'), p.sizeChart?.rows.length ? plural(p.sizeChart.rows.length, 'size') : 'no size chart', p.materials?.length ? plural(p.materials.length, 'material') : 'no materials', p.colorways?.length ? plural(p.colorways.length, 'colour') : 'no colours']
  const send = async () => {
    setBusy(true)
    await run(async () => {
      const { delivery } = await requestOnce<{ delivery?: { ok?: boolean; dryRun?: boolean } }>(press, `${url}/send-pack`, { to: address.trim(), locale, ...(subject.trim() ? { subject } : {}), ...(message.trim() ? { message } : {}) }, 'An earlier press, with other words, reached Nexus. Look at the messages of the supplier first. If you press again, this one goes out as a new mail.')
      toast(delivery?.ok === false ? 'The mail did not go out.' : delivery?.dryRun ? 'Not mailed: sending is switched off on this server. Open the PDF and send it yourself.' : `The pack went to ${address.trim()}`, delivery?.dryRun || delivery?.ok === false ? 'warning' : 'success', { duration: 8000 })
    })
    setBusy(false)
  }
  return (
    <div className={s.half}>
      <Card header="Pack for the factory" description="One PDF: what it must be, sizes, materials, colours, pictures and drawings.">
        <div className={s.col}>
          <Field label="Language"><Select size="sm" touch={narrow} value={locale} onChange={(e) => setLocale(e.target.value)}>{Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></Field>
          <span className={s.muted}>{inside.join(' · ')}</span>
          <div className={s.row}><span>Version</span><span className={s.when}><SavedInput narrow={narrow} readOnly={!!held} label="Version of the pack" value={String(p.revision)} onSave={(t) => { const n = Math.floor(Number(t)); if (n >= 1) void run(() => request('PATCH', url, { revision: n })) }} /></span></div>
          <Button variant="primary" touch={narrow} onClick={() => openFile(`${url}/factory-pack.pdf?locale=${locale}`)}><FileText size={14} aria-hidden /> Open the PDF</Button>
        </div>
      </Card>
      <Card header="Send it" description="The PDF goes with the mail. It stands in the messages of the supplier.">
        <div className={s.col}>
          <Field label="Send to"><Input size="sm" touch={narrow} type="email" placeholder="name@factory.com" value={address} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Subject"><Input size="sm" touch={narrow} placeholder={`${p.name}, version ${p.revision}`} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
          <Field label="Message"><Textarea rows={3} maxLength={4000} placeholder="Please send your price and the smallest order." value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <Button variant="primary" touch={narrow} heldReason={held ?? (busy ? 'Sending…' : EMAIL.test(address.trim()) ? null : 'Write a whole e-mail address')} onClick={() => void send()}><Send size={14} aria-hidden /> <SteadyWords now={busy ? 'Sending…' : 'Send the pack'} all={['Send the pack', 'Sending…']} /></Button>
        </div>
      </Card>
    </div>
  )
}

function Sample({ p, url, name, narrow, onClose, onDone }: { p: Project; url: string; name: string; narrow: boolean; onClose: () => void; onDone: (poId: string) => void }) {
  const chosen = p.candidates.find((c) => c.isSelected)!
  const [n, setN] = useState('1')
  const [size, setSize] = useState('')
  const [cost, setCost] = useState(chosen.quotedCostCents == null ? '' : (chosen.quotedCostCents / 100).toFixed(2))
  const cents = typedCents(cost); const pieces = typedWhole(n)
  const press = useCommandKey()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async () => {
    setBusy(true); setError(null)
    try { onDone((await requestOnce<{ id: string }>(press, `${url}/sample-po`, { quantity: pieces, factorySize: size, ...(cents == null ? {} : { unitCostEur: cents / 100 }) }, 'An earlier press, with other numbers, reached Nexus. Look at Purchase orders first.')).id) } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title="Order a sample" subtitle={`A draft to ${name}. You see it before it goes out.`}
      footer={<div className={s.foot}><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : !pieces ? 'Type how many pieces first' : cents === undefined ? amountError(cost) : null} onClick={() => void go()}><Plus size={14} aria-hidden /> <SteadyWords now={busy ? 'Making…' : 'Make the draft'} all={['Make the draft', 'Making…']} /></Button></div>}>
      <div className={s.fields3}>
        {error && <div className={s.full}><Banner tone="danger" title="No draft was made">{error}</Banner></div>}
        <Field label="Pieces"><Input inputMode="numeric" touch={narrow} value={n} aria-invalid={pieces === undefined || undefined} onChange={(e) => setN(e.target.value)} /></Field>
        <Field label="Size"><Input touch={narrow} placeholder="M" maxLength={40} value={size} onChange={(e) => setSize(e.target.value)} /></Field>
        <Field label="Cost each" hint="In euro. 0 = free of charge" error={amountError(cost)}>{chosen.quotedCostCents === undefined ? <Input readOnly value="Hidden" /> : <Input touch={narrow} inputMode="decimal" prefix="€" aria-label="Cost of one sample in euro" placeholder={chosen.quotedCostCents == null ? 'Not known' : `${(chosen.quotedCostCents / 100).toFixed(2)}, their price`} value={cost} onChange={(e) => setCost(e.target.value)} />}</Field>
      </div>
    </Modal>
  )
}

/** The end of an idea: it becomes a product. Asks for the two things a product needs: a SKU and what a buyer pays (H12). */
function Launch({ p, url, narrow, onClose, onDone }: { p: Project; url: string; narrow: boolean; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [sku, setSku] = useState(p.code)
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cents = typedCents(price)
  const chosen = p.candidates.find((c) => c.isSelected)
  const go = async () => {
    setBusy(true); setError(null)
    try {
      const done = await request<{ linkedProductId: string; needsPrice: boolean }>('POST', `${url}/launch`, { sku: sku.trim(), ...(cents ? { basePrice: cents / 100 } : {}) })
      toast(<span className={s.row}>{p.name} is a product now{done.needsPrice ? ', without a selling price' : ''}. <Button size="sm" asChild><Link href={`/products/${done.linkedProductId}/edit`}>Open it</Link></Button></span>, 'success', { duration: 12_000 }); onDone()
    } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title="Make the product" subtitle={chosen ? `It is bought from ${chosen.supplier.name}${chosen.quotedCostCents != null ? ` at ${amount(chosen.quotedCostCents, 'EUR')}` : ''}.` : 'No factory is chosen: you can set the supplier later.'}
      footer={<div className={s.foot}><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : !sku.trim() ? 'Write a SKU first' : cents === undefined ? amountError(price) : null} onClick={() => void go()}><Rocket size={14} aria-hidden /> <SteadyWords now={busy ? 'Making…' : 'Make the product'} all={['Make the product', 'Making…']} /></Button></div>}>
      <div className={s.body}>
        <Field label="SKU" required error={error ?? undefined}><Input touch={narrow} value={sku} maxLength={60} onChange={(e) => setSku(e.target.value)} /></Field>
        <Field label="Selling price" hint={price.trim() ? 'What a buyer pays, with VAT' : 'What a buyer pays. Empty: the product has no price yet, and is not sold'}><Input touch={narrow} prefix="€" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
