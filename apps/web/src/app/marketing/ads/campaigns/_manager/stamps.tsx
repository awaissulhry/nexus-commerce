'use client'

/**
 * Why this exists: a list of 50 campaigns has some 500 drawn cells. Each one as a component of its own costs more than all
 * the reading; as plain elements they cost almost nothing. So the parts of the design system (a tag, a switch, a channel
 * mark, an icon) are drawn ONCE here, out of sight, and the cells take copies. The look stays the design system's: when a
 * tag changes there, it changes here.
 */
import { useLayoutEffect, useRef } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronRight, Clock3, LockKeyhole, Moon, MoreHorizontal, Pencil, Timer, X } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Tag, Toggle } from '@/design-system/primitives'
import { ChannelMark } from '../../_frame'
import { WindowsStay } from './parts'

const NOOP = () => {}
export const TONES = ['positive', 'neutral', 'info', 'warning', 'danger'] as const
export type Tone = (typeof TONES)[number]
const ICONS = { warn: AlertTriangle, moon: Moon, lock: LockKeyhole, check: Check, clock: Clock3, cross: X, pen: Pencil, timer: Timer, open: ChevronDown, shut: ChevronRight, go: ArrowRight }
export type IconName = keyof typeof ICONS

let store = new Map<string, Element>()

/** A copy of a stamp; an empty span when it is not there (a channel nobody drew yet). */
export function stamp(key: string): HTMLElement | SVGElement {
  const found = store.get(key)
  return (found?.cloneNode(true) as HTMLElement | undefined) ?? document.createElement('span')
}

/** Draws the stamps, once per page. `channels`: the channels of the business. */
export function Stamps({ channels }: { channels: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const next = new Map<string, Element>()
    box.current?.querySelectorAll<HTMLElement>('[data-stamp]').forEach((el) => { if (el.firstElementChild) next.set(el.dataset.stamp!, el.firstElementChild) })
    store = next
  })
  const all = [...new Set(['amazon', 'ebay', 'google', 'meta', ...channels.map((c) => c.toLowerCase())])]
  return <>
    <WindowsStay />
    <div ref={box} hidden aria-hidden>
      {TONES.map((t) => <span key={t} data-stamp={`tag-${t}`}><Tag tone={t}>x</Tag></span>)}
      <span data-stamp="on"><Toggle checked onChange={NOOP} aria-label="x" /></span>
      <span data-stamp="off"><Toggle checked={false} onChange={NOOP} aria-label="x" /></span>
      <span data-stamp="on-held"><Toggle checked disabled onChange={NOOP} aria-label="x" /></span>
      <span data-stamp="off-held"><Toggle checked={false} disabled onChange={NOOP} aria-label="x" /></span>
      <span data-stamp="more"><Button size="sm" className="icon"><MoreHorizontal size={14} aria-hidden /></Button></span>
      <span data-stamp="xs"><Button size="xs">x</Button></span>
      <span data-stamp="xs-tonal"><Button size="xs" variant="tonal">x</Button></span>
      <GridDensityProvider value="cozy">
        <span data-stamp="thumb"><Thumbnail src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" alt="" /></span>
        <span data-stamp="thumb-none"><Thumbnail src={null} alt="" /></span>
      </GridDensityProvider>
      {all.map((c) => <span key={c} data-stamp={`ch-${c}`}><ChannelMark channel={c} size={16} /></span>)}
      {(Object.keys(ICONS) as IconName[]).map((k) => { const Icon = ICONS[k]; return <span key={k} data-stamp={`i-${k}`}><Icon size={k === 'open' || k === 'shut' ? 15 : k === 'pen' ? 12 : 11} aria-hidden /></span> })}
    </div>
  </>
}
