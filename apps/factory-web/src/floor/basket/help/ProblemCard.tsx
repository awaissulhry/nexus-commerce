'use client'

import { useEffect, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { useT } from '../../../lib/i18n/provider'
import { useFloor } from '../../FloorApp'
import { queuedView } from '../../tasks/shared/queued'
import { answerCall, setCallSpot, uploadCallFile, type AnswerStep, type CallFlag, type HelpRead } from './api'
import { measureVoice } from './media'
import { answersCalls, mediaName, pendingAfter, type PendingAnswer } from './model'
// owr-s5-19 step 2 (look rows W-14 (t), W-6, W-97 (1)): a floor window names the basket by its NAME ("B-0001J2"), never its card code.
import { basketNameOf } from '../model'
import { BASKET_NS } from '../parts'
import { problemWords } from './view/HelpWindowView'
import { MediaWindow } from './view/MediaWindow'
import { ProblemCardView, type CardAction } from './view/ProblemCardView'
import { SpotWindow } from './view/SpotWindow'

/**
 * owb-fl8 step 1 — the container of the red card: the leader's On my way / Solved and the worker's Solved go through the phone's
 * queue (`andon.call.answer`: they work with no network, the two ticks follow them); a photo, a voice note and the place go up
 * online onto the call. After each, the basket is read again (`onChanged`), once.
 */

export interface CardProps {
  readonly read: HelpRead
  readonly onChanged?: () => void
}

/**
 * The answer saved on this phone, until the office recorded it. owr-s5-14: with its call (a list of calls holds that line's buttons).
 * Fix round 21 Dec (FR-5, R3 #3 FLR-04 + F3): `read` — the read the card's list is drawn from (the basket read, the team read). A recorded
 * answer stays on the card until a NEWER read has arrived (./model.ts pendingAfter): the read on screen when the office recorded it still
 * draws the old card ("Told", On my way and Solved live), so the card no longer flickers back for the ~0.4 s the read again takes.
 */
export function usePendingAnswer<R>(onChanged: (() => void) | undefined, read: R) {
  const { queue, queueSnapshot } = useFloor()
  const feedback = useConfirmFeedback()
  const [pending, setPending] = useState<PendingAnswer<R> | null>(null)
  useEffect(() => {
    if (!pending) return
    // An answer no longer in the queue keeps its last word.
    const ticks = queuedView(queueSnapshot, pending.clientEventId)?.ticks ?? pending.ticks
    const next = pendingAfter(pending, ticks, read)
    if (next.pending !== pending) setPending(next.pending)
    if (next.reRead) onChanged?.()
  }, [queueSnapshot, pending, read, onChanged])
  const answer = async (callId: string, step: AnswerStep) => {
    try {
      const item = await answerCall(queue, callId, step)
      feedback('success')
      setPending({ step, callId, clientEventId: item.clientEventId, ticks: 'saved', recordedOn: null })
    } catch {
      feedback('error')
    }
  }
  // What the card draws: never an answer a newer read already shows (before the effect above lets it go).
  return { pending: pending ? pendingAfter(pending, pending.ticks, read).pending : null, answer }
}

export function ProblemCard({ read, onChanged }: CardProps) {
  const flag = read.flags.problem
  return flag ? <OpenProblemCard read={read} flag={flag} onChanged={onChanged} /> : null
}

function OpenProblemCard({ read, flag, onChanged }: CardProps & { readonly flag: CallFlag }) {
  const { api, online, me, sessionEnded } = useFloor()
  const t = useT('floor-help2')
  const tb = useT(BASKET_NS)
  const feedback = useConfirmFeedback()
  const { pending, answer } = usePendingAnswer(onChanged, read)
  const [media, setMedia] = useState<'PHOTO' | 'AUDIO' | null>(null)
  const [spotOpen, setSpotOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [sent, setSent] = useState<'photo' | 'voice' | 'spot' | null>(null)

  // "Sent to the office" stands a short while, then the card is quiet again.
  useEffect(() => {
    if (!sent) return
    const timer = window.setTimeout(() => setSent(null), 6_000)
    return () => window.clearTimeout(timer)
  }, [sent])

  const closeMedia = () => {
    if (busy) return
    setMedia(null)
    setSpotOpen(false)
    setFailed(null)
  }

  const upload = async (blob: Blob, kind: 'photo' | 'voice', seconds?: number) => {
    setBusy(true)
    setFailed(null)
    const answer = await uploadCallFile(api, flag.callId, blob, mediaName(read.basket.code, kind, new Date(), blob.type), seconds)
    setBusy(false)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setFailed(problemWords(t, answer.problem, tb))
    }
    feedback('success')
    setMedia(null)
    setSent(kind)
    onChanged?.()
  }

  const pickSpot = async (spot: number) => {
    setBusy(true)
    setFailed(null)
    const answer = await setCallSpot(api, flag.callId, spot)
    setBusy(false)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setFailed(problemWords(t, answer.problem, tb))
    }
    feedback('success')
    setSpotOpen(false)
    setSent('spot')
    onChanged?.()
  }

  const onAction = (action: CardAction) => {
    switch (action.type) {
      case 'photo':
        return online ? setMedia('PHOTO') : undefined
      case 'voice':
        return online ? setMedia('AUDIO') : undefined
      case 'spot':
        return online ? setSpotOpen(true) : undefined
      case 'answer':
        return void answer(flag.callId, action.step)
    }
  }

  return (
    <>
      <ProblemCardView
        model={{ flag, picture: read.picture?.src ?? null, online, answers: answersCalls(me?.permissions ?? []), pending: pending ? { step: pending.step, ticks: pending.ticks } : null, sent }}
        onAction={onAction}
      />
      <MediaWindow
        open={media ? { kind: media, title: t(media === 'PHOTO' ? 'card.photoTitle' : 'card.voiceTitle', { code: basketNameOf(read.basket.code) }) } : null}
        busy={busy}
        failed={failed}
        onPhoto={(blob) => void upload(blob, 'photo')}
        onVoice={(blob, openedAt) => void measureVoice(blob, openedAt).then((seconds) => upload(blob, 'voice', seconds))}
        onClose={closeMedia}
      />
      <SpotWindow open={spotOpen} basketCode={read.basket.code} picture={read.picture?.src ?? null} value={typeof flag.spot === 'number' ? flag.spot : null} busy={busy} failed={failed} onPick={(spot) => void pickSpot(spot)} onClose={closeMedia} />
    </>
  )
}
