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
import { basketNameOf } from '../../basket/model'
import { BasketPic } from '../../basket/parts'
import { DAY_NS } from '../day/model'
import { HAND_ICON, HAND_NS, HAND_TOPICS, handHeld, type HandDraft, type HandFacts, type HandIcon } from '../handover'
import type { HandoverTopic } from '@nexus/factory-domain/production/dispatch/handover'
import '../../../lib/department/department.css'
import '../leader.css'
import '../../basket/basket.css'
import '../handover.css'
import '../day/view/day.css'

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

export function HandoverWindowView({ open, draft, step, online, facts = null, onAction }: { readonly open: boolean; readonly draft: HandDraft; readonly step: HandStep; readonly online: boolean; readonly facts?: HandFacts | null; readonly onAction: (action: HandAction) => void }) {
  const t = useT(HAND_NS)
  const td = useT(DAY_NS)
  return (
    <Modal open={open} onClose={() => onAction({ type: 'close' })} title={facts ? td('handover.open') : t('title')} size="lg" sheet className="fw-floor-dialog" closeHeld={step.busy ? t('held.busy') : null}>
      <HandoverBody draft={draft} step={step} online={online} facts={facts} onAction={onAction} />
    </Modal>
  )
}

/** The window's body (the DS Modal draws it in a portal on the client; the tests draw the body alone). */
export function HandoverBody({ draft, step, online, facts = null, onAction }: { readonly draft: HandDraft; readonly step: HandStep; readonly online: boolean; readonly facts?: HandFacts | null; readonly onAction: (action: HandAction) => void }) {
  const t = useT(HAND_NS)
  const td = useT(DAY_NS)
  const machine = useT('floor-machine')
  const tb = useT('floor-basket')
  const held = handHeld(draft, online)
  const heldWords = held ? t(`held.${held}`, { count: HANDOVER_LIMITS.text }) : null

  const body = step.recording ? (
    <CaptureStep kind="AUDIO" title={t('voice')} t={machine} onPhoto={() => undefined} onVoice={(blob) => onAction({ type: 'voice', blob })} onCancel={() => onAction({ type: 'cancelVoice' })} />
  ) : (
    <>
      {facts ? <p className="fw-dy-lead">{td('handover.lead')}</p> : <p className="fw-hand-what">{t('what')}</p>}
      <div className="fw-hand-tiles" data-three={facts ? 'true' : undefined} role="group" aria-label={t('what')}>
        {HAND_TOPICS.map((topic) => {
          const on = draft.topics.includes(topic)
          const Icon = on && !facts ? CircleCheck : ICONS[HAND_ICON[topic]]
          const count = topic === 'HALF_DONE_BUNDLES' ? (facts?.half.length ?? 0) : topic === 'PROBLEMS' ? (facts?.problems.length ?? 0) : 0
          return (
            <FloorButton key={topic} size="lg" variant="secondary" className={`fw-hand-tile ${on ? departmentToneClass('purple') : ''}`} icon={<Icon />} aria-pressed={on} onClick={() => onAction({ type: 'topic', topic })}>
              {t(`topic.${topic}`)}
              {count > 0 ? <b className="fw-hand-count">{count}</b> : null}
            </FloorButton>
          )
        })}
      </div>
      {facts ? <Facts facts={facts} /> : null}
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
        <Input id="fw-hand-words" fieldClassName="fw-hand-words" aria-label={t('few')} placeholder={t('few')} value={draft.text} maxLength={HANDOVER_LIMITS.text} autoComplete="off" {...(facts ? {} : { 'data-autofocus': true })} onChange={(event) => onAction({ type: 'text', text: event.target.value })} />
      </div>
      {step.failed ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {step.failed}
        </TaskLine>
      ) : null}
      <FloorButton size="lg" variant="primary" block className={`fw-bk-big fw-bk-dept-fill fw-hand-save ${departmentToneClass('purple')}`} icon={<Check />} heldReason={step.busy ? t('held.busy') : null} aria-description={step.busy ? undefined : (heldWords ?? undefined)} onClick={() => onAction({ type: 'save' })}>
        {facts ? td('handover.open') : t('save')}
      </FloorButton>
    </>
  )

  return <div className="fw-floor-dialog-body fw-hand">{body}</div>
}

/** The baskets somebody began, and the open problems: at most three, the rest is a number on the tile. */
const FACTS_SHOWN = 3
function Facts({ facts }: { readonly facts: HandFacts }) {
  const td = useT(DAY_NS)
  const lines = [...facts.problems.map((one) => ({ key: one.key, row: one.row, words: one.words, open: true })), ...facts.half.map((row) => ({ key: row.bundleId, row, words: row.worker?.name ?? '', open: false }))]
  if (lines.length === 0) return null
  return (
    <ul className="fw-dy-list fw-hand-facts" aria-label={td('handover.facts')}>
      {lines.slice(0, FACTS_SHOWN).map((line) => (
        <li key={line.key} className="fw-dy-row-line">
          {line.row ? <BasketPic id={line.row.bundleId} code={line.row.code} label={line.row.label ?? null} picture={line.row.picture} size="line" now={facts.readAt} /> : null}
          <span className="fw-dy-item-text">
            {line.row ? <bdi className="fw-bk-code">{basketNameOf(line.row.code)}</bdi> : null}
            {line.words ? <span dir="auto">{line.words}</span> : null}
          </span>
          {line.open ? (
            <span className={`fw-ld-chip is-small ${departmentToneClass('red')}`}>
              <TriangleAlert aria-hidden="true" />
              {td('handover.openCall')}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
