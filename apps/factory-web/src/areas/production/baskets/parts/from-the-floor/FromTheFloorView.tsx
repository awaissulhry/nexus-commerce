'use client'

import { StoreImage } from '../../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import type { ReactNode } from 'react'
import { Calendar, Camera, Check, Clock, Lock, Send } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
// owr-s5-31 step 3 (look10 S5-19 (4); P core.js:343 fmtT "26/11 07:55"): the web's shared short day-and-time, never a new one.
import { formatDayTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { OfficeFlag } from '../../../../../lib/orders-sheet/view/OfficeCards'
import { PartFailed, PartReading, Section } from '../../../../../lib/record-sections/Kit'
import type { FloorPhoto, FromTheFloor, LateWarning } from '../../api'
import { BASKETS_NAMESPACE } from '../../model'
import { answerOf, answeredLates, mayDecideOf, openLates, photosOf, photoStateOf, photoTitleOf, shareAllOf, toneOf, waitingCount, type FloorAnswer } from './model'
import '../../baskets.css'

/**
 * owb-fl9 step 4, owr-s5-29 step 2 — the part "From the floor" as the design's card (P/fplus.js:183-197 floorSec, drawn with rec.js:11
 * `sec`; look S2-14 / M-86): ONE section of the shared kit (lib/record-sections/Kit — as the order's other Production sections): the camera
 * tile, yellow while something waits (else slate), wide (the tab draws it over both columns), the count n (none at 0), ONE ⓘ, the ONE
 * answer line; then the open late warnings (The floor says: about n days late. · Change the promise… · The date holds), the answered ones
 * as quiet lines with their flag, and the photo rows (the picture, what it shows, its basket and time; Share with the customer · Keep
 * inside, or its flag). owr-s5-29 step 3: the head's "Share all n with the customer" while more than one photo waits (who shares). owr-s5-32
 * step 4: who shares and keeps is the SERVER's word for THIS order (the read's `mayDecide`), never the session's permissions. Not
 * drawn at all before the order has started (P rec.js:472). "Changed on the floor" is not in this card: S4's line
 * routes show it under each line's route (prod.js:284 floorStepsNote; one path per change). Office only. The view fetches nothing
 * (FromTheFloorPart.tsx reads and sends).
 */

export interface FromTheFloorModel {
  readonly state: 'loading' | 'ready' | 'failed'
  readonly read: FromTheFloor | null
  // owr-s5-32 step 4: no `canShare` any more — Share / Keep inside follow the read's `mayDecide` (the server's word for THIS order).
  readonly canAnswer: boolean
  /** What runs now (a photo's or a warning's id); while anything runs every act of the card waits. */
  readonly busy: string | null
  readonly problem: string | null
}

export interface FromTheFloorActions {
  readonly onShare: (fileId: string) => void
  /** owr-s5-29 step 3: Share all — one share per waiting photo, in order (the container runs them). */
  readonly onShareAll: (fileIds: readonly string[]) => void
  readonly onKeep: (fileId: string) => void
  readonly onHolds: (lateId: string) => void
  readonly onChange: (lateId: string) => void
  readonly onRetry: () => void
}

/** The section's address on the tab. */
export const FROM_THE_FLOOR_ID = 'from-the-floor'

export function FromTheFloorView({ model, actions }: { model: FromTheFloorModel; actions: FromTheFloorActions }) {
  const t = useT(BASKETS_NAMESPACE)
  const read = model.read
  // P rec.js:472 `started ? floorSec(o) : ''`: before the factory's yes the card is not drawn.
  if (read && !read.started) return null
  const ready = model.state === 'ready' && read ? read : null
  const n = ready ? waitingCount(ready) : 0
  const opens = ready ? openLates(ready) : []
  const olds = ready ? answeredLates(ready) : []
  const photos = ready ? photosOf(ready) : []
  const held = model.busy !== null ? t('window.busy') : null
  // owr-s5-32 step 4 (P fplus.js:184 `act = maySell()`): who may decide on THIS order's floor photos — the server's word, read with the card.
  const decides = mayDecideOf(ready)
  // owr-s5-29 step 3 (P fplus.js:192): the head's ONE button, while more than one photo waits, for who shares.
  const shareAll = shareAllOf(ready, decides)
  return (
    <Section
      id={FROM_THE_FLOOR_ID}
      title={t('floor.title')}
      icon={<Camera size={16} aria-hidden />}
      tone={toneOf(ready)}
      count={n > 0 ? n : null}
      info={t('floor.info')}
      answer={ready ? <AnswerWords answer={answerOf(ready)} /> : undefined}
      buttons={
        shareAll
          ? [
              <Button key="share-all" size="sm" variant="secondary" heldReason={held} onClick={() => actions.onShareAll(shareAll)}>
                <Send size={14} aria-hidden /> {t('floor.shareAll', { count: shareAll.length })}
              </Button>,
            ]
          : undefined
      }
    >
      {model.state === 'loading' ? <PartReading rows={2} height={34} /> : null}
      {model.state === 'failed' ? <PartFailed part={t('floor.title')} problem="problem.read.unavailable" onRetry={actions.onRetry} /> : null}
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {opens.length + olds.length > 0 ? (
        <ul className="fw-ff-rows" aria-label={t('floor.late')}>
          {opens.map((late) => (
            <LateRow key={late.id} late={late} open>
              {model.canAnswer ? (
                <span className="fw-ff-acts">
                  <Button size="sm" variant="primary" heldReason={held} onClick={() => actions.onChange(late.id)}>
                    <Calendar size={14} aria-hidden /> {t('floor.changePromise')}
                  </Button>
                  <Button size="sm" variant="secondary" heldReason={held} onClick={() => actions.onHolds(late.id)}>
                    <Check size={14} aria-hidden /> {t('floor.holds')}
                  </Button>
                </span>
              ) : null}
            </LateRow>
          ))}
          {olds.map((late) => (
            <LateRow key={late.id} late={late} open={false}>
              <OfficeFlag tone="slate" icon={Check}>
                {late.state === 'KEPT' ? t('floor.holds') : t('floor.promiseChanged')}
              </OfficeFlag>
            </LateRow>
          ))}
        </ul>
      ) : null}
      {photos.length > 0 ? (
        <ul className="fw-ff-grid" aria-label={t('floor.photos')}>
          {photos.map((photo) => (
            <PhotoRow key={photo.fileId} photo={photo}>
              <PhotoActs photo={photo} decides={decides} actions={actions} held={held} />
            </PhotoRow>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

/** The answer line: its bold start, then the photos the customer has where the design says it. */
function AnswerWords({ answer }: { answer: FloorAnswer }) {
  const t = useT(BASKETS_NAMESPACE)
  const lead = answer.lead.kind === 'waits' ? t('floor.waits', { count: answer.lead.count }) : answer.lead.kind === 'nothingWaits' ? t('floor.nothingWaits') : t('floor.nothingYet')
  const more = answer.lead.kind === 'nothingYet' ? t('floor.nothingYetMore') : null
  const shared = answer.withCustomer
    ? answer.withCustomer.kind === 'split'
      ? t('floor.withCustomer', { count: answer.withCustomer.total, floor: answer.withCustomer.floor, chat: answer.withCustomer.chat })
      : t('floor.sharedCount', { count: answer.withCustomer.count })
    : null
  const tail = [more, shared].filter((part): part is string => !!part).join(' ')
  return (
    <>
      <b>{lead}</b>
      {tail ? ` ${tail}` : null}
    </>
  )
}

/** "basket B-0402" (or "baskets B-0402, B-0403"), the code in the mono face; nothing without a basket. */
function BasketWords({ codes }: { codes: readonly string[] }) {
  const t = useT(BASKETS_NAMESPACE)
  if (codes.length === 0) return null
  return (
    <>
      {t('floor.basket', { count: codes.length })} <bdi className="fw-ff-mono">{codes.join(', ')}</bdi>
    </>
  )
}

/** A late warning as the design's row (P fplus.js:193-194): open — bold, "The customer does not know yet."; answered — quiet. */
function LateRow({ late, open, children }: { late: LateWarning; open: boolean; children?: ReactNode }) {
  const t = useT(BASKETS_NAMESPACE)
  const locale = useLocale()
  const says = open ? t('floor.lateSays', { count: late.days }) : t('floor.lateSaid', { count: late.days })
  const small = [late.by ?? t('floor.theFloor'), formatDayTime(late.at, { locale }), open ? t('floor.notKnown') : null].filter((part): part is string => !!part).join(' · ')
  return (
    <li className="fw-ff-row" data-open={open || undefined}>
      <Clock size={15} aria-hidden />
      <span className="fw-ff-grow">
        {open ? <b>{says}</b> : says} {t(`lateReason.${late.reason}`)}
        {late.basketCodes.length > 0 ? (
          <>
            {' · '}
            <BasketWords codes={late.basketCodes} />
          </>
        ) : null}
        <small className="fw-ff-small">{small}</small>
      </span>
      {children}
    </li>
  )
}

/** A photo as the design's row (P fplus.js:195 `.fph`): the picture 56, what it shows, its basket and time, then its acts or flag. */
function PhotoRow({ photo, children }: { photo: FloorPhoto; children?: ReactNode }) {
  const t = useT(BASKETS_NAMESPACE)
  const locale = useLocale()
  // owr-s5-37 step 3: a step is its department's name in the reader's language (the board's rule).
  const title = photoTitleOf(photo.what, locale)
  const words = title.kind === 'quality' ? (title.view ? t('floor.qualityView', { view: title.view }) : t('floor.quality')) : title.kind === 'step' ? title.step : t('floor.photo')
  return (
    <li className="fw-ff-ph">
      <span className="fw-ff-pic" aria-hidden>
        {photo.src ? <StoreImage src={photo.src} alt="" loading="lazy" /> : <Camera size={20} />}
      </span>
      <span className="fw-ff-pht">
        <b>{words}</b>
        <small className="fw-ff-small">
          {photo.basketCode ? (
            <>
              <BasketWords codes={[photo.basketCode]} />
              {' · '}
            </>
          ) : null}
          {formatDayTime(photo.at, { locale })}
        </small>
      </span>
      {children}
    </li>
  )
}

/** Waits: Share with the customer + Keep inside (who may decide: the read's `mayDecide`) or "Waits for sales"; shared: "The customer sees it"; kept: "Kept inside". */
function PhotoActs({ photo, decides, actions, held }: { photo: FloorPhoto; decides: boolean; actions: FromTheFloorActions; held: string | null }) {
  const t = useT(BASKETS_NAMESPACE)
  const state = photoStateOf(photo)
  if (state === 'SHARED')
    return (
      <OfficeFlag tone="emerald" icon={Check}>
        {t('floor.customerSees')}
      </OfficeFlag>
    )
  if (state === 'KEPT')
    return (
      <OfficeFlag tone="slate" icon={Lock}>
        {t('floor.kept')}
      </OfficeFlag>
    )
  if (!decides) return <OfficeFlag tone="yellow">{t('floor.waitsForSales')}</OfficeFlag>
  return (
    <span className="fw-ff-acts">
      <Button size="sm" variant="primary" heldReason={held} onClick={() => actions.onShare(photo.fileId)}>
        <Send size={14} aria-hidden /> {t('floor.share')}
      </Button>
      <Button size="sm" variant="secondary" heldReason={held} onClick={() => actions.onKeep(photo.fileId)}>
        <Lock size={14} aria-hidden /> {t('floor.keep')}
      </Button>
    </span>
  )
}
