'use client'

import { useEffect, useRef, type KeyboardEvent, type ReactElement } from 'react'
import { Send, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { useVoiceRecorder, type VoiceTake } from '../../../voice'
import { CHAT_VOICE_SECONDS } from '../model'
import '../voice.css'

/**
 * owr-s1-5 step 5.2 (prototype chat.js :140; css v2.css :575-583) — the chat's recording: the app's ONE recorder (lib/voice) at the chat's
 * limit (120 s). `useComposerVoice` gives the composer its mic (start) and, while it records, the bar that takes the writing row's place:
 * the red dot (blinks; still for "reduce motion") · "Recording…" · the moving bars · × "Stop and delete the recording" · send "Send the
 * voice message". The note goes when Send is pressed or the limit stops it; × and Esc delete it (nothing kept).
 */
export interface ComposerVoice {
  /** The recorder is on (the bar shows in place of the row). */
  readonly recording: boolean
  /** The microphone could not be used (no recorder, refused): the composer says so. */
  readonly failed: boolean
  readonly start: () => void
  readonly bar: ReactElement | null
}

export function useComposerVoice(onVoice: ((take: VoiceTake) => void) | undefined, door: 'office' | 'portal' | 'floor' = 'office'): ComposerVoice {
  const recorder = useVoiceRecorder({ maxSeconds: CHAT_VOICE_SECONDS })
  const latest = useRef(onVoice)
  latest.current = onVoice
  const { stage, take, reset } = recorder
  useEffect(() => {
    if (stage !== 'done' || !take) return
    latest.current?.(take)
    reset()
  }, [stage, take, reset])
  const recording = stage === 'recording'
  return {
    recording,
    failed: stage === 'failed',
    start: () => void recorder.start(),
    bar: recording ? <VoiceBar door={door} onSend={recorder.stop} onCancel={recorder.cancel} /> : null,
  }
}

export function VoiceBar({ door = 'office', onSend, onCancel }: { door?: 'office' | 'portal' | 'floor'; onSend: () => void; onCancel: () => void }): ReactElement {
  const t = useT('record-thread-composer')
  const form = door === 'portal' ? 'portal' : 'office'
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    onCancel()
  }
  return (
    <div className={`fw-rt-voicebar is-${door}`} role="group" aria-label={t('voice.recording')} onKeyDown={onKeyDown}>
      <span className="fw-rt-recdot" aria-hidden="true" />
      <b className="fw-rt-voicebar-word" role="status">
        {t('voice.recording')}
      </b>
      <span className="fw-rt-bars is-rec" aria-hidden="true">
        <i />
      </span>
      <Button size="sm" variant="secondary" className="fw-rt-roundbtn" aria-label={t(`voice.${form}.cancel`)} title={t(`voice.${form}.cancel`)} onClick={onCancel}>
        <X aria-hidden />
      </Button>
      <Button size="sm" variant="primary" className="fw-rt-roundbtn" aria-label={t(`voice.${form}.send`)} title={t(`voice.${form}.send`)} onClick={onSend} autoFocus>
        {/* owr-s1-17 (look r33; S5's ask 2026-11-30 21:09; prototype chat.js:140 `ic('send')`): the tilted paper plane, as the text's Send. */}
        <Send aria-hidden />
      </Button>
    </div>
  )
}
