'use client'

/** What "Pull from Amazon" and "Copy to markets" share: the product type, a market, the lines of a job, and the reading of it. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, CircleDashed, LoaderCircle } from 'lucide-react'
import { Listbox, ProgressBar } from '@/design-system/components'
import { Input, SegmentedControl } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { read, send } from '../products/_tabs/api'
import { MARKETS, marketName, type JobLine } from './reconModel'
import { reasonWords } from './reconWords'
import s from './reconciliation.module.css'

export function useProductTypes(): string[] {
  const [types, setTypes] = useState<string[]>([])
  useEffect(() => { void read<{ types?: string[] }>('/reconciliation/product-types').then((answer) => { if (answer.data) setTypes(answer.data.types ?? []) }) }, [])
  return types
}
/** The types the products have; without any, the type is typed. `Field` hands over the id of its label. */
export function ProductType({ id, value, onChange, types, 'aria-describedby': describedBy }: { id?: string; value: string; onChange: (type: string) => void; types: readonly string[]; 'aria-describedby'?: string }) {
  if (!types.length) return <Input id={id} aria-describedby={describedBy} value={value} placeholder="OUTERWEAR" onChange={(e) => onChange(e.target.value.toUpperCase())} />
  return <Listbox id={id} aria-describedby={describedBy} value={value} placeholder="Choose a type" onChange={onChange} options={types.map((type) => ({ value: type, label: type }))} />
}
/** A label over buttons: the group carries the name, so the words above are only for the eye. */
export function Choice({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className={s.wide}><span className={s.label} aria-hidden>{label}{hint && <small>{hint}</small>}</span>{children}</div>
}
export function MarketPick({ label, value, onChange }: { label: string; value: string; onChange: (market: string) => void }) {
  return <SegmentedControl ariaLabel={label} wrap options={MARKETS.map((market) => ({ value: market, label: marketName(market) }))} value={value} onChange={onChange} />
}

/** Starts a job and looks at it every three seconds until it ends. A look that fails is tried again; a job nobody knows any more is said. */
export function useJob<T extends { jobId: string; status: string }>(statusPath: (id: string) => string) {
  const [job, setJob] = useState<T | null>(null), [starting, setStarting] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const path = useRef(statusPath)
  path.current = statusPath
  const start = async (startPath: string, body: unknown, first: (id: string) => T) => {
    setStarting(true); setProblem(null); setJob(null)
    const answer = await send<{ jobId: string }>(startPath, body)
    setStarting(false)
    if (answer.data) setJob(first(answer.data.jobId)); else setProblem(reasonWords(answer.body?.error ?? answer.error))
  }
  const id = job?.jobId, running = job?.status === 'running'
  useEffect(() => {
    if (!id || !running) return
    let alive = true
    const look = async () => {
      const answer = await read<T>(path.current(id))
      if (!alive) return
      if (answer.data) setJob(answer.data)
      else if (answer.status === 404) { setJob(null); setProblem('Nexus lost sight of this job: the server was started again. Look at the products, then start it again if needed.') }
    }
    void look()
    const timer = window.setInterval(() => void look(), 3_000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [id, running])
  return { job, running, busy: starting || running, problem, start, clear: () => { setJob(null); setProblem(null) } }
}

const SIGN = { quiet: CircleDashed, busy: LoaderCircle, good: CircleCheck, bad: CircleAlert } as const
export function JobLines({ lines }: { lines: readonly JobLine[] }) {
  return (
    <ul className={s.job} aria-live="polite">
      {lines.map((line) => { const Sign = SIGN[line.tone]; return (
        <li key={line.market} data-tone={line.tone}>
          <Sign size={15} className={line.tone === 'busy' ? s.spin : undefined} aria-hidden />
          <b>{marketName(line.market)}</b>
          <span>{line.words}{line.more.map((more) => <small key={more}>{more}</small>)}</span>
          {line.percent !== null && <ProgressBar ariaLabel={`${marketName(line.market)}, done`} value={line.percent} showValue />}
        </li>
      ) })}
    </ul>
  )
}
/** Where the work goes on. */
export function GoOn() {
  return <p className={s.note}>Go on in the product sheet: <Link className={s.link} href="/products">open Products</Link>, open one, then “Read live” compares it with Amazon and “Copy to other markets…” carries it over.</p>
}
