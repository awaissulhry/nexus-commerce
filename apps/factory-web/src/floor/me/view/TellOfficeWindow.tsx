'use client'

import { Check, CircleAlert, Hand, Lightbulb, Lock, Mic, TriangleAlert, UserRound, WifiOff, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Input } from '@nexus/ui/primitives'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { CaptureStep } from '../../tasks/machine/view/MediaParts'
import { TaskLine, Ticks, type TickState } from '../../tasks/shared/view/TaskParts'
import { SUGGESTION_KINDS, SUGGESTION_MAX, suggestionHeld, type SuggestionDraft, type SuggestionKind } from '../model'
import '../../basket/help/help2.css'
import '../me.css'

/**
 * owb-fl8 step 4 — "Tell the office" (design § 5zf B; P/fplus.js fplusModal 'fsay'): what it is about (an idea · something is wrong ·
 * thank you: one tap), words or a voice note, then **Send with my name** or **Send without my name**. Without the name nothing names
 * the worker, and it goes only with the network. A named one with no network waits on this phone (one tick → two ticks).
 * owb-fl-lm1 (look match; P/fplus.js 'fsay'): the three kinds as tiles in ONE row, then Voice beside one line of "A few words", then
 * the two send tiles side by side (dashed until they can go); the window's × closes it (no second Close). Why a send waits is said to
 * a screen reader on the tile. owb-fl-lm6 row 15: no line under the tiles (the prototype has none; the tile says "without my name").
 * owr-s5-16 (look W-91): "A few words" has the focus when the window opens (P: the field is focused; the DS Modal focuses `data-autofocus`).
 * owr-s5-26 step 4 (look W-91 (h2); P/fplus.js:171-173 `.b` · `.acts2.c3` · `.fhandin` (margin-top 14) · `.acts2.c2` style="margin-top:14px"):
 * the question semibold on a 26 px line box, the Voice row and the two sends each 28 px under the part above, Voice 16 px (≈114 wide),
 * the words 17 px (me.css).
 */

export type TellStep =
  | { readonly kind: 'draft'; readonly recording?: boolean; readonly busy?: boolean; readonly failed?: string | null }
  | { readonly kind: 'sent'; readonly ticks: TickState | null }

export type TellAction =
  | { readonly type: 'kind'; readonly kind: SuggestionKind }
  | { readonly type: 'words'; readonly text: string }
  | { readonly type: 'record' }
  | { readonly type: 'voice'; readonly blob: Blob }
  | { readonly type: 'dropVoice' }
  | { readonly type: 'cancelVoice' }
  | { readonly type: 'send'; readonly withName: boolean }
  | { readonly type: 'close' }

const KIND_ICON: Readonly<Record<SuggestionKind, typeof Lightbulb>> = { IDEA: Lightbulb, WRONG: TriangleAlert, THANKS: Hand }

export function TellOfficeWindow({ open, step, draft, online, onAction }: { open: boolean; step: TellStep; draft: SuggestionDraft; online: boolean; onAction: (action: TellAction) => void }) {
  const t = useT('floor-help2')
  const machine = useT('floor-machine')
  const send = (action: TellAction) => onAction(action)
  const heldWith = suggestionHeld(draft, online, true)
  const heldWithout = suggestionHeld(draft, online, false)
  const busy = step.kind === 'draft' && step.busy === true
  const heldWords = (held: ReturnType<typeof suggestionHeld>) => (busy ? t('window.sending') : held ? t(`tell.held.${held}`) : null)

  let body
  if (step.kind === 'sent') {
    body = (
      <>
        <TaskLine tone="success" icon={<Check />}>
          {t('tell.sent')}
        </TaskLine>
        {step.ticks ? (
          <p className="fw-h2-ticks">
            <Ticks state={step.ticks} />
          </p>
        ) : null}
      </>
    )
  } else if (step.recording) {
    body = <CaptureStep kind="AUDIO" title={t('tell.voice')} t={machine} onPhoto={() => undefined} onVoice={(blob) => send({ type: 'voice', blob })} onCancel={() => send({ type: 'cancelVoice' })} />
  } else {
    body = (
      <>
        {/* owr-s5-26 step 4 (look W-91 (h2): bold 700 on a 21 px line box / P `.b` semibold 600 at 18 px on body 1.45 = 26): the question as
            the Ask window's (help2.css `.fw-h2-q`, the ONE floor window question) */}
        <p className="fw-h2-q">{t('tell.what')}</p>
        <div className="fw-me-tiles fw-tell-kinds" role="group" aria-label={t('tell.what')}>
          {SUGGESTION_KINDS.map((kind) => {
            const Icon = KIND_ICON[kind]
            return (
              <FloorButton key={kind} size="lg" variant="secondary" className="fw-me-tile" icon={<Icon />} aria-pressed={draft.kind === kind} onClick={() => send({ type: 'kind', kind })}>
                {t(`tell.kind.${kind}`)}
              </FloorButton>
            )
          })}
        </div>
        <div className="fw-tell-say">
          {draft.voice ? (
            <span className="fw-tell-voice">
              <span className="fw-h2-chip" data-tone="success">
                <Mic aria-hidden />
                {t('tell.voiceTaken', { count: draft.voice.seconds })}
              </span>
              <FloorButton size="sm" variant="quiet" icon={<X />} aria-label={t('tell.dropVoice')} onClick={() => send({ type: 'dropVoice' })} />
            </span>
          ) : (
            <FloorButton size="md" variant="secondary" className="fw-tell-mic" icon={<Mic />} heldReason={online ? null : t('media.offline')} onClick={() => send({ type: 'record' })}>
              {t('tell.voiceShort')}
            </FloorButton>
          )}
          <Input id="fw-me-tell-words" fieldClassName="fw-tell-words" aria-label={t('tell.words')} placeholder={t('tell.few')} value={draft.words} maxLength={SUGGESTION_MAX} autoComplete="off" data-autofocus onChange={(event) => send({ type: 'words', text: event.target.value })} />
        </div>
        {!online ? (
          <TaskLine tone="warning" icon={<WifiOff />}>
            {t('tell.offline')}
          </TaskLine>
        ) : null}
        {step.failed ? (
          <TaskLine tone="danger" icon={<CircleAlert />} alert>
            {step.failed}
          </TaskLine>
        ) : null}
        <div className="fw-me-tiles fw-tell-send" role="group" aria-label={t('tell.sendGroup')}>
          <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={<UserRound />} heldReason={heldWords(heldWith)} onClick={() => send({ type: 'send', withName: true })}>
            {t('tell.withName')}
          </FloorButton>
          <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={<Lock />} heldReason={heldWords(heldWithout)} onClick={() => send({ type: 'send', withName: false })}>
            {t('tell.withoutName')}
          </FloorButton>
        </div>
      </>
    )
  }

  return (
    <Modal
      open={open}
      onClose={() => send({ type: 'close' })}
      title={t('tell.title')}
      size="md"
      sheet
      className="fw-floor-dialog"
      closeHeld={busy ? t('window.sending') : null}
    >
      <div className="fw-h2-window">{body}</div>
    </Modal>
  )
}
