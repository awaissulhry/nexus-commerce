'use client'

/**
 * The Outbound pipeline strip (P1 §1; boards V01PipelineStrip, V01PipelineStripPhone). Drawn by the shell under the page
 * header on every non-FBA page; the page never draws it. The DS `StageBar` flow look: one Tab stop, ←/→ Home/End,
 * Enter opens; on a phone one sideways-scrolling row (lead ruling V3) with the page's node scrolled into view.
 */
import { AlertCircle, CircleCheck } from 'lucide-react'
import { StageBar, type StageBarLinkComponent } from '@/design-system/charts/stage-bar'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { bracketFor, currentNode, stripEnd, stripSegments } from './pipelineStripModel'
import type { OutboundPipelineState } from './useOutboundPipeline'

const StripLink = Link as unknown as StageBarLinkComponent

export function PipelineStrip({ address, state }: { address: string; state: OutboundPipelineState }) {
  const { pipeline, loading, failed, readAt, now, shippedToday, retry } = state
  const end = stripEnd(pipeline, { failed, readAt, now, shippedToday })
  const bracket = bracketFor(address, pipeline)
  const status = pipeline ? 'ready' : loading || !failed ? 'loading' : 'failed'
  return (
    <StageBar
      variant="flow"
      label="Outbound flow"
      phone="scroll"
      status={status}
      segments={stripSegments(pipeline)}
      current={currentNode(address)}
      linkAs={StripLink}
      bracket={bracket && bracket.count !== null ? { from: bracket.from, to: bracket.to, words: <>Label to buy <b>{bracket.count}</b> = To pick + To pack + Packed</> } : undefined}
      end={
        end?.kind === 'failed' ? (
          <span className="nds-stagebar-end is-failed" role="status">
            <AlertCircle aria-hidden /> Counts not read ·{' '}
            <Button variant="link" size="sm" onClick={retry}>Retry</Button>
          </span>
        ) : end?.kind === 'stale' ? (
          <span className="nds-stagebar-end"><span className="nds-stagebar-staledot" aria-hidden />as of {end.at}</span>
        ) : end?.kind === 'clear' ? (
          <span className="nds-stagebar-end is-clear"><CircleCheck aria-hidden /> All out today · {end.shipped} {end.shipped === 1 ? 'parcel' : 'parcels'} shipped</span>
        ) : undefined
      }
    />
  )
}
