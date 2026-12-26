'use client'

/**
 * The graph of the Ad Manager: two lines, six in one picture, or six small ones, with a flag on every day something was
 * changed. A press on a tile opens it with that number. It reads nothing for the numbers: the days come with the tiles.
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, Flag, X, Zap } from 'lucide-react'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { HoverCard, Listbox, PerformanceGraph, Sparkline, ToolbarButton } from '@/design-system/components'
import { Checkbox, SegmentedControl } from '@/design-system/primitives'
import { annotationLabel, useChangeAnnotations } from '../ChangeAnnotations'
import { graphRows, metricsFromOld, metricsOf, perUnit, twoLines, type Metric, type MetricKey } from './overview'

type Mode = 'two' | 'one' | 'six'
const MODES = [{ value: 'two', label: 'Two lines' }, { value: 'one', label: 'Six in one' }, { value: 'six', label: 'Six small' }]
const COLORS = [1, 2, 3, 4, 5, 6].map((i) => `var(--nds-viz-cat-${i})`)
const KEY = 'nexus.ads.manager.graph', OLD_LINES = 'h10-am-graph-metrics', OLD_HEIGHT = 'h10-am-graph-metrics-h'
const clamp = (h: number) => Math.min(480, Math.max(140, Math.round(h)))
interface Kept { mode?: Mode; height?: number; six?: MetricKey[]; middle?: boolean; marks?: boolean; moves?: boolean }
function kept(): Kept {
  try {
    const mine = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as Kept | null
    if (mine) return mine
    // The first time: what the old graph was left on.
    const lines = metricsFromOld(JSON.parse(window.localStorage.getItem(OLD_LINES) ?? 'null')), h = Number(window.localStorage.getItem(OLD_HEIGHT))
    return { ...(lines.length > 2 ? { mode: 'one' as const, six: lines } : {}), ...(h ? { height: clamp(h) } : {}) }
  } catch { return {} }
}

type Rows = Array<Record<string, string | number | null>>
interface Mark { i: number; label: string; says: string; tone: 'you' | 'nexus' | 'bad' }

/** Up to six numbers in one picture. Each has its own scale: compare the ups and downs, not the heights. */
function SixInOne({ rows, metrics, all, height }: { rows: Rows; metrics: Metric[]; all: (m: Metric) => number | null; height: number }) {
  const [at, setAt] = useState<number | null>(null)
  const n = rows.length
  const path = (k: string) => {
    const vs = rows.map((r) => r[k] as number | null), ok = vs.filter((v): v is number => v != null), lo = Math.min(...ok), hi = Math.max(...ok)
    let pen = false
    return vs.map((v, i) => { if (v == null) { pen = false; return '' } const p = `${pen ? 'L' : 'M'}${((i + 0.5) / n) * 1000} ${96 - ((v - lo) / (hi - lo || 1)) * 90}`; pen = true; return p }).join(' ')
  }
  const step = Math.max(1, Math.round(n / 6))
  return (
    <div className="am-six">
      <div className="pl" style={{ height }} onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - b.left) / b.width) * n)))) }} onPointerLeave={() => setAt(null)}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label={`${metrics.map((m) => m.label).join(', ')}, each day`}>{metrics.map((m, i) => <path key={m.key} d={path(m.key)} stroke={COLORS[i]} />)}</svg>
        {at != null && <i className="cur" style={{ left: `${((at + 0.5) / n) * 100}%` }} />}
      </div>
      <div className="ax">{rows.map((r, i) => <span key={String(r.date)} data-last={i === n - 1 || undefined} data-even={(i / step) % 2 === 1 || undefined}>{i % step === 0 ? r.day : ''}</span>)}</div>
      <div className="lg">
        {metrics.map((m, i) => { const v = at == null ? all(m) : (rows[at]![m.key] as number | null); return <span key={m.key} style={{ ['--c' as never]: COLORS[i] }}><i />{m.label} <b>{v == null ? '–' : m.show(v)}</b></span> })}
        <em>{at == null ? `All ${n} days` : String(rows[at]!.day)}</em>
      </div>
    </div>
  )
}

function Marked({ marks, days, height, children }: { marks: Mark[]; days: number; height: number; children: ReactNode }) {
  if (!marks.length) return <>{children}</>
  const ICON = { you: Flag, nexus: Zap, bad: CircleAlert }
  const words = marks.length > 8 ? marks.filter((m) => m.tone !== 'nexus').slice(-8) : marks
  return (
    <>
      <div className="am-marked">
        <div className="am-marks" style={{ height: height - 10 }}>
          {marks.map((m) => { const Icon = ICON[m.tone]; return <span key={m.i} className="am-mark" data-tone={m.tone} style={{ left: `${((m.i + 0.5) / days) * 100}%` }}><HoverCard text={m.says} placement="below"><span className="fl" role="img" tabIndex={0} aria-label={m.says}><Icon size={12} aria-hidden /></span></HoverCard></span> })}
        </div>
        {children}
      </div>
      <div className="am-mark-words">{words.map((m) => <span key={m.i}>{m.label}</span>)}</div>
    </>
  )
}

export const ManagerGraph = memo(function ManagerGraph({ summary, lines, onLines, onHide, of, marks: hasMarks = true, few }: { /** One campaign sells on some days only: sales and orders are bars. */ few?: boolean; /** Only the changes of this one. */ of?: { campaignId?: string; entityId?: string }; /** false: nobody can say which changes belong here. */ marks?: boolean; summary: AdsPlacesSummary; lines: MetricKey[]; onLines: (l: MetricKey[]) => void; onHide: () => void }) {
  const [state, setState] = useState<Required<Omit<Kept, 'six'>> & { six: MetricKey[] | null }>({ mode: 'two', height: 210, middle: false, marks: true, moves: false, six: null })
  useEffect(() => { const k = kept(); setState((s) => ({ ...s, ...k, six: k.six ?? s.six })) }, [])
  const set = (next: Partial<typeof state>) => setState((s) => { const all = { ...s, ...next }; try { window.localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* for this visit */ } return all })
  const { mode, height, middle } = state

  const metrics = useMemo(() => metricsOf(summary), [summary])
  const rows = useMemo(() => graphRows(summary.days, metrics, middle), [summary, metrics, middle])
  const find = (k: string) => metrics.find((m) => m.key === k)
  const [a, b] = twoLines(metrics, lines)
  // The numbers beside the graph have room for five figures: bigger ones stand there in thousands, and the line says so.
  const unit = useMemo(() => Object.fromEntries([a, b].map((m) => { const per = perUnit(m.key), top = Math.max(0, ...rows.map((r) => Math.abs(Number(r[m.key] ?? 0)) / per)); return [m.key, top >= 100_000 ? per * 1000 : per] })) as Record<string, number>, [rows, a, b])
  const two = useMemo(() => rows.map((r) => ({ day: r.day, a: r[a.key] == null ? null : (r[a.key] as number) / unit[a.key]!, b: r[b.key] == null ? null : (r[b.key] as number) / unit[b.key]! })), [rows, a.key, b.key, unit])
  const six = (state.six ?? [...new Set(['spend', metrics[1]?.key, metrics[2]?.key, 'cpc', 'orders', 'clicks'])]).flatMap((k) => find(k ?? '') ?? []).slice(0, 6)
  const all = (m: Metric) => m.of(summary.days)
  const options = metrics.map((m) => ({ value: m.key, label: m.label }))
  const pickSix = (i: number, k: string) => set({ six: six.map((m, j) => (j === i ? k : m.key)) })

  const range = useMemo(() => { const f = summary.days[0]?.date, t = summary.days.at(-1)?.date; return { from: f ? new Date(`${f}T00:00:00`) : null, to: t ? new Date(`${t}T23:59:59`) : null } }, [summary])
  const flags = useChangeAnnotations(range.from, range.to, { enabled: hasMarks && mode !== 'six' && (state.marks || state.moves), includeRoutine: state.moves, of })
  const marks = useMemo((): Mark[] => summary.days.flatMap((d, i) => {
    const on = flags.byDate.get(d.date)
    if (!on) return []
    const day = String(rows[i]?.day ?? d.date), person = on.items.some((x) => x.source === 'manual' || x.origin.kind === 'person' || x.origin.kind === 'user')
    const lost = on.failed ? `, ${on.failed} did not arrive` : ''
    return [{ i, tone: on.failed ? 'bad' as const : person ? 'you' as const : 'nexus' as const, label: `${day} ${on.count} ${on.count === 1 ? 'change' : 'changes'}${lost}`, says: `${day}: ${on.items.slice(0, 4).map(annotationLabel).join(' · ')}${on.count > 4 ? ` · and ${on.count - 4} more` : ''}${lost}` }]
  }), [summary, flags.byDate, rows])

  const pull = useRef<{ y: number; h: number } | null>(null)
  const draw = (key: 'a' | 'b', m: Metric) => ({ key, label: unit[m.key]! > perUnit(m.key) ? `${m.label}, in thousands` : m.label, format: (v: number) => m.show(v * unit[m.key]!) })
  return (
    <section className="am-graph" aria-label="Graph">
      <div className="top">
        {mode === 'two' && <><Listbox size="sm" width={176} ariaLabel="Left line" value={a.key} onChange={(v) => onLines([v, b.key])} options={options} /><span className="am-sub">with</span><Listbox size="sm" width={176} ariaLabel="Right line" value={b.key} onChange={(v) => onLines([a.key, v])} options={options} /></>}
        <span className="am-grow" />
        <Checkbox checked={middle} onChange={(e) => set({ middle: e.target.checked })} label="Middle of 7 days" />
        {mode !== 'six' && hasMarks && <><Checkbox checked={state.marks} onChange={(e) => set({ marks: e.target.checked, ...(e.target.checked ? {} : { moves: false }) })} label="Changes" /><Checkbox checked={state.moves} onChange={(e) => set({ moves: e.target.checked, ...(e.target.checked ? { marks: true } : {}) })} label="Also bid moves" /></>}
        <SegmentedControl size="sm" ariaLabel="Graph" value={mode} onChange={(v) => set({ mode: v as Mode })} options={MODES} />
        <ToolbarButton icon={<X size={15} />} label="Hide the graph" onClick={onHide} />
      </div>
      {mode === 'two' && <Marked marks={marks} days={rows.length} height={height}><PerformanceGraph data={two as never} xKey="day" height={height} left={{ ...draw('a', a), color: COLORS[0]!, axis: 'left' }} right={{ ...draw('b', b), color: COLORS[1]!, axis: 'right', ...(few && /^(sales|orders)/.test(b.key) ? { shape: 'bar' as const } : {}) }} /></Marked>}
      {mode === 'one' && <>
        <div className="am-row am-tight">{six.map((m, i) => <Listbox key={i} size="xs" width={150} ariaLabel={`Line ${i + 1}`} value={m.key} onChange={(v) => pickSix(i, v)} options={options} />)}</div>
        <Marked marks={marks} days={rows.length} height={height}><SixInOne rows={rows} metrics={six} all={all} height={height} /></Marked>
      </>}
      {mode === 'six' && <div className="am-minis">{six.map((m, i) => { const v = all(m); return <div className="am-mini" key={i}><span className="l"><Listbox size="xs" width={164} ariaLabel={`Graph ${i + 1}`} value={m.key} onChange={(k) => pickSix(i, k)} options={options} /><b>{v == null ? '–' : m.show(v)}</b></span><Sparkline values={rows.map((r) => (r[m.key] as number | null) ?? 0)} label={m.label} format={m.show} fluid height={64} /></div> })}</div>}
      {mode !== 'six' && (
        <div className="am-grip" role="separator" aria-orientation="horizontal" aria-label="Height of the graph" aria-valuenow={height} aria-valuemin={140} aria-valuemax={480} tabIndex={0}
          onKeyDown={(e) => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); set({ height: clamp(height + (e.key === 'ArrowDown' ? 20 : -20)) }) }}
          onPointerDown={(e) => { pull.current = { y: e.clientY, h: height }; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (pull.current) { const h = clamp(pull.current.h + e.clientY - pull.current.y); setState((s) => ({ ...s, height: h })) } }} onPointerUp={() => { pull.current = null; set({}) }}><i /></div>
      )}
    </section>
  )
})
