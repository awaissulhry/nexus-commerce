'use client'

import { useEffect, useRef, useState } from 'react'
import { HANDOVER_LIMITS } from '@nexus/factory-domain/production/dispatch/handover'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { measureVoice } from '../basket/help/media'
import { BASKET_NS } from '../basket/parts'
import { problemWordsOf } from '../basket/refusal'
import { useFloor } from '../FloorApp'
import type { TaskProblem } from '../tasks/shared/task-api'
import { HAND_NS, handFrom, handHeld, handPayload, NEW_HAND, postHandoverNote, sendHandoverVoice, toggleHandTopic, writeHandoverNote, type HandDraft, type HandFacts } from './handover'
import { DAY_NS } from './day/model'
import { HandoverWindowView, type HandAction, type HandStep } from './view/HandoverWindowView'

/**
 * owr-s5-6 step 2 (F3; P/fplus.js fhandTile, fhandVoice, fhandSave) — the handover window's container on the team leader's home. It keeps
 * the draft (topics, words, the voice note) while the window is open, and saves:
 *   no voice     the note online first (today's POST /production/dispatch/handover on the team's line), kept on this phone when the
 *                network fails (andon.handover.write: one tick → two ticks on the queue's page)
 *   a voice      online only: the note first (its id), then the voice (announce, PUT, complete); a failed voice says so and keeps it in
 *                the window to send again (the note stands: a second save in the shift edits it)
 * A saved note closes the window; the home says "Saved. The next leader sees it first." and reads the team again (`onSaved`).
 */

/** The note the office wrote, or the one that waits on this phone: what its Undo takes back. */
export type HandSaved = { readonly noteId: string } | { readonly kept: { readonly clientEventId: string; readonly mayBeThere: boolean } }

const EMPTY_STEP: HandStep = { recording: false, busy: false, failed: null }

export function HandoverWindow({ open, lineId, facts = null, saved = null, onClose, onSaved }: { readonly open: boolean; /** null: the leader's team has no line. */ readonly lineId: string | null; /** What the next leader finds (the leader's day); null: an older server. */ readonly facts?: HandFacts | null; /** The note of this shift, saved before. */ readonly saved?: { readonly topics: readonly string[]; readonly text: string | null } | null; readonly onClose: () => void; readonly onSaved: (said: string, note?: HandSaved) => void }) {
  const { api, queue, online, sessionEnded } = useFloor()
  const feedback = useConfirmFeedback()
  const t = useT(HAND_NS)
  const tb = useT(BASKET_NS)
  const [draft, setDraft] = useState<HandDraft>(NEW_HAND)
  const [step, setStep] = useState<HandStep>(EMPTY_STEP)
  const recorderOpened = useRef(0)
  const nothing = useT(DAY_NS)('handover.nothing')

  // A window opened again starts with what the app knows (without it: empty), not with what was left in it; a list read again behind it changes nothing.
  const start = useRef({ facts, saved })
  start.current = { facts, saved }
  useEffect(() => {
    if (!open) return
    setDraft(start.current.facts ? handFrom(start.current.facts, start.current.saved, nothing) : NEW_HAND)
    setStep(EMPTY_STEP)
  }, [open, nothing])

  // owr-s5-24 step 9 (b): a refusal in the floor's own words (basket/refusal.ts), never the office's English
  const wordsOf = (problem: TaskProblem): string => (problem.kind === 'refused' ? problemWordsOf(problem, tb) : t('failed'))

  const save = async () => {
    if (step.busy) return
    // owr-s5-16 (look W-90; P/fplus.js:223 fhandSave → app.js:249 toast "Write a few words first."): Save the note stands strong; a tap with
    // nothing to save says why under it, and nothing is sent.
    const held = handHeld(draft, online)
    if (held) return setStep((now) => ({ ...now, failed: t(`held.${held}`, { count: HANDOVER_LIMITS.text }) }))
    setStep((now) => ({ ...now, busy: true, failed: null }))
    const payload = handPayload(lineId, draft)
    try {
      if (draft.voice) {
        const written = await postHandoverNote(api, payload, newIdempotencyKey())
        if (!written.ok) {
          if (written.problem.kind === 'signedOut') return void sessionEnded()
          feedback('error')
          return setStep((now) => ({ ...now, busy: false, failed: wordsOf(written.problem) }))
        }
        const sent = await sendHandoverVoice(api, written.value.note.id, draft.voice)
        if (!sent.ok) {
          if (sent.problem.kind === 'signedOut') return void sessionEnded()
          feedback('error')
          return setStep((now) => ({ ...now, busy: false, failed: t('voiceFailed') }))
        }
        feedback('success')
        setStep(EMPTY_STEP)
        return onSaved(t('saved'), { noteId: written.value.note.id })
      }
      const asked = online
      const sent = await writeHandoverNote(api, queue, online, payload)
      if (sent.kept) {
        feedback('success')
        setStep(EMPTY_STEP)
        return onSaved(t('savedHere'), { kept: { clientEventId: sent.kept.clientEventId, mayBeThere: asked } })
      }
      if (!sent.answer.ok) {
        if (sent.answer.problem.kind === 'signedOut') return void sessionEnded()
        feedback('error')
        const failed = wordsOf(sent.answer.problem)
        return setStep((now) => ({ ...now, busy: false, failed }))
      }
      feedback('success')
      setStep(EMPTY_STEP)
      onSaved(t('saved'), { noteId: sent.answer.value.note.id })
    } catch {
      feedback('error')
      setStep((now) => ({ ...now, busy: false, failed: t('failed') }))
    }
  }

  const onAction = (action: HandAction) => {
    switch (action.type) {
      case 'topic':
        // owr-s5-16: a topic picked or words typed answer "Pick a topic or write a few words." (the line a tap on Save left goes).
        setStep((now) => (now.failed ? { ...now, failed: null } : now))
        return setDraft((now) => toggleHandTopic(now, action.topic))
      case 'text':
        setStep((now) => (now.failed ? { ...now, failed: null } : now))
        return setDraft((now) => ({ ...now, text: action.text }))
      case 'record':
        if (!online) return
        recorderOpened.current = Date.now()
        return setStep((now) => ({ ...now, recording: true, failed: null }))
      case 'voice': {
        const blob = action.blob
        setStep((now) => ({ ...now, recording: false }))
        return void measureVoice(blob, recorderOpened.current).then((seconds) => setDraft((now) => ({ ...now, voice: { blob, seconds } })))
      }
      case 'dropVoice':
        return setDraft((now) => ({ ...now, voice: null }))
      case 'cancelVoice':
        return setStep((now) => ({ ...now, recording: false }))
      case 'save':
        return void save()
      case 'close':
        return step.busy ? undefined : onClose()
    }
  }

  return <HandoverWindowView open={open} draft={draft} step={step} online={online} facts={facts} onAction={onAction} />
}
