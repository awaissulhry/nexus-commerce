'use client'

/**
 * PES.4 — where this value came from, in one chip.
 *
 * The semantics are lifted from the two cockpits this replaces — `InheritanceLabel` /
 * `InheritanceAwareField` (PIM B.2) and `field-source/FieldSourceBadge` (EC.2) — but neither's
 * code: both are Tailwind, both invent their own colours, and between them they spell the same
 * two states five ways ("From Master", "Global", "inherited", "master", "🔗").
 *
 * A chip's identity is its GLYPH. Colour is reinforcement only: a chip that means something only
 * by its colour means nothing in a screenshot, in forced-colours mode, or to an operator who does
 * not separate blue from green. So every layer has a distinct mark AND a distinct word, and the
 * colour is the third signal rather than the first.
 */

import { InfoTip } from '@/design-system/primitives/InfoTip'
import { ArrowLeftRight, Clock, HelpCircle, Languages, Link2, Lock, Minus, Pencil, PencilLine, Sigma, type LucideIcon } from 'lucide-react'
import { LAYER_HINT, LAYER_LABEL, type FieldOrigin, type Layer } from '../types'
import { Pill } from '@/design-system/primitives/Pill'
import type { Tone } from '@/design-system/primitives/tone'

/** The outline icons the sheet's own marks use (never an emoji: 🔗 🌐 🔒 stood here until 2026-12-24). */
const ICON: Record<Layer, LucideIcon> = {
  master: Link2,
  variant: Pencil,
  alias: Pencil,
  // The narrowest layer there is: a value pinned on ONE alias AND ONE variation.
  aliasVariant: PencilLine,
  channel: Pencil,
  linked: ArrowLeftRight,
  default: Minus,
  locale: Languages,
  mapped: Sigma,
  locked: Lock,
  channelSnapshot: Clock,
  unknown: HelpCircle,
}

const TONE: Record<Layer, Tone> = {
  master: 'info', variant: 'info', alias: 'info', aliasVariant: 'info', channel: 'info',
  linked: 'info', default: 'neutral', locale: 'info', mapped: 'info', locked: 'neutral',
  channelSnapshot: 'neutral', unknown: 'neutral',
}

export interface ProvenanceChipProps {
  layer: Layer
  /**
   * Where exactly, when the layer alone does not say it: "Amazon IT", "GALE-KAN-PRO-M", the alias
   * label. Appended to the hint, never substituted for the layer's own word — the chip's text has
   * to stay comparable between two fields.
   */
  from?: string | null
  /** The words of the scope the record is open in (`fieldOrigin`); the layer's own when absent. */
  origin?: FieldOrigin
  /** The raw `source` string the server sent, shown verbatim when this build cannot map it. */
  rawSource?: string
}

export function ProvenanceChip({ layer, from, rawSource, origin }: ProvenanceChipProps) {
  const Icon = ICON[layer]
  const label = origin?.label ?? LAYER_LABEL[layer]
  const hint = origin && layer !== 'unknown' ? origin.hint
    : layer === 'unknown' && rawSource
      ? `${LAYER_HINT.unknown} Server said: “${rawSource}”.`
      : from
        ? `${LAYER_HINT[layer]} From ${from}.`
        : LAYER_HINT[layer]

  return (
    /**
     * `InfoTip`, not the DS `Tooltip`, and it is a measured choice rather than a preference.
     *
     * `Tooltip` is CSS-positioned (`position: absolute` inside its trigger). Measured 2026-09-01
     * inside PES.1's reserved dock track — which is `overflow: hidden` — a chip's bubble rendered
     * 47px PAST the track's left edge and `document.elementFromPoint` returned the header instead
     * of the bubble: painted, invisible, un-hit-testable, no error anywhere. The chips sit at the
     * left gutter of every field header, so this is the common case, not an edge one.
     *
     * `InfoTip` portals to `document.body` and is `position: fixed`, which the same measurement
     * confirms ESCAPES that track (painted at x=120 against a track starting at x=680, and the
     * hit test found it). Its own docstring says it is the only tooltip in the app that survives
     * a scrolling container — this is that case.
     */
    <InfoTip tip={hint}>
      {/* InfoTip with `children` deliberately adds neither a tab stop nor an accessible name, so
          the chip carries both — the hint has to reach a screen reader, which never sees the
          bubble. */}
      <Pill tone={TONE[layer]} tabIndex={0} aria-label={`${label}. ${hint}`} icon={<Icon size={11} strokeWidth={2.25} aria-hidden />}>
        {label}
      </Pill>
    </InfoTip>
  )
}
