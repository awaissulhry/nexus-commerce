'use client'

import { Check, CircleAlert, CircleCheck, Ellipsis, Hourglass, Layers, Mic, ShieldCheck, SlidersVertical, TriangleAlert } from 'lucide-react'
import { HANDOVER_LIMITS } from '@nexus/factory-domain/production/dispatch/handover'
import { FloorButton } from '@nexus/ui/floor'
import { Input } from '@nexus/ui/primitives'
import { departmentToneClass } from '../../../lib/department/model'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { CaptureStep } from '../../tasks/machine/view/MediaParts'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { HAND_ICON, HAND_NS, HAND_TOPICS, handHeld, type HandDraft, type HandIcon } from '../handover'
import type { HandoverTopic } from '@nexus/factory-domain/production/dispatch/handover'
import '../../../lib/department/department.css'
import '../leader.css'
import '../../basket/basket.css'
import '../handover.css'

/**
 * owr-s5-6 step 2 (F3; design P/fplus.js fplusModal 'fhand' — `modalShell(FWt('handover'), …)`, css v2 `.fhandin`; the floor's windows
 * 640 px wide, a sheet on a phone) — the team leader's handover WINDOW, in the design's order:
 *   "What must the next shift know?"   the 6 topic tiles, two a row, each its own icon; a tile that is on is purple with a ✓ (pressed)
 *   Voice · "A few words"              ONE row: the Voice button (purple with a ✓ once a voice note is taken; a tap takes it out again)
 *                                      beside one line of words
 *   Save the note                      the big purple button, strong from the start (owr-s5-16, look W-90: P draws it so); with nothing
 *                                      to save its words say why to a screen reader and a tap says it under it (the container)
 *   owr-s5-16 (look W-90): "A few words" has the focus when the window opens (P: the field is focused)
 * Voice opens the floor's recorder in the window (FT/machine/view/MediaParts VoiceCapture: imported, never copied; ≤ 2 min; its words
 * are the machine screen's `voice.*`); online only. A sentence under Save when it failed. View only.
 */

export type HandStep = { readonly recording: boolean; readonly busy: boolean; readonly failed: string | null }

export type HandAction =
  | { readonly type: 'topic'; readonly topic: HandoverTopic }
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'record' }
  | { readonly type: 'voice'; readonly blob: Blob }
  | { readonly type: 'dropVoice' }
  | { readonly type: 'cancelVoice' }
  | { readonly type: 'save' }
  | { readonly type: 'close' }

// owr-s5-26 step 8 (look W-90 (h6)): the prototype's `shield` IS a shield with a check (P index.html sprite `i-shield`: the shield + `m9 12 2 2 4-4`)
const ICONS: Readonly<Record<HandIcon, typeof TriangleAlert>> = { alert: TriangleAlert, hourglass: Hourglass, sliders: SlidersVertical, layers: Layers, shield: ShieldCheck, more: Ellipsis }

export function HandoverWindowView({ open, draft, step, online, onAction }: { readonly open: boolean; readonly draft: HandDraft; readonly step: HandStep; readonly online: boolean; readonly onAction: (action: HandAction) => void }) {
  const t = useT(HAND_NS)
  return (
    <Modal open={open} onClose={() => onAction({ type: 'close' })} title={t('title')} size="lg" sheet className="fw-floor-dialog" closeHeld={step.busy ? t('held.busy') : null}>
      <HandoverBody draft={draft} step={step} online={online} onAction={onAction} />
    </Modal>
  )
}

/** The window's body (the DS Modal draws it in a portal on the client; the tests draw the body alone). */
export function HandoverBody({ draft, step, online, onAction }: { readonly draft: HandDraft; readonly step: HandStep; readonly online: boolean; readonly onAction: (action: HandAction) => void }) {
  const t = useT(HAND_NS)
  const machine = useT('floor-machine')
  const tb = useT('floor-basket')
  const held = handHeld(draft, online)
  const heldWords = held ? t(`held.${held}`, { count: HANDOVER_LIMITS.text }) : null

  const body = step.recording ? (
    <CaptureStep kind="AUDIO" title={t('voice')} t={machine} onPhoto={() => undefined} onVoice={(blob) => onAction({ type: 'voice', blob })} onCancel={() => onAction({ type: 'cancelVoice' })} />
  ) : (
    <>
      <p className="fw-hand-what">{t('what')}</p>
      <div className="fw-hand-tiles" role="group" aria-label={t('what')}>
        {HAND_TOPICS.map((topic) => {
          const on = draft.topics.includes(topic)
          const Icon = on ? CircleCheck : ICONS[HAND_ICON[topic]]
          return (
            <FloorButton key={topic} size="lg" variant="secondary" className={`fw-hand-tile ${on ? departmentToneClass('purple') : ''}`} icon={<Icon />} aria-pressed={on} onClick={() => onAction({ type: 'topic', topic })}>
              {t(`topic.${topic}`)}
            </FloorButton>
          )
        })}
      </div>
      <div className="fw-hand-say">
        <FloorButton
          size="md"
          variant="secondary"
          className={`fw-hand-voice ${draft.voice ? departmentToneClass('purple') : ''}`}
          icon={draft.voice ? <CircleCheck /> : <Mic />}
          aria-pressed={draft.voice !== null}
          heldReason={draft.voice || online ? null : tb('dock.needsNetwork')}
          onClick={() => onAction(draft.voice ? { type: 'dropVoice' } : { type: 'record' })}
        >
          {t('voice')}
        </FloorButton>
        <Input id="fw-hand-words" fieldClassName="fw-hand-words" aria-label={t('few')} placeholder={t('few')} value={draft.text} maxLength={HANDOVER_LIMITS.text} autoComplete="off" data-autofocus onChange={(event) => onAction({ type: 'text', text: event.target.value })} />
      </div>
      {step.failed ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {step.failed}
        </TaskLine>
      ) : null}
      <FloorButton size="lg" variant="primary" block className={`fw-bk-big fw-bk-dept-fill fw-hand-save ${departmentToneClass('purple')}`} icon={<Check />} heldReason={step.busy ? t('held.busy') : null} aria-description={step.busy ? undefined : (heldWords ?? undefined)} onClick={() => onAction({ type: 'save' })}>
        {t('save')}
      </FloorButton>
    </>
  )

  return <div className="fw-floor-dialog-body fw-hand">{body}</div>
}
