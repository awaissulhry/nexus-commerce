'use client'

import { useEffect, useState } from 'react'
import { ArrowLeft, CircleAlert, MapPin, RotateCcw, UserCheck, UserPlus } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { restInside } from '../../frame/window-ground'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { agoOf, minutesSince } from '../model'
import { isLeft, leaveQuestion, type SamePersonModel } from '../same'
import { NumberLine } from './NumberLine'
import '../calls.css'

/**
 * "You called before, from SEW-01. Is it the same person?" in a window over everything, as soon as the press is out, with the number to call on top. "Yes"
 * is half an answer: they may have walked on, so where they are now is asked next, in the same window, and only that closes a call. Closed without an
 * answer it stands on the card, and nothing is closed. After an answer that closed a call, the way back stands there.
 */
export function SamePerson({ model, online, number, now = Date.now() }: { readonly model: SamePersonModel; readonly online: boolean; /** The number to call here. */ readonly number: string | null; readonly now?: number }) {
  const t = useT('floor-calls')
  const { question } = model
  const asked = question?.key ?? null
  const [, setLeft] = useState<string | null>(null)
  const [same, setSame] = useState<string | null>(null)
  const over = question !== null && !question.quiet && !isLeft(question)
  const answers = <SameAnswers model={model} online={online} now={now} where={asked !== null && same === asked} onSame={() => setSame(asked)} onBack={() => setSame(null)} />
  // It comes under a finger that may be pressing the red button still; and its second half under the one that said yes.
  useEffect(() => {
    if (over || same !== null) restInside()
  }, [over, asked, same])
  if (question && over) {
    return (
      <Modal
        open
        onClose={() => {
          leaveQuestion(question)
          setLeft(asked)
        }}
        title={t('alone.called')}
        size="sm"
        className="fw-floor-dialog fw-call-window"
        help={false}
      >
        <div className="fw-floor-dialog-body">
          <NumberLine number={number} />
          {answers}
        </div>
      </Modal>
    )
  }
  if (!question && !model.closed) return null
  return (
    <section className="fw-call-same" aria-label={t('same.where')}>
      {answers}
    </section>
  )
}

/** The question and its answers; the one that closes nothing stands first. `where`: they said that it is the same person, and are asked where that is. */
export function SameAnswers({ model, online, where, onSame, onBack, now = Date.now() }: { readonly model: SamePersonModel; readonly online: boolean; readonly where: boolean; readonly onSame: () => void; /** A wrong tap on "Yes": the first question again; nothing was said to anybody. */ readonly onBack: () => void; readonly now?: number }) {
  const t = useT('floor-calls')
  const page = useFloorWords('floor')
  const fw = useFloorWords('floor-calls')
  const { question, closed, state } = model
  const held = question?.rang ? null : !online ? t('same.offline') : state === 'busy' ? t('same.busy') : null
  const ago = question ? agoOf(minutesSince(question.sentAt, now)) : null
  const place = question?.place ?? t('place.UNKNOWN')
  /** Somebody is with a hurt person there: that call is not closed from here. */
  const stays = question !== null && (question.somebodyThere || state === 'somebody')
  const somebody = (
    <TaskLine tone="info" icon={<MapPin />}>
      {t('same.somebody', { place })}
    </TaskLine>
  )
  /** An answer of now closes a call, so it needs the network. */
  const closes = question !== null && (where || question.samePlace)
  return (
    <>
      {question && ago ? (
        <>
          <p className="fw-call-who">{t(question.samePlace && !question.rang ? 'same.fromHere' : question.place === null ? 'same.before' : 'same.from', { place, ago: ago.count === 0 ? t('now') : t(ago.key, { count: ago.count }) })}</p>
          <p className="fw-call-asks">{fw(where ? 'same.where' : 'same.one')}</p>
          {where ? (
            <>
              {stays ? somebody : (
                <FloorButton size="lg" variant="secondary" block icon={<MapPin />} heldReason={held} onClick={() => model.onAnswer('HERE_NOW')}>
                  {fw('same.hereNow')}
                </FloorButton>
              )}
              <FloorButton size="lg" variant="secondary" block icon={<MapPin />} heldReason={held} onClick={() => model.onAnswer('STILL_THERE')}>
                {t(question.place === null ? 'same.stillBefore' : 'same.stillThere', { place })}
              </FloorButton>
              <FloorButton size="md" variant="quiet" block icon={<ArrowLeft />} heldReason={state === 'busy' ? t('same.busy') : null} onClick={onBack}>
                {page('nav.back')}
              </FloorButton>
            </>
          ) : (
            <>
              <FloorButton size="lg" variant="danger" block icon={<UserPlus />} onClick={() => model.onAnswer('ANOTHER')}>
                {fw('same.another')}
              </FloorButton>
              {question.samePlace && stays ? somebody : (
                <FloorButton size="lg" variant="secondary" block icon={<UserCheck />} heldReason={question.samePlace ? held : null} onClick={question.samePlace ? () => model.onAnswer('HERE_NOW') : onSame}>
                  {fw('same.yes')}
                </FloorButton>
              )}
            </>
          )}
        </>
      ) : null}
      {closed ? (
        <FloorButton size="md" variant="secondary" block icon={<RotateCcw />} heldReason={held} onClick={model.onAgain}>
          {t(closed.place === null ? 'same.againBefore' : 'same.again', { place: closed.place ?? '' })}
        </FloorButton>
      ) : null}
      {held && (closes || closed) ? <p className="fw-call-state">{held}</p> : null}
      {state === 'failed' ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {fw('failed')}
        </TaskLine>
      ) : null}
    </>
  )
}
