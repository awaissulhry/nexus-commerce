'use client'

import { CircleAlert, MapPin, RotateCcw, UserPlus } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { agoOf, minutesSince } from '../model'
import type { SamePersonModel } from '../same'
import '../calls.css'

/** "You called before, from SEW-01. Where is the hurt person?" and, after an answer that closed a call, the way back. No answer closes nothing. */
export function SamePerson({ model, online, now = Date.now() }: { readonly model: SamePersonModel; readonly online: boolean; readonly now?: number }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const { question, closed, state } = model
  if (!question && !closed) return null
  const held = question?.rang ? null : !online ? t('same.offline') : state === 'busy' ? t('same.busy') : null
  const ago = question ? agoOf(minutesSince(question.sentAt, now)) : null
  const place = question?.place ?? t('place.UNKNOWN')
  return (
    <section className="fw-call-same" aria-label={t('same.where')}>
      {question && ago ? (
        <>
          <p className="fw-call-who">{t(question.samePlace && !question.rang ? 'same.fromHere' : question.place === null ? 'same.before' : 'same.from', { place, ago: ago.count === 0 ? t('now') : t(ago.key, { count: ago.count }) })}</p>
          <p>{fw(question.samePlace ? 'same.one' : 'same.where')}</p>
          {question.somebodyThere || state === 'somebody' ? (
            <TaskLine tone="info" icon={<MapPin />}>
              {t('same.somebody', { place })}
            </TaskLine>
          ) : null}
          {question.somebodyThere || state === 'somebody' ? null : (
            <FloorButton size="lg" variant="secondary" block icon={<MapPin />} heldReason={held} onClick={() => model.onAnswer('HERE_NOW')}>
              {fw(question.samePlace ? 'same.yes' : 'same.hereNow')}
            </FloorButton>
          )}
          {question.samePlace ? null : (
            <FloorButton size="lg" variant="secondary" block icon={<MapPin />} heldReason={held} onClick={() => model.onAnswer('STILL_THERE')}>
              {t(question.place === null ? 'same.stillBefore' : 'same.stillThere', { place })}
            </FloorButton>
          )}
          <FloorButton size="lg" variant="secondary" block icon={<UserPlus />} onClick={() => model.onAnswer('ANOTHER')}>
            {fw('same.another')}
          </FloorButton>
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
    </section>
  )
}
