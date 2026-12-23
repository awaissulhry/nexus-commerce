'use client'

import { useEffect, useState } from 'react'
import { CircleAlert, MapPin, RotateCcw, UserCheck, UserPlus } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { restInside } from '../../frame/window-ground'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { agoOf, minutesSince } from '../model'
import { isLeft, leaveQuestion, type SamePersonModel } from '../same'
import '../calls.css'

/**
 * "You called before, from SEW-01. Is it the same person?" in a window over everything, as soon as the press is out. Closed without an answer it stands on
 * the card, and nothing is closed. After an answer that closed a call, the way back stands there.
 */
export function SamePerson({ model, online, now = Date.now() }: { readonly model: SamePersonModel; readonly online: boolean; readonly now?: number }) {
  const t = useT('floor-calls')
  const { question } = model
  const asked = question?.key ?? null
  const [, setLeft] = useState<string | null>(null)
  const over = question !== null && !question.quiet && !isLeft(question)
  // It comes under a finger that may be pressing the red button still.
  useEffect(() => {
    if (over) restInside()
  }, [over, asked])
  if (question && over) {
    return (
      <Modal open onClose={() => {
          leaveQuestion(question)
          setLeft(asked)
        }} title={t('alone.called')} size="sm" className="fw-floor-dialog" help={false}>
        <div className="fw-floor-dialog-body">
          <SameAnswers model={model} online={online} now={now} />
        </div>
      </Modal>
    )
  }
  if (!question && !model.closed) return null
  return (
    <section className="fw-call-same" aria-label={t('same.where')}>
      <SameAnswers model={model} online={online} now={now} />
    </section>
  )
}

/** The question and its answers; the one that closes nothing stands first. */
export function SameAnswers({ model, online, now = Date.now() }: { readonly model: SamePersonModel; readonly online: boolean; readonly now?: number }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const { question, closed, state } = model
  const held = question?.rang ? null : !online ? t('same.offline') : state === 'busy' ? t('same.busy') : null
  const ago = question ? agoOf(minutesSince(question.sentAt, now)) : null
  const place = question?.place ?? t('place.UNKNOWN')
  const yes = question?.yes ?? null
  /** Somebody is with a hurt person there: that call is not closed from here. */
  const stays = question !== null && yes !== 'STILL_THERE' && (question.somebodyThere || state === 'somebody')
  return (
    <>
      {question && ago ? (
        <>
          <p className="fw-call-who">{t(question.samePlace && !question.rang ? 'same.fromHere' : question.place === null ? 'same.before' : 'same.from', { place, ago: ago.count === 0 ? t('now') : t(ago.key, { count: ago.count }) })}</p>
          <p className="fw-call-asks">{fw(yes ? 'same.one' : 'same.where')}</p>
          {stays ? (
            <TaskLine tone="info" icon={<MapPin />}>
              {t('same.somebody', { place })}
            </TaskLine>
          ) : null}
          <FloorButton size="lg" variant="danger" block icon={<UserPlus />} onClick={() => model.onAnswer('ANOTHER')}>
            {fw('same.another')}
          </FloorButton>
          {stays ? null : (
            <FloorButton size="lg" variant="secondary" block icon={yes ? <UserCheck /> : <MapPin />} heldReason={held} onClick={() => model.onAnswer(yes ?? 'HERE_NOW')}>
              {fw(yes ? 'same.yes' : 'same.hereNow')}
            </FloorButton>
          )}
          {yes ? null : (
            <FloorButton size="lg" variant="secondary" block icon={<MapPin />} heldReason={held} onClick={() => model.onAnswer('STILL_THERE')}>
              {t(question.place === null ? 'same.stillBefore' : 'same.stillThere', { place })}
            </FloorButton>
          )}
        </>
      ) : null}
      {closed ? (
        <FloorButton size="md" variant="secondary" block icon={<RotateCcw />} heldReason={held} onClick={model.onAgain}>
          {t(closed.place === null ? 'same.againBefore' : 'same.again', { place: closed.place ?? '' })}
        </FloorButton>
      ) : null}
      {held ? <p className="fw-call-state">{held}</p> : null}
      {state === 'failed' ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {fw('failed')}
        </TaskLine>
      ) : null}
    </>
  )
}
