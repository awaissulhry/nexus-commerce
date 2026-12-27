'use client'

/**
 * ISR v2 W0-4 — an area's count strip (lifted from Outbound v2's PipelineStrip; boards V01PipelineStrip + Phone). Drawn by
 * the area shell under the page header (AreaShell `strip` slot); the page never draws it. The DS `StageBar` flow look:
 * one Tab stop, ←/→ Home/End, Enter opens; on a phone one sideways-scrolling row with the page's node scrolled into view.
 * Each node is a filter link (workspace-free hrefs; the app's Link adds the business).
 *
 * The end of the strip: "Counts not read · Retry", "as of 14:52", or the area's earned all-clear words.
 */
import type { ReactNode } from 'react'
import { AlertCircle, CircleCheck } from 'lucide-react'
import { StageBar, type StageBarLinkComponent, type StageSegment } from '@/design-system/charts/stage-bar'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { StripEndOf, StripStatus } from './stripModel'

const StripLink = Link as unknown as StageBarLinkComponent

export interface PipelineStripProps {
  /** The strip's name for a screen reader ("Outbound flow"). */
  label: string
  status: StripStatus
  segments: StageSegment[]
  /** The node of the page on screen (outlined, aria-current), or null. */
  current: string | null
  /** A bracket under a run of nodes (Outbound: "Label to buy = To pick + To pack + Packed"). */
  bracket?: { from: string; to: string; words: ReactNode }
  end: StripEndOf<{ kind: 'clear'; words: ReactNode }>
  onRetry: () => void
}

export function PipelineStrip({ label, status, segments, current, bracket, end, onRetry }: PipelineStripProps) {
  return (
    <StageBar
      variant="flow"
      label={label}
      phone="scroll"
      status={status}
      segments={segments}
      current={current}
      linkAs={StripLink}
      bracket={bracket}
      end={
        end?.kind === 'failed' ? (
          <span className="nds-stagebar-end is-failed" role="status">
            <AlertCircle aria-hidden /> Counts not read ·{' '}
            <Button variant="link" size="sm" onClick={onRetry}>Try again</Button>
          </span>
        ) : end?.kind === 'stale' ? (
          <span className="nds-stagebar-end"><span className="nds-stagebar-staledot" aria-hidden />as of {end.at}</span>
        ) : end?.kind === 'clear' ? (
          <span className="nds-stagebar-end is-clear"><CircleCheck aria-hidden /> {end.words}</span>
        ) : undefined
      }
    />
  )
}
