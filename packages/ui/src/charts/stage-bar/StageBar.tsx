'use client'

/**
 * StageBar — stages with counts, one part in three looks (Outbound visual pass D2; kit `viz.css` Part B §2, board
 * V00VizParts):
 *
 *   <StageBar label="Due" title="Due" summary={<><b>12</b> ready</>} noun="orders" selected={due} onSelect={setDue}
 *     segments={[{ id: 'overdue', label: 'Overdue', value: 2, tone: 'bad' }, { id: 'later', label: 'Later', value: 0,
 *     tone: 'seq-2', heldReason: 'No orders due later' }, …]} />
 *   <StageBar variant="meter" label="Pick list PL-0912" max={7} markers={[{ at: 5, label: 'Goal' }]}
 *     segments={[{ id: 'picked', label: 'picked', value: 4, tone: 'good' }, { id: 'short', label: 'short', value: 1, tone: 'bad' }]} />
 *   <StageBar variant="flow" label="Outbound flow" current="queue" phone="scroll"
 *     segments={[{ id: 'queue', label: 'Queue', value: 16, late: 2, href: '/…' }, …, { id: 'exc', label: 'Exceptions', value: 1, tone: 'bad', branch: true, href: '/…' }]} />
 *
 * - **share** (default): the bar is drawn for the eye (`aria-hidden`); the CHIPS are the controls, so a 0 or 1 % part is
 *   still a full-size target. `onSelect` → each chip is a toggle (`aria-pressed`, pressing the pressed one sends null);
 *   a segment `href` → a link chip (opens, no `aria-pressed`); neither → a read-only legend. A part with nothing is held:
 *   no width in the bar, its chip `aria-disabled` and says why in a Tooltip — never `disabled`. All zero = one line.
 * - **meter**: no controls; `role="img"` named by its words. The rest of `max` is track; markers tick a goal / limit;
 *   over max, the words say it in danger text.
 * - **flow**: nodes (link with `href`, button with `onSelect`) joined by chevrons, branch nodes after a divider,
 *   `late` as red words. `phone="scroll"` = one sideways-scrolling row on a phone (lead ruling V3), with a red dot at the
 *   right edge while a red node is off screen.
 * - **One Tab stop**: ← → move, Home / End the ends, Enter / Space press; Esc clears a share pick.
 * - **Never colour alone**: every part has its words and number (lead ruling V5).
 * Its own entry point (`charts/stage-bar`). Words: `labels`; numbers: `format`.
 */
import { useEffect, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import NextLink from 'next/link'

import { mergeLabels } from '../../lib/labels'
import { Tooltip } from '../../primitives/Tooltip'
import { STAGE_BAR_LABELS, type StageBarLabels } from './StageBarLabels'
import {
  bracketLines, flowTabStop, flowView, meterView, moveStage, nextStage, shareTabStop, shareView,
  type MeterMarkerInput, type StageTone,
} from './stageBarModel'
import './stage-bar.css'

export interface StageSegment {
  id: string
  /** The part's words ("Overdue", "Queue"). */
  label: string
  /** The count; null when not read (flow: "—"). */
  value: number | null | undefined
  tone?: StageTone
  /** Flow: the late count beside the number ("2 late"). */
  late?: number
  /** Flow: a second line under the number ("2 orders · 1 parcel"). */
  sub?: string
  /** A real link: the chip / node opens it. */
  href?: string
  /** Share: why a part with nothing is held ("No orders due tomorrow"). Default `labels.held(label)`. */
  heldReason?: string
  /** Flow: the node sits after the divider (Exceptions, On hold, Tracking). */
  branch?: boolean
  /** Flow: why this node's count is not read (its title and name). */
  why?: string
  /** Meter: track before the next part (a pickup window's place in the day); not in the words. */
  gap?: boolean
}

export type StageBarLinkComponent = ComponentType<{
  href: string
  className?: string
  children?: ReactNode
  tabIndex?: number
  'aria-label'?: string
  'aria-current'?: 'page'
  'data-tone'?: string
  title?: string
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
  ref?: (el: HTMLElement | null) => void
}>

export interface StageBarProps {
  /** The part's accessible name ("Due", "Outbound flow", "Pick list PL-0912"). */
  label: string
  segments: readonly StageSegment[]
  variant?: 'share' | 'meter' | 'flow'
  /** Share: the visible title in the head row. */
  title?: ReactNode
  /** Share / meter: the words beside the title ("12 ready · 2 late"; when failed, why + Retry). */
  summary?: ReactNode
  /**
   * Share: the pressed part, or the pressed parts (a list: several chips may be pressed, as a multi-select filter is;
   * then a press sends the chip's own id and the host toggles it, Esc sends null).
   */
  selected?: string | readonly string[] | null
  /** Share: chips become toggles; flow: nodes become buttons. Pressing the pressed chip sends null (one pick). */
  onSelect?: (id: string | null) => void
  /** Share: the head row alone (title + summary), no bar and no chips (the phone's one-line Today). */
  headOnly?: boolean
  /** Share / meter: the summary's title (its full words when the line is cut). */
  summaryTitle?: string
  /** Share: the counted thing in a chip's name ("orders" → "Overdue: 2 orders, 17 %"). */
  noun?: string
  /** Meter: the bar's end (the rest is track). Default: the sum. */
  max?: number
  /** Meter: goal / cut-off ticks, in the bar's units. */
  markers?: readonly MeterMarkerInput[]
  /** Meter: the words under the bar. Default: "4 picked · 1 short · 2 open of 7". */
  words?: ReactNode
  /** Meter: the words said to a screen reader when `words` is a custom node. */
  wordsText?: string
  /** Meter: only the markers' words, no bar (a shared time axis under a list of lanes); hidden from a screen reader. */
  bare?: boolean
  /** The whole read: loading ("…") or failed ("—", never 0). */
  status?: 'ready' | 'loading' | 'failed'
  /** `sm` = an 8 px bar (rows, the Today bar). */
  size?: 'sm' | 'md'
  /** Flow: the node of the page on screen (outlined, `aria-current="page"`). */
  current?: string | null
  /** Flow: "Label to buy 7" under the main nodes `from` … `to`. */
  bracket?: { from: string; to: string; words: ReactNode }
  /** Flow: the end slot (as of, "Counts not read · Retry", the earned all-clear). */
  end?: ReactNode
  /**
   * Under 640 px (flow) / 480 px (share): a 2-column grid (default) or one sideways-scrolling row (the header strip; the
   * share chips of the phone's Due bar).
   */
  phone?: 'grid' | 'scroll'
  /**
   * @deprecated Not needed since 2026-12-14: on a phone every pressable share chip is 44 px tall (stage-bar.css). Kept so
   * a caller that still passes it compiles; it only adds `is-touch`.
   */
  touch?: boolean
  /** Share: show each chip's "17 %" (default). Off for a small legend that shows counts only (Tracking channel cards). */
  percent?: boolean
  format?: (value: number) => string
  labels?: Partial<StageBarLabels>
  linkAs?: StageBarLinkComponent
  className?: string
}

const defaultFormat = (n: number) => n.toLocaleString('en-US')
const v = (n: number) => ({ '--v': n }) as CSSProperties

export function StageBar(props: StageBarProps) {
  const variant = props.variant ?? 'share'
  if (variant === 'meter') return <MeterBar {...props} />
  if (variant === 'flow') return <FlowBar {...props} />
  return <ShareBar {...props} />
}

function rootClass(props: StageBarProps) {
  return ['nds-stagebar', props.touch ? 'is-touch' : '', props.className ?? ''].filter(Boolean).join(' ')
}

function Head({ title, summary, summaryTitle }: { title?: ReactNode; summary?: ReactNode; summaryTitle?: string }) {
  if (title == null && summary == null) return null
  return (
    <div className="nds-stagebar-head">
      {title != null && <span className="nds-stagebar-title">{title}</span>}
      {summary != null && <span className="nds-stagebar-sum" title={summaryTitle}>{summary}</span>}
    </div>
  )
}

// ── share ──

function ShareBar(props: StageBarProps) {
  const { label, segments, selected = null, onSelect, noun = '', status = 'ready', size = 'md', phone } = props
  const multi = Array.isArray(selected)
  const picked: readonly string[] = multi ? (selected as readonly string[]) : selected == null ? [] : [selected as string]
  const isOn = (id: string) => picked.includes(id)
  const words = mergeLabels(STAGE_BAR_LABELS, props.labels)
  const format = props.format ?? defaultFormat
  const Link = props.linkAs ?? (NextLink as unknown as StageBarLinkComponent)
  const view = shareView(segments)
  const chips = useRef<(HTMLElement | null)[]>([])
  const [pointed, setPointed] = useState<number | null>(null)
  const cls = rootClass(props)
  const common = {
    className: cls, 'data-variant': 'share', 'data-size': size, 'data-phone': phone === 'scroll' ? 'scroll' : undefined, role: 'group', 'aria-label': label,
  } as const
  const head = <Head title={props.title} summary={props.summary} summaryTitle={props.summaryTitle} />

  if (props.headOnly) return <div {...common}>{head}</div>

  if (status !== 'ready') {
    const mark = status === 'loading' ? words.loading : words.unknown
    return (
      <div {...common} aria-busy={status === 'loading' || undefined}>
        {head}
        <div className="nds-stagebar-bar is-loading" aria-hidden />
        <ul className="nds-stagebar-chips">
          {segments.map((s, i) => (
            <li key={s.id}>
              <span className="nds-stagebar-chip" data-tone={view.parts[i].tone}>
                <span className="nds-stagebar-sw" aria-hidden />
                <span className="nds-stagebar-label">{s.label}</span>
                <span className="nds-stagebar-n">{mark}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (view.empty) {
    return (
      <div {...common}>
        {head}
        <div className="nds-stagebar-bar is-empty" aria-hidden />
        <p className="nds-stagebar-empty" style={{ margin: 0 }}>{words.empty}</p>
      </div>
    )
  }

  const stop = pointed ?? shareTabStop(view.parts, picked.find((id) => view.parts.some((p) => p.id === id && !p.held)) ?? null)
  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && onSelect && picked.length > 0) {
      e.preventDefault()
      onSelect(null)
      return
    }
    const next = moveStage(index, e.key, segments.length)
    if (next == null) return
    e.preventDefault()
    setPointed(next)
    chips.current[next]?.focus()
  }
  const press = (i: number) => chips.current[i]?.click()

  return (
    <div {...common} data-selected={view.parts.some((p) => isOn(p.id)) ? '' : undefined}>
      {head}
      <div className="nds-stagebar-track">
        <div className="nds-stagebar-bar" aria-hidden>
          {view.parts.map((p, i) => p.held ? null : (
            <span
              key={p.id}
              className={`nds-stagebar-seg${isOn(p.id) ? ' is-on' : ''}`}
              data-tone={p.tone}
              style={v(p.value)}
              title={`${segments[i].label}: ${format(p.value)}`}
              onClick={onSelect || segments[i].href ? () => press(i) : undefined}
            />
          ))}
        </div>
      </div>
      <ul className="nds-stagebar-chips">
        {view.parts.map((p, i) => {
          const s = segments[i]
          const value = format(p.value)
          const body = (
            <>
              <span className="nds-stagebar-sw" aria-hidden />
              <span className="nds-stagebar-label">{s.label}</span>
              <span className="nds-stagebar-n">{value}</span>
              {props.percent !== false && <span className="nds-stagebar-pct">{p.pct} %</span>}
            </>
          )
          const name = words.chip(s.label, value, p.pct, noun)
          const ref = (el: HTMLElement | null) => { chips.current[i] = el }
          const tab = i === stop ? 0 : -1
          const focus = () => setPointed(i)
          if (!onSelect && !s.href) {
            return <li key={s.id}><span className="nds-stagebar-chip" data-tone={p.tone}>{body}</span></li>
          }
          if (p.held) {
            const why = s.heldReason ?? words.held(s.label)
            return (
              <li key={s.id}>
                <Tooltip label={why}>
                  <button
                    ref={ref}
                    type="button"
                    className="nds-stagebar-chip"
                    data-tone={p.tone}
                    aria-disabled
                    aria-description={why}
                    aria-label={name}
                    tabIndex={tab}
                    onClick={(e) => e.preventDefault()}
                    onFocus={focus}
                    onKeyDown={onKeyDown(i)}
                  >
                    {body}
                  </button>
                </Tooltip>
              </li>
            )
          }
          if (onSelect) {
            return (
              <li key={s.id}>
                <button
                  ref={ref}
                  type="button"
                  className="nds-stagebar-chip"
                  data-tone={p.tone}
                  aria-pressed={isOn(s.id)}
                  aria-label={name}
                  tabIndex={tab}
                  onClick={() => onSelect(multi ? s.id : nextStage(picked[0] ?? null, s.id))}
                  onFocus={focus}
                  onKeyDown={onKeyDown(i)}
                >
                  {body}
                </button>
              </li>
            )
          }
          return (
            <li key={s.id}>
              <Link ref={ref} className="nds-stagebar-chip" data-tone={p.tone} href={s.href!} tabIndex={tab} aria-label={name} onKeyDown={onKeyDown(i)}>
                {body}
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ── meter ──

function MeterBar(props: StageBarProps) {
  const { label, segments, max, markers = [], size = 'md' } = props
  const words = mergeLabels(STAGE_BAR_LABELS, props.labels)
  const format = props.format ?? defaultFormat
  const view = meterView(segments, max, markers)
  const marks = view.markers.some((m) => m.label) ? (
    <div className="nds-stagebar-marks" aria-hidden>
      {view.markers.map((m, i) => (
        <span key={i} className={`nds-stagebar-mark${m.edge ? ` is-${m.edge}` : ''}`} style={{ '--at': `${m.at}%` } as CSSProperties}>{m.label}</span>
      ))}
    </div>
  ) : null
  if (props.bare) return <div className={rootClass(props)} data-variant="meter" data-size={size} aria-hidden>{marks}</div>
  const byId = new Map(segments.map((s) => [s.id, s]))
  const end = format(view.scale - (view.over ? view.overBy : 0))
  const shown = view.parts.filter((p) => !p.gap)
  const partsText = shown.map((p) => `${format(p.value)} ${byId.get(p.id)?.label ?? ''}`.trim())
  const text = view.over
    ? [...partsText, words.over(format(view.overBy), end)].join(' · ')
    : `${[...partsText, ...(view.rest > 0 ? [`${format(view.rest)} ${words.rest}`] : [])].join(' · ')} ${words.of(end)}`
  const defaultWords = view.over ? (
    <span className="is-over">{text}</span>
  ) : (
    <>
      {shown.map((p, i) => (
        <span key={p.id}>{i > 0 ? ' · ' : ''}<b>{format(p.value)}</b> {byId.get(p.id)?.label}</span>
      ))}
      {view.rest > 0 && <>{shown.length > 0 ? ' · ' : ''}<b>{format(view.rest)}</b> {words.rest}</>}
      {` ${words.of(end)}`}
    </>
  )
  return (
    <div className={rootClass(props)} data-variant="meter" data-size={size} role="img" aria-label={`${label}: ${props.wordsText ?? text}`}>
      <Head title={props.title} summary={props.summary} summaryTitle={props.summaryTitle} />
      <div className="nds-stagebar-track">
        <div className="nds-stagebar-bar" aria-hidden>
          {view.parts.map((p) => <span key={p.id} className={p.gap ? 'nds-stagebar-rest' : 'nds-stagebar-seg'} data-tone={p.gap ? undefined : p.tone} style={v(p.value)} />)}
          {view.rest > 0 && <span className="nds-stagebar-rest" style={v(view.rest)} />}
        </div>
        {view.markers.map((m, i) => (
          <span key={i} className="nds-stagebar-marker" data-tone={m.tone} style={{ '--at': `${m.at}%` } as CSSProperties} />
        ))}
      </div>
      {marks}
      <div className="nds-stagebar-words">{props.words ?? defaultWords}</div>
    </div>
  )
}

// ── flow ──

function FlowBar(props: StageBarProps) {
  const { label, segments, current = null, onSelect, status = 'ready', bracket, end, phone = 'grid' } = props
  const words = mergeLabels(STAGE_BAR_LABELS, props.labels)
  const format = props.format ?? defaultFormat
  const Link = props.linkAs ?? (NextLink as unknown as StageBarLinkComponent)
  const nodes = flowView(segments, status)
  const refs = useRef<(HTMLElement | null)[]>([])
  const list = useRef<HTMLOListElement | null>(null)
  const [pointed, setPointed] = useState<number | null>(null)
  const hasRed = nodes.some((n) => segments[n.source].tone === 'bad' && n.state !== 'unknown' && n.state !== 'loading')
  const [edge, setEdge] = useState(hasRed)
  const stop = pointed ?? flowTabStop(nodes, current)
  const lines = bracket ? bracketLines(nodes, bracket.from, bracket.to) : null

  // The phone row: the current node scrolls into view on load; the red edge dot shows while a red node is off screen.
  useEffect(() => {
    const ol = list.current
    if (phone !== 'scroll' || !ol) return
    const at = flowTabStop(nodes, current)
    const node = at >= 0 ? refs.current[at] : null
    // Measured with rects: a node's offsetParent is its own <li> (positioned for the chevron), so offsetLeft is 0.
    if (node && ol.scrollWidth > ol.clientWidth) {
      const left = node.getBoundingClientRect().left - ol.getBoundingClientRect().left + ol.scrollLeft
      ol.scrollLeft = Math.max(0, left - (ol.clientWidth - node.offsetWidth) / 2)
    }
    const measure = () => {
      const right = ol.getBoundingClientRect().right
      setEdge(Array.from(ol.querySelectorAll<HTMLElement>('.nds-stagebar-node[data-tone="bad"]')).some((el) => el.getBoundingClientRect().left >= right - 4))
    }
    measure()
    ol.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      ol.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
    // Re-run when the nodes or the page's node change, not on every render; and when a red node appears (the counts
    // arrive after the loading row, with the same number of nodes).
  }, [phone, current, segments.length, hasRed, status])

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLElement>) => {
    const next = moveStage(index, e.key, nodes.length)
    if (next == null) return
    e.preventDefault()
    setPointed(next)
    refs.current[next]?.focus()
  }

  return (
    <nav className={rootClass(props)} data-variant="flow" data-phone={phone === 'scroll' ? 'scroll' : undefined} aria-label={label} aria-busy={status === 'loading' || undefined}>
      <ol className="nds-stagebar-flow" ref={list}>
        {nodes.map((n, i) => {
          const s = segments[n.source]
          const value = n.state === 'loading' ? words.loading : n.state === 'unknown' ? words.unknown : format(n.value)
          const late = n.state === 'ready' && s.late ? words.late(format(s.late)) : null
          // A node that is not counted (its value null on a read that answered) still says its line ("not logged yet",
          // "2 rules on"); a failed or loading read says none.
          const sub = n.state === 'ready' || n.state === 'zero' || (n.state === 'unknown' && status === 'ready') ? s.sub ?? null : null
          const said = n.state === 'loading' ? words.nodeLoading : n.state === 'unknown' ? words.nodeUnknown(status === 'failed' ? null : s.why ?? null) : value
          const name = words.node(s.label, said, late, sub)
          const cls = `nds-stagebar-node${n.state === 'zero' ? ' is-zero' : n.state === 'loading' ? ' is-loading' : n.state === 'unknown' ? ' is-unknown' : ''}`
          const tone = n.state === 'ready' ? s.tone : undefined
          const inner = (
            <>
              <span className="nds-stagebar-node-lbl">{s.label}</span>
              <span className="nds-stagebar-node-row">
                <span className="nds-stagebar-n">{value}</span>
                {late && <span className="nds-stagebar-late">{late}</span>}
              </span>
              {sub && <span className="nds-stagebar-node-sub">{sub}</span>}
            </>
          )
          const common = {
            ref: (el: HTMLElement | null) => { refs.current[i] = el },
            className: cls,
            'data-tone': tone,
            'aria-label': name,
            'aria-current': current === s.id ? ('page' as const) : undefined,
            title: n.state === 'unknown' && status !== 'failed' ? s.why : undefined,
            tabIndex: i === stop ? 0 : -1,
            onKeyDown: onKeyDown(i),
          }
          const node = s.href ? (
            <Link {...common} href={s.href}>{inner}</Link>
          ) : onSelect ? (
            <button {...common} type="button" onClick={() => onSelect(s.id)} onFocus={() => setPointed(i)}>{inner}</button>
          ) : (
            <span {...common} tabIndex={undefined}>{inner}</span>
          )
          return (
            <li key={s.id} className={n.branchStart ? 'is-branch-start' : undefined} data-next={n.next ? '' : undefined}>
              {node}
            </li>
          )
        })}
        {bracket && lines && (
          <li className="nds-stagebar-bracket" style={{ '--from': lines.from, '--to': lines.to } as CSSProperties}>{bracket.words}</li>
        )}
      </ol>
      {end}
      {phone === 'scroll' && edge && <span className="nds-stagebar-edge" aria-hidden />}
    </nav>
  )
}
