'use client'

import { BookOpen, Camera, CameraOff, CircleCheck, ClipboardCheck, Eye, Image as ImageIcon, Info, Layers, Package, RotateCcw, Ruler, ShieldCheck, SlidersHorizontal, Spline, Tag, type LucideIcon } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { Department } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { instructionIcon } from '../../../lib/production/instruction-icons'
import type { QualityStep } from '../api'
import type { QualityProgress } from '../model'
import { marksOf, opensPoints, openTiles, pointsOf, tapOf } from '../check/model'
import { BASKET_NS } from '../parts'
import '../basket.css'
import '../check/check.css'
import { CheckPinLine } from '../check/CheckPinLine'

/**
 * owb-fl5 step 3 (design § 1 row 6, § 5zf B "Quality check"; P/fplus.js qcCard) — at Quality, while the basket is worked on: the
 * points to tick and the photos to take (today's checklist steps of the operation; a photo step is proved by its photo), "n / m",
 * "Keep faces out of the picture." (the photos' hint; video PR-4: not drawn when the check has no photo step), and "Not good: send back
 * to <previous>" (a BACK move, reason Work again). "Passed" in the dock
 * waits for all of them. A step done is a ticked word, no longer a button; a tick goes on the phone first (offline too), a photo needs the network.
 * owb-fl-lm2a (look match, P/fplus.js qcCard): ONE card, the points and the photo steps (owb-fl-f1a's `[p]` steps) as tiles in two
 * columns (icon over the words, a done one green), the count chip green when complete, and "Not good: send back to Stitching" outlined red.
 * owb-fl-lm10 row 8 (P `.fbtn2.inl.full.red`): the send back is a low button, ↻ (`RotateCcw`, the Steps window's Back) beside its
 * words on ONE line.
 * owr-a-ns5 (no-stops S5; BLOCKS C33): for a reader the read allows (`can.noPhoto`, the team leader) and online, each open photo step has
 * a low line under the grid, "No photo possible: ‹step›…" (one tap: the floor's "Do it anyway…", then the person's own PIN).
 * The final check in one place: the points of the garment check are tiles too (Zips, Labels, Armour; at Packing the hang tag, the paper
 * for the user, the bag, each with its point's own words on it: one tap). A tile of the garment check has its points written on it, and one
 * tap says that all of them are good; "Not on it" beside it opens them one by one (../check/PointSheet). A done
 * tile stays a button: tapped again, its tick comes off (until the basket is passed). "Not good" then stands in the dock.
 */
export interface QcCardModel {
  readonly steps: readonly QualityStep[]
  readonly progress: QualityProgress
  /** The step it goes back to (null: no send back here: none before, or not allowed). */
  readonly back: { readonly dept: Department | null; readonly name: string } | null
  readonly busy: boolean
  /** owr-a-ns5: the open photo steps this reader may sign "No photo possible" for (none: no line). */
  readonly noPhoto?: readonly { readonly code: string; readonly words: string }[]
  /** The tiles can be ticked and taken off again (the read says whose tick stands). */
  readonly tiles?: boolean
  /** The points of packing, not of the quality step: their own title. */
  readonly packing?: boolean
  /** The signature of this check asks the PIN each time (the person also says that they made none of it, or only the release is left). */
  readonly asksPin?: boolean
  /** This basket is checked on the check's own page (a sampling plan, a check of the whole order): the line says so, and opens it. */
  readonly onItsPage?: { readonly opens: boolean } | null
}

/**
 * owb-fl-lm5 (look match, P/fplus.js QC): each point has its own icon, as the prototype — the six standard quality points by the
 * code a typed `[ ] CODE words` line gives them (stitching needle, measurements ruler, logos image, colour layers, zips sliders,
 * clean shield); a published instruction step draws its own icon (lib/production/instruction-icons); a photo step the camera;
 * any other point the shield. owr-s5-26 step 8: P's `shield` (P/fplus.js:74 QC 'clean') IS a shield with a check (P sprite `i-shield`).
 */
const POINT_ICONS: Readonly<Record<string, LucideIcon>> = { STITCH: Spline, SIZE: Ruler, LOGO: ImageIcon, COLOUR: Layers, ZIPS: SlidersHorizontal, ZIPS_POINTS: SlidersHorizontal, CLEAN: Eye, LABELS: Tag, ARMOUR: ShieldCheck, HANGTAGS: Tag, USER_INFORMATION: BookOpen, PACKAGING: Package }

export function qcPointIcon(step: Pick<QualityStep, 'code' | 'icon' | 'photo'>): LucideIcon {
  if (step.photo) return Camera
  if (step.icon) return instructionIcon(step.icon)
  const code = step.code.toUpperCase()
  return Object.hasOwn(POINT_ICONS, code) ? POINT_ICONS[code]! : ShieldCheck
}

/** What the check still asks for: the points to tick and the photos to take that are not done yet (the read's steps; else its counts). */
export function qcNeedsOf(steps: readonly QualityStep[], counts: { readonly ticks: { readonly required: number; readonly done?: number }; readonly photos: { readonly required: number; readonly done?: number } } | null): { readonly points: number; readonly photos: number } {
  const required = steps.filter((step) => step.required)
  const open = required.filter((step) => !step.done)
  if (required.length > 0) return { points: open.filter((step) => !step.photo).length, photos: open.filter((step) => step.photo).length }
  const left = (count: { readonly required: number; readonly done?: number } | undefined) => Math.max(0, (count?.required ?? 0) - (count?.done ?? 0))
  return { points: left(counts?.ticks), photos: left(counts?.photos) }
}

/** A tap on Passed before the check is complete (P/fplus.js qcFirst, with the real counts): "First tick the 6 points and take the 2 photos." */
export function qcFirstWords(tb: Translate, needs: { readonly points: number; readonly photos: number }): string {
  const points = tb('dock.qcPoints', { count: needs.points })
  const photos = tb('dock.qcPhotos', { count: needs.photos })
  if (needs.photos === 0) return tb('dock.qcFirstPoints', { points })
  if (needs.points === 0) return tb('dock.qcFirstPhotos', { photos })
  return tb('dock.qcFirst', { points, photos })
}

export type QcAction =
  // `marks`: the point that stood on the tile itself (packing), good or not on this garment.
  | { readonly type: 'tick'; readonly code: string; readonly marks?: readonly string[]; readonly notOnIt?: readonly string[] }
  | { readonly type: 'photo'; readonly code: string }
  | { readonly type: 'sendBack' }
  | { readonly type: 'noPhoto'; readonly code: string }
  // A tile's points (the sheet that ticks it, or takes the tick off), a plain tick off again, the check's own page.
  | { readonly type: 'points'; readonly code: string }
  | { readonly type: 'takeOff'; readonly code: string }
  // Every tile that is still open, all of its points good: one press.
  | { readonly type: 'allGood' }
  | { readonly type: 'openPage' }

export function QcCard({ model, onAction }: { readonly model: QcCardModel; readonly onAction: (action: QcAction) => void }) {
  const tb = useT(BASKET_NS)
  // owr-s5-40 step 2 (P/fplus.js qcCard `FW('qcTitle')`): the card's own words on two lines on an Urdu floor; the points are the step's (data)
  const fw = useFloorWords(BASKET_NS)
  const item = useT('floor-final')
  const held = model.busy ? tb('homePage.loading') : null
  return (
    <section className="fw-bk-card fw-bk-qc" aria-labelledby="fw-bk-qc-title">
      <div className="fw-bk-qc-head">
        <span id="fw-bk-qc-title" className="fw-bk-qc-title">
          <ShieldCheck aria-hidden="true" />
          {fw(model.packing ? 'qc.packingTitle' : 'qc.title')}
        </span>
        <span className="fw-bk-flag" data-tone={model.progress.complete ? 'success' : undefined}>
          <bdi>{tb(model.tiles ? 'qc.countOf' : 'qc.count', { done: model.progress.done, total: model.progress.total })}</bdi>
        </span>
      </div>
      {model.tiles && !model.packing && !model.asksPin ? <CheckPinLine /> : null}
      {/* One press says that every open point was looked at and is good; one that is not good is said on its own tile, as before */}
      {model.tiles && !model.packing && openTiles(model.steps).length > 1 ? (
        <FloorButton size="lg" variant="secondary" block icon={<CircleCheck />} heldReason={held} onClick={() => onAction({ type: 'allGood' })}>
          {fw('check.allGood')}
        </FloorButton>
      ) : null}
      <div className="fw-bk-qc-grid">
        {model.steps.map((step) => {
          const words = step.photo ? tb('qc.photo', { words: step.words }) : step.words
          const Icon = qcPointIcon(step)
          const only = model.packing && !step.photo && pointsOf(step).length === 1 ? pointsOf(step)[0]! : null
          if (only) {
            // At packing a tile is one point, so the point's own words stand on it: one tap says it is there, or that this garment has none.
            const absent = step.done && only.answer === 'NOT_ON_IT'
            return (
              <span key={step.code} className="fw-ck-packrow">
                <FloorButton
                  size="md"
                  variant="secondary"
                  className="fw-bk-qc-tile is-row"
                  icon={<Icon />}
                  data-done={step.done ? 'true' : undefined}
                  aria-pressed={step.done}
                  heldReason={held}
                  onClick={() => onAction(step.done ? { type: 'takeOff', code: step.code } : { type: 'tick', code: step.code, marks: marksOf(step, []), notOnIt: [] })}
                >
                  <span>
                    {item(`item.${only.code}`)}
                    {absent ? <span className="fw-ck-point-sub">{tb('check.notOnIt')}</span> : null}
                  </span>
                  {step.done ? <CircleCheck className="fw-bk-qc-tick" aria-hidden="true" /> : null}
                </FloorButton>
                {step.done ? null : (
                  <FloorButton size="md" variant="secondary" className="fw-bk-inl" heldReason={held} aria-label={tb('check.notOnItFor', { point: item(`item.${only.code}`) })} onClick={() => onAction({ type: 'tick', code: step.code, marks: marksOf(step, [only.code]), notOnIt: [only.code] })}>
                    {tb('check.notOnItShort')}
                  </FloorButton>
                )}
              </span>
            )
          }
          if (step.toCome) {
            return (
              <span key={step.code} className="fw-bk-qc-tile is-row">
                <Icon aria-hidden="true" />
                <span>
                  {words}
                  <span className="fw-ck-point-sub">{tb('check.labelToCome')}</span>
                </span>
              </span>
            )
          }
          const points = pointsOf(step)
          if (model.tiles && !step.photo && !step.done && points.length > 0) {
            // The points stand on the tile, so one tap on it says that each of them was looked at and is good. What this garment does not
            // have is said in the sheet beside it (a tile of one point: at once).
            return (
              <span key={step.code} className="fw-ck-packrow">
                <FloorButton size="md" variant="secondary" className="fw-bk-qc-tile is-row" icon={<Icon />} aria-pressed={false} heldReason={held} onClick={() => onAction({ type: 'tick', code: step.code, marks: marksOf(step, []), notOnIt: [] })}>
                  <span>
                    {words}
                    <span className="fw-ck-point-sub">{points.map((point) => item(`item.${point.code}`)).join(' · ')}</span>
                    {step.ticked ? <span className="fw-ck-point-sub">{tb('check.pointsOther')}</span> : null}
                  </span>
                </FloorButton>
                <FloorButton
                  size="md"
                  variant="secondary"
                  className="fw-bk-inl"
                  heldReason={held}
                  {...(points.length === 1 ? {} : { 'aria-haspopup': 'dialog' as const })}
                  aria-label={tb('check.notOnItFor', { point: words })}
                  onClick={() => onAction(points.length === 1 ? { type: 'tick', code: step.code, marks: marksOf(step, [points[0]!.code]), notOnIt: [points[0]!.code] } : { type: 'points', code: step.code })}
                >
                  {tb('check.notOnItShort')}
                </FloorButton>
              </span>
            )
          }
          if (model.tiles && !(step.photo && step.done)) {
            const tap = tapOf(step)
            const opens = opensPoints(step)
            return (
              <FloorButton
                key={step.code}
                size="md"
                variant="secondary"
                className="fw-bk-qc-tile is-row"
                icon={<Icon />}
                data-done={step.done ? 'true' : undefined}
                {...(opens ? { 'aria-haspopup': 'dialog' as const } : { 'aria-pressed': step.done })}
                heldReason={held}
                onClick={() => (tap ? onAction({ type: tap, code: step.code }) : undefined)}
              >
                <span>{words}</span>
                {step.done ? <CircleCheck className="fw-bk-qc-tick" aria-hidden="true" /> : null}
                {step.done ? <span className="nds-vh">{tb('qc.ticked')}</span> : null}
              </FloorButton>
            )
          }
          // A step done is ticked in green and no longer a button (a tick is never taken back on the phone).
          return step.done ? (
            <span key={step.code} className="fw-bk-qc-tile" data-done="true">
              <CircleCheck aria-hidden="true" />
              <span>{words}</span>
              <span className="nds-vh">{tb('qc.ticked')}</span>
            </span>
          ) : (
            <FloorButton key={step.code} size="md" variant="secondary" className="fw-bk-qc-tile" icon={<Icon />} heldReason={held} onClick={() => onAction({ type: step.photo ? 'photo' : 'tick', code: step.code })}>
              {words}
            </FloorButton>
          )
        })}
      </div>
      {/* owr-a-ns5 (no-stops S5): the team leader's "No photo possible" — a low line per open photo step, online only */}
      {(model.noPhoto ?? []).map((step) => (
        <FloorButton key={step.code} size="md" variant="secondary" block className="fw-bk-inl" icon={<CameraOff />} heldReason={held} onClick={() => onAction({ type: 'noPhoto', code: step.code })}>
          {tb('qc.noPhoto', { step: step.words })}
        </FloorButton>
      ))}
      {model.steps.some((step) => step.photo) ? (
        <p className="fw-bk-qc-note">
          <Info aria-hidden="true" />
          <span>{fw('qc.noFace')}</span>
        </p>
      ) : null}
      {model.onItsPage ? (
        <p className="fw-bk-qc-note">
          <Info aria-hidden="true" />
          <span>{tb('check.onItsPage')}</span>
        </p>
      ) : null}
      {model.onItsPage?.opens ? (
        <FloorButton size="md" variant="secondary" block className="fw-bk-inl" icon={<ClipboardCheck />} heldReason={held} onClick={() => onAction({ type: 'openPage' })}>
          {tb('check.openPage')}
        </FloorButton>
      ) : null}
      {model.back ? (
        <FloorButton size="md" variant="secondary" block className="fw-bk-inl fw-bk-red fw-bk-qc-back" icon={<RotateCcw className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction({ type: 'sendBack' })}>
          {tb('dock.sendBack', { dept: model.back.dept ? model.back.dept.shortName : model.back.name })}
        </FloorButton>
      ) : null}
    </section>
  )
}
