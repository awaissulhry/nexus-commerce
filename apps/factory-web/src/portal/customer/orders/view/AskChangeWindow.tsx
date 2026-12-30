'use client'

import NextLink from 'next/link'
import type { ReactNode } from 'react'
import { ArrowLeftRight, CalendarClock, ChevronRight, Columns3, Image as ImageIcon, MapPin, MessageCircle, Pause, Play, Shirt, TriangleAlert, Truck, X } from 'lucide-react'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { asksAChange, type AskDoor, type DoorId } from '../ask-doors'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import './order-tabs.css'
import '../../../../lib/order-claim/claim-window.css' // the choice cards live with the ONE claim window

/**
 * "Ask the factory": the ONE button of an order in work opens this window, every ask a door with one line that says what it does
 * (../ask-doors: only what can be asked now is there). "Change a line" opens the lines of THIS order, where the new value is typed. An ask
 * that waits says so, with "Take it back". Draws its model; fetches nothing.
 */
export interface AskChangeWindowModel {
  readonly open: boolean
  /** "Your order 14 · <subject>" — the customer's own number, never an office series. */
  readonly subtitle: string
  /** This order's Lines tab, where a confirmed line's new value is typed (an ask). */
  readonly linesHref: string
  readonly state: 'loading' | 'ready' | 'error'
  readonly doors: readonly AskDoor[]
  /** The request being taken back now; null: none. */
  readonly takingBack: string | null
}

export interface AskChangeWindowActions {
  readonly onClose: () => void
  readonly onDoor?: (id: DoorId) => void
  readonly onTakeBack?: (requestId: string) => void
  /** The factory suggests something else: look at it and answer. */
  readonly onSuggested?: () => void
  readonly onRetry?: () => void
}

const LOOK: Readonly<Record<DoorId, { readonly icon: ReactNode; readonly tone: string }>> = {
  LINE: { icon: <Columns3 size={17} />, tone: 'blue' },
  DESIGN: { icon: <ImageIcon size={17} />, tone: 'blue' },
  DAY: { icon: <CalendarClock size={17} />, tone: 'orange' },
  ADDRESS: { icon: <MapPin size={17} />, tone: 'blue' },
  HOLD: { icon: <Pause size={17} />, tone: 'slate' },
  RESUME: { icon: <Play size={17} />, tone: 'emerald' },
  SPLIT_SHIPMENT: { icon: <Truck size={17} />, tone: 'slate' },
  SAMPLE_ROUND: { icon: <Shirt size={17} />, tone: 'slate' },
  WRONG: { icon: <TriangleAlert size={17} />, tone: 'red' },
  CANCEL: { icon: <X size={17} />, tone: 'red' },
  CHAT: { icon: <MessageCircle size={17} />, tone: 'slate' },
}

export function AskChangeWindow({ model, actions }: { model: AskChangeWindowModel; actions: AskChangeWindowActions }) {
  const t = usePageWords()
  return (
    <Modal open={model.open} sheet onClose={actions.onClose} icon={ArrowLeftRight} tone="blue" title={t('askFactory.title')} subtitle={model.subtitle} size="md" width={520}>
      <AskChangeBody model={model} actions={actions} />
    </Modal>
  )
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function AskChangeBody({ model, actions }: { model: AskChangeWindowModel; actions: AskChangeWindowActions }) {
  const t = usePageWords()
  const { t: order, day } = useOrderWords()
  if (model.state === 'loading')
    return (
      <div className="fw-pord-stack" role="status" aria-label={t('askFactory.reading')}>
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} height={62} />
        ))}
      </div>
    )
  return (
    <div className="fw-pord-stack">
      {model.state === 'error' || asksAChange(model.doors) ? <p className="fw-pord-choice-lead">{t('askFactory.lead')}</p> : null}
      {model.state === 'error' ? (
        <div className="fw-pstate" role="alert">
          <span>{t('askFactory.failed')}</span>
          <Button size="sm" onClick={() => actions.onRetry?.()}>
            {order('state.retry')}
          </Button>
        </div>
      ) : null}
      <div className="fw-pord-choices">
        {model.doors.map((door) => {
          const { icon, tone } = LOOK[door.id]
          const body = (hint: ReactNode) => (
            <>
              <span className="fw-pord-choice-i" data-tone={tone} aria-hidden="true">
                {icon}
              </span>
              <span className="fw-pord-choice-t">
                <b>{t(`askFactory.${door.id}.title`)}</b>
                <span>{hint}</span>
              </span>
            </>
          )
          if (door.waiting) {
            const { requestId, day: on, suggested } = door.waiting
            if (suggested)
              return (
                <div key={door.id} className="fw-pord-choice is-waiting" data-choice={door.id}>
                  {body(t('askFactory.suggested'))}
                  <Button size="sm" variant="primary" onClick={() => actions.onSuggested?.()}>
                    {t('askFactory.look')}
                  </Button>
                </div>
              )
            return (
              <div key={door.id} className="fw-pord-choice is-waiting" data-choice={door.id}>
                {body(on ? t('askFactory.waitsOn', { day: day(on) }) : t('askFactory.waits'))}
                <Button size="sm" heldReason={model.takingBack === requestId ? order('held.busy') : null} onClick={() => actions.onTakeBack?.(requestId)}>
                  {t('askFactory.takeBack')}
                </Button>
              </div>
            )
          }
          const inside = (
            <>
              {body(t(`askFactory.${door.id}.hint`))}
              <ChevronRight size={16} className="fw-pord-choice-go" aria-hidden />
            </>
          )
          return door.id === 'LINE' ? (
            <NextLink key={door.id} className="fw-pord-choice" href={model.linesHref} data-choice={door.id} onClick={() => actions.onDoor?.(door.id)}>
              {inside}
            </NextLink>
          ) : (
            <button key={door.id} type="button" className="fw-pord-choice" data-choice={door.id} onClick={() => actions.onDoor?.(door.id)}>
              {inside}
            </button>
          )
        })}
      </div>
    </div>
  )
}
