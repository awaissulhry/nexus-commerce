'use client'

/**
 * "Print sheets": a price list of the ticked products, or one sheet for each. Left the few choices, right the real pages, which
 * change at once; the PDF is made of the same marks. For shops (our price for them, and the price for buyers), inside (cost and
 * stock, never to be given away), or for everybody. It took the place of the two datasheet pages.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { ChevronLeft, ChevronRight, Download, Mail, Printer } from 'lucide-react'
import { Banner, DateField, EmptyState, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Select, Skeleton, Textarea } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { CommandKey } from '@/lib/command-key'
import { failureWords, send as sendOnce, UNREACHABLE } from '../../insights/_lib/api'
import { send } from '../_tabs/api'
import { plural, textsFor } from '../_tabs/places'
import { useSay } from '../_tabs/useUndoBar'
import { bodyOf, FIRST, FOOT_WORDS, LANGS, pageOf, pagesWords, percentOf, WHO_WORDS, type Choice, type SheetsView, type Who } from './model'
import { PaperPage } from './PaperPage'
import type { PrintAsk } from './printSheets'
import s from './print.module.css'

const KEPT = 'nexus:print-sheets'
const kept = (): Partial<Choice> => { try { const { percent, paper, lang, minOrder, delivery } = JSON.parse(window.localStorage.getItem(KEPT) ?? '{}') as Partial<Choice>; return Object.fromEntries(Object.entries({ percent, paper, lang, minOrder, delivery }).filter(([, v]) => typeof v === 'string')) } catch { return {} } }

export function PrintSheets({ ask, onClose }: { ask: PrintAsk; onClose: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, step = narrow ? 1 : 2, say = useSay(), router = useRouter(), { has } = useAuth(), money = has('financials.view')
  const [c, setC] = useState<Choice>(() => ({ ...FIRST, ...kept(), kind: ask.start })), [view, setView] = useState<SheetsView | null>(null), [problem, setProblem] = useState<string | null>(null), [drawing, setDrawing] = useState(true), [at, setAt] = useState(0), [busy, setBusy] = useState<'pdf' | 'print' | 'mail' | null>(null), [mail, setMail] = useState<{ to: string; words: string } | null>(null)
  const set = <K extends keyof Choice>(key: K, value: Choice[K]) => { setC((x) => ({ ...x, [key]: value })); if (['kind', 'lang', 'who', 'paper', 'codes'].includes(key)) setAt(0) }
  const body = useMemo(() => bodyOf(ask.ids, c), [ask.ids, c]), run = useRef(0)
  // One key for one press: pressed again after no answer, the shop does not get the sheets two times.
  const mailed = useRef(new CommandKey())
  // Why the mail did not go stands in its own window: the pages behind it are good, and nothing there is locked.
  const [mailProblem, setMailProblem] = useState<string | null>(null)
  const draw = useCallback(async () => {
    if (!body) return
    const mine = ++run.current
    setDrawing(true)
    const a = await send<SheetsView>('/products-tabs/sheets', body)
    if (mine !== run.current) return
    setDrawing(false)
    if (a.data) { setView(a.data); setProblem(null); setAt((x) => (x < a.data!.pages.length ? x : 0)) } else setProblem(a.error)
  }, [body])
  useEffect(() => { const timer = window.setTimeout(() => void draw(), view ? 220 : 0); return () => window.clearTimeout(timer) }, [draw]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { window.localStorage.setItem(KEPT, JSON.stringify(c)) } catch { /* a private window keeps nothing */ } }, [c])

  const pdf = async (): Promise<{ blob: Blob; name: string; missing: number } | string> => {
    try {
      const res = await fetch(`${getBackendUrl()}/api/products-tabs/sheets/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) return failureWords(res.status, await res.json().catch(() => null))
      return { blob: await res.blob(), name: /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'print-sheets.pdf', missing: Number(res.headers.get('x-photos-missing')) || 0 }
    } catch { return UNREACHABLE }
  }
  const make = async (what: 'pdf' | 'print') => {
    setBusy(what)
    const file = await pdf()
    setBusy(null)
    if (typeof file === 'string') { say.failed(file); return }
    const href = URL.createObjectURL(file.blob), late = () => window.setTimeout(() => URL.revokeObjectURL(href), 120_000)
    if (what === 'pdf') { const link = document.createElement('a'); link.href = href; link.download = file.name; link.click(); late() }
    else { const frame = document.createElement('iframe'); frame.style.cssText = 'position:fixed;inline-size:0;block-size:0;border:0'; frame.src = href; frame.onload = () => { try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { window.open(href, '_blank', 'noopener') } window.setTimeout(() => frame.remove(), 120_000); late() }; document.body.appendChild(frame) }
    say.done(what === 'pdf' ? `The PDF with ${plural(view?.pages.length ?? 0, 'page')} is ready.${file.missing ? ` ${plural(file.missing, 'photo')} did not come: ${file.missing === 1 ? 'its place is' : 'their places are'} empty.` : ''}` : 'The pages go to your printer.')
  }
  const post = async () => {
    if (!mail) return
    setBusy('mail'); setMailProblem(null)
    const a = await sendOnce<{ to: string; pages: number }>('POST', '/products-tabs/sheets/mail', { ...body, ...mail }, mailed.current)
    setBusy(null)
    if (a.data === null) { setMailProblem(a.error); return }
    setMail(null); say.done(`${plural(a.data.pages, 'page')} went to ${a.data.to}.`)
  }
  const n = view?.pages.length ?? 0, wait = !body ? 'First repair “Price for the shop”.' : problem ? 'The pages could not be drawn.' : !view ? 'The pages are being drawn.' : busy ? 'One moment…' : null
  const lacks = view?.lacks ?? [], shown = view?.pages.slice(at, at + step) ?? []
  const tick = (key: 'photo' | 'price' | 'codes' | 'papers', label: string) => <Checkbox label={label} checked={c[key]} onChange={() => set(key, !c[key])} />
  return (
    <Modal open onClose={onClose} size="full" sheet={narrow} title="Print sheets" subtitle={`${plural(ask.ids.length, 'product')}. Change something on the ${narrow ? 'top' : 'left'}, and the pages change at once.`}
      footer={<>
        <span className={s.quiet}>{FOOT_WORDS[c.who]}</span><span className="grow" />
        <Button touch={narrow} heldReason={wait ?? view?.mail.words ?? null} onClick={() => { setMailProblem(null); setMail({ to: '', words: '' }) }}><Mail size={14} aria-hidden /> Send by mail</Button>
        <Button touch={narrow} heldReason={wait} onClick={() => void make('print')}><Printer size={14} aria-hidden /> Print</Button>
        <Button touch={narrow} variant="primary" heldReason={wait} onClick={() => void make('pdf')}><Download size={14} aria-hidden /> <SteadyWords now={`Download PDF${n ? ` · ${plural(n, 'page')}` : ''}`} all={['Download PDF · 10 pages']} /></Button>
      </>}>
      <div className={s.wrap}>
        <div className={s.set}>
          <div><h3>What</h3><SegmentedControl size={size} ariaLabel="What to print" value={c.kind} onChange={(v) => set('kind', v as Choice['kind'])} options={[{ value: 'LIST', label: 'Price list' }, { value: 'SHEET', label: 'One sheet each' }]} /></div>
          <div><h3>For whom</h3><SegmentedControl size={size} ariaLabel="For whom" value={c.who} onChange={(v) => set('who', v as Who)} options={[{ value: 'SHOPS', label: 'Shops' }, ...(money ? [{ value: 'INSIDE', label: 'Inside' }] : []), { value: 'PUBLIC', label: 'Everybody' }]} /><p className={s.quiet}>{WHO_WORDS[c.who]}{!money && ' “Inside” shows your cost: it needs the right to see all money.'}</p></div>
          <Field label="Language"><Select size={size} touch={narrow} value={c.lang} onChange={(e) => set('lang', e.target.value as Choice['lang'])}>{Object.entries(LANGS).map(([id, l]) => <option key={id} value={id}>{l.own}</option>)}<option value="both">Italiano + English</option></Select></Field>
          <div><h3>On the page</h3><div className={s.ticks}>{tick('photo', 'Photo')}{tick('price', 'Price')}{tick('codes', 'Sizes, bar codes')}{tick('papers', 'CE and class')}</div>{c.codes && c.paper === 'A5' && <p className={s.quiet}>On A5 the bar codes are small: not every scanner reads them.</p>}</div>
          {c.who === 'SHOPS' && c.price && <Field label="Price for the shop" error={percentOf(c.percent) === null ? 'A number from 0 to 99.' : undefined}><Input size={size} touch={narrow} inputMode="decimal" value={c.percent} onChange={(e) => set('percent', e.target.value)} suffix="% less than buyers, without VAT" /></Field>}
          <Field label="Paper"><Select size={size} touch={narrow} value={c.paper} onChange={(e) => set('paper', e.target.value as Choice['paper'])}><option value="A4">A4</option><option value="LETTER">US Letter</option><option value="A5">A5, small</option></Select></Field>
          {c.kind === 'LIST' ? (
            <>
              <Field label="Title"><Input size={size} touch={narrow} placeholder={view?.title} value={c.title} maxLength={80} onChange={(e) => set('title', e.target.value)} /></Field>
              <Field label="Good until"><DateField size={size} value={c.until} onChange={(v) => set('until', v)} ariaLabel="Good until" /></Field>
              <div className={s.pair}><Field label="Smallest order"><Input size={size} touch={narrow} placeholder="not on the page" value={c.minOrder} maxLength={30} onChange={(e) => set('minOrder', e.target.value)} /></Field><Field label="Delivery"><Input size={size} touch={narrow} placeholder="not on the page" value={c.delivery} maxLength={30} onChange={(e) => set('delivery', e.target.value)} /></Field></div>
            </>
          ) : (view?.products.length ?? 0) > 1 && <Field label="Sheet of"><Select size={size} touch={narrow} value={view!.pages[at]?.label ?? ''} onChange={(e) => setAt(pageOf(view!, e.target.value))}>{view!.products.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}</Select></Field>}
          {lacks.map((l) => <p className={s.quiet} key={l.lang}>{plural(l.ids.length, 'product')} {l.ids.length === 1 ? 'has' : 'have'} no full {LANGS[l.lang].name} text: another language stands there. <Button variant="link" inline onClick={() => { onClose(); router.push(textsFor(l.ids)) }}>Write it</Button></p>)}
          {!!view?.noCode && c.codes && <p className={s.quiet}>{plural(view.noCode, 'size')} {view.noCode === 1 ? 'has' : 'have'} no bar code: “{LANGS[c.lang === 'both' ? 'it' : c.lang].missing}” stands there.</p>}
        </div>
        <div className={s.view} aria-label="The pages" aria-busy={drawing}>
          <div className={s.viewHead}>
            <b aria-live="polite">{view ? pagesWords(view, c.kind, at, step) : 'Drawing the pages…'}</b><span className={s.push} />
            <Button size={size} touch={narrow} variant="quiet" className="icon" aria-label="Pages before" heldReason={at > 0 ? null : 'This is the first page.'} onClick={() => setAt((x) => Math.max(0, x - step))}><ChevronLeft size={15} aria-hidden /></Button>
            <Button size={size} touch={narrow} variant="quiet" className="icon" aria-label="Next pages" heldReason={at + step < n ? null : 'These are the last pages.'} onClick={() => setAt((x) => x + step)}><ChevronRight size={15} aria-hidden /></Button>
          </div>
          {problem && view && <Banner tone="warning" action={<Button size="sm" onClick={() => void draw()}>Try again</Button>}>{problem} You see the pages from before.</Banner>}
          <div className={s.pages}>{view ? shown.map((p, i) => <PaperPage key={at + i} page={p} className={s.paper} />) : problem ? <EmptyState title="The pages could not be drawn" description={problem} action={<Button size="sm" onClick={() => void draw()}>Try again</Button>} /> : Array.from({ length: step }, (_, i) => <span className={s.paper} key={i}><Skeleton height="100%" /></span>)}</div>
        </div>
      </div>
      {mail && (
        <Modal open onClose={() => setMail(null)} size="sm" sheet={narrow} title="Send by mail" subtitle={`The PDF with ${plural(n, 'page')} goes with it.`}
          footer={<><Button touch={narrow} onClick={() => setMail(null)}>Not now</Button><Button touch={narrow} variant="primary" heldReason={busy ? 'It is going out…' : !/^\S+@\S+\.\S{2,}$/.test(mail.to.trim()) ? 'Type the address first.' : null} onClick={() => void post()}><Mail size={14} aria-hidden /> Send it</Button></>}>
          <div className={s.mail}><Field label="To"><Input size={size} touch={narrow} type="email" autoFocus value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} /></Field><Field label="Your words" hint="Empty: Nexus writes one polite line."><Textarea rows={4} value={mail.words} onChange={(e) => setMail({ ...mail, words: e.target.value })} /></Field>{c.who === 'INSIDE' && <p className={s.quiet}>These pages show your cost: they go only to people of your team.</p>}{mailProblem && <p className={s.bad} role="alert">{mailProblem}</p>}</div>
        </Modal>
      )}
    </Modal>
  )
}
