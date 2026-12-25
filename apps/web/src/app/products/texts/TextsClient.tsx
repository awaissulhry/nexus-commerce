'use client'

/**
 * Products › AI texts: texts for many products and places at once. 1 choose where, 2 read and change, 3 take over.
 *
 * Nothing is saved before "Take over", and then only in Nexus: buyers see it after a person publishes. The page asks for one text
 * after the other, so writing stops when nobody looks; what is written waits 30 days.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check } from 'lucide-react'
import { EmptyState } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { read, send } from '../_tabs/api'
import { TEXTS } from '../_tabs/places'
import { ProductsTabs, TabsBand } from '../_tabs/TabsBand'
import { TabsPage, WithToasts } from '../_tabs/TabsPage'
import { useSay } from '../_tabs/useUndoBar'
import { Choose } from './Choose'
import { Read } from './Read'
import { canMark, cellKey, isOpen, minutes, splitKey, type Draft, type Kind, type Mode, type Run, type TextsPage } from './model'
import s from './texts.module.css'

const money = (cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(cents / 100)

function Texts() {
  const params = useSearchParams(), router = useRouter(), say = useSay(), { status, has } = useAuth()
  const right = (permission: string, words: string) => (status === 'loading' ? 'Checking your access…' : has(permission) ? null : `You do not have the right to ${words}. Ask an owner.`)
  const writeHeld = right('ai.run', 'let the AI write'), takeHeld = right('products.edit', 'change products')
  const runId = params?.get('run') ?? null, asked = params?.get('products') ?? '', place = params?.get('place') ?? ''
  const [page, setPage] = useState<TextsPage | null>(null), [problem, setProblem] = useState<string | null>(null), [marks, setMarks] = useState<ReadonlySet<string>>(new Set()), [run, setRun] = useState<Run | null>(null), [starting, setStarting] = useState(false)
  const [kinds, setKinds] = useState<Kind[]>(['title', 'bullets', 'text', 'words']), [mode, setMode] = useState<Mode>('EMPTY'), press = useRef<string | null>(null)

  const load = useCallback(async () => {
    const a = await read<TextsPage>(`/products-tabs/texts${place ? `?${new URLSearchParams({ products: asked, place })}` : ''}`)
    if (!a.data) { setProblem(a.error); return }
    const next = a.data, wanted = asked.split(',').filter(Boolean)
    setPage(next); setProblem(null)
    // A link that names products brings its marks along: every empty place of them, or the one place that was asked for.
    if (wanted.length) setMarks((now) => (now.size ? now : new Set(next.rows.filter((r) => wanted.includes(r.id)).flatMap((r) => next.places.flatMap((p, i) => (canMark(r, i, 'EMPTY') && (!place || p.key.startsWith(`${place}:`)) ? [cellKey(r.id, p.key)] : []))))))
  }, [asked, place])
  useEffect(() => { if (status === 'authed' && !runId) void load() }, [status, load, runId])
  const loadRun = useCallback(async () => { if (!runId) return; const a = await read<Run>(`/products-tabs/texts/runs/${runId}`); if (a.data) { setRun(a.data); setProblem(null) } else setProblem(a.error) }, [runId])
  useEffect(() => { if (status !== 'authed') return; if (runId) void loadRun(); else setRun(null) }, [status, runId, loadRun])

  const start = useCallback(async () => {
    if (!page) return
    setStarting(true)
    // One press, one run: a second try after a lost answer sends the same key.
    press.current ??= crypto.randomUUID()
    const a = await send<{ id: string }>('/products-tabs/texts/runs', { requestKey: press.current, kinds, mode, cells: [...marks].map(splitKey) })
    setStarting(false)
    if (!a.data) { if (a.status) press.current = null; say.failed(a.error); return }
    press.current = null; setMarks(new Set())
    router.push(`${TEXTS}?run=${a.data.id}`)
  }, [page, kinds, mode, marks, say, router])

  // ── writing: one request for each place, three at once ──────────────────────────────────────────
  const patch = useCallback((d: Draft) => setRun((r) => r && { ...r, drafts: r.drafts.map((x) => (x.id === d.id ? d : x)) }), [])
  const asking = useRef(new Set<string>()), [stopped, setStopped] = useState(false)
  const waits = useMemo(() => run?.drafts.filter((d) => d.state === 'WAITS') ?? [], [run])
  useEffect(() => {
    if (!run || stopped || writeHeld) return
    for (const d of waits) {
      if (asking.current.size >= 3) break
      if (asking.current.has(d.id)) continue
      asking.current.add(d.id)
      void send<Draft>(`/products-tabs/texts/drafts/${d.id}/write`).then((a) => {
        asking.current.delete(d.id)
        if (a.data) patch(a.data.state === 'WRITING' ? { ...a.data, state: 'WAITS' } : a.data)
        else { setStopped(true); say.failed(`${a.error} Nexus stopped writing.`) }
      })
    }
  }, [run, waits, stopped, writeHeld, patch, say])
  const all = run?.drafts ?? [], writing = !!run && !stopped && waits.length > 0, done = !!run && all.length > 0 && !all.some(isOpen)
  const written = all.filter((d) => d.state !== 'WAITS' && d.state !== 'FAILED').reduce((n, d) => n + d.kinds.length, 0)
  useEffect(() => { if (run && !writing && status === 'authed') void loadRun() /* the sum of time and money, once it is known */ }, [writing]) // eslint-disable-line react-hooks/exhaustive-deps

  const step = !runId ? 'choose' : done ? 'take' : 'read'
  const words = !runId ? 'Nothing is saved before you say “Take over”. Nothing is sent to a channel.'
    : writing ? `Nexus writes: ${all.length - waits.length} of ${all.length} places are ready. Keep this page open.` : run ? `${written} texts written in ${minutes(run.seconds)}${run.costCents === null ? '' : ` · ${money(run.costCents)}`}` : ''
  const steps = [['choose', 'Choose'], ['read', 'Read'], ['take', 'Take over']] as const, at = steps.findIndex(([id]) => id === step)
  return (
    <TabsPage band={<TabsBand title="Products" tabs={<ProductsTabs active="texts" />} />}>
      <div className={s.steps}>
        <ol aria-label="Steps">{steps.map(([id, label], i) => <li key={id} data-s={i === at ? 'now' : i < at ? 'done' : undefined} aria-current={i === at ? 'step' : undefined}><i>{i < at ? <Check size={12} aria-hidden /> : i + 1}</i><span>{label}{id === 'read' && <span className={s.stepMore}> and change</span>}</span>{i < 2 && <span aria-hidden>›</span>}</li>)}</ol>
        <span className={s.push} aria-live="polite">{words}</span>
        {runId && stopped && waits.length > 0 && <Button size="sm" onClick={() => setStopped(false)}>Go on writing</Button>}
        {writing && <Button size="sm" onClick={() => setStopped(true)}>Stop</Button>}
      </div>
      {runId ? (run ? <Read run={run} onPatch={patch} writeHeld={writeHeld} takeHeld={takeHeld} onBack={() => router.push(TEXTS)} onTaken={(ids) => emitInvalidation({ type: 'product.updated', meta: { productIds: [...ids], source: 'ai-texts' } })} /> : problem ? <EmptyState title="These texts are not here" description={problem} action={<Button size="sm" onClick={() => router.push(TEXTS)}>Back to choosing</Button>} /> : <Wait />)
        : page ? <Choose page={page} asked={asked.split(',').filter(Boolean)} marks={marks} onMarks={setMarks} kinds={kinds} onKinds={setKinds} mode={mode} onMode={(m) => { setMode(m); if (m === 'EMPTY') setMarks((now) => new Set([...now].filter((k) => { const c = splitKey(k), r = page.rows.find((x) => x.id === c.productId); return r && canMark(r, page.places.findIndex((p) => p.key === c.place), 'EMPTY') }))) }} held={writeHeld ?? page.ai.problem} busy={starting} onWrite={() => void start()} onOpen={() => page.open && router.push(`${TEXTS}?run=${page.open.runId}`)} />
          : problem ? <EmptyState title="Nexus could not read the texts" description={problem} action={<Button size="sm" onClick={() => void load()}>Try again</Button>} /> : <Wait />}
    </TabsPage>
  )
}
const Wait = () => <div className={s.wait} aria-busy="true" aria-label="Reading the texts">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} height={42} />)}</div>
export function TextsClient() { return <WithToasts><Texts /></WithToasts> }
