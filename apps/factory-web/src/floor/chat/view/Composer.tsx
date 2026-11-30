'use client'

import { useRef, type ChangeEvent } from 'react'
import { AtSign, Camera, Mic, Pencil, UserCheck, X } from 'lucide-react'
import { Button, Textarea } from '@nexus/ui/primitives'
import { ComposerRow, composerKeys, useBoxGrow } from '../../../lib/record-thread/composer/view/ComposerRow'
import { departmentToneClass } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { ASK_TO_TONE } from '../../basket/help/model'
import { MENTIONS, type Mention } from '../api'
import { FLOOR_TEXT_MAX } from '../model'

/** What the composer shows: the words, the @ picked, its role list, the network, a line said after a send. */
export interface ComposerModel {
  readonly text: string
  readonly mention: Mention | null
  /** The @ list is open (Designer · Team leader). */
  readonly roles: boolean
  readonly online: boolean
  /** A send is on its way. */
  readonly busy: boolean
  /** One line above the row after a send or a refusal ("Sent. The designer is asked.", "No network: …"). */
  readonly said: { readonly tone: 'info' | 'success' | 'warning' | 'danger'; readonly words: string } | null
}

export type ComposerAction =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'send' }
  | { readonly type: 'roles'; readonly open: boolean }
  | { readonly type: 'mention'; readonly mention: Mention | null }
  | { readonly type: 'media'; readonly kind: 'PHOTO' | 'AUDIO' }

const ROLE_ICON: Readonly<Record<Mention, typeof Pencil>> = { DESIGNER: Pencil, TEAM_LEADER: UserCheck }

/**
 * owr-s5-3 step 1 (prototype chat.js `chatComposer`, the floor door; css v2 `.fl .cd-comp`, `.fl .rbtn` 56, `.fl .cd-in` 56) — the floor's
 * composer on S1's ONE composer row (rt ComposerRow): the @ list above it (Designer · Team leader, the ask's colours), the picked @ as
 * ONE bar ("@ Designer" ×), the camera · @ · the box ("Write a message") with the microphone · Send. The camera and the microphone open
 * the floor's ONE photo / voice window (MediaWindow) and need the network (held with why); a text with no network waits on the phone.
 * Enter sends, Shift+Enter makes a new line (the shared keys). No reply and no delete on the floor (prototype `.fl .wacts` hidden).
 */
export function Composer({ model, t, onAction }: { model: ComposerModel; t: Translate; onAction: (action: ComposerAction) => void }) {
  const boxRef = useRef<HTMLDivElement>(null)
  useBoxGrow(boxRef, { body: model.text })
  const held = model.online ? null : t('composer.needsNetwork')
  const send = () => {
    if (!model.busy && model.text.trim()) onAction({ type: 'send' })
  }

  const roles = model.roles ? (
    <div className="fw-fchat-at" role="group" aria-label={t('composer.mention')}>
      {MENTIONS.map((role) => {
        const Icon = ROLE_ICON[role]
        return (
          <button key={role} type="button" className={`fw-fchat-atr ${departmentToneClass(ASK_TO_TONE[role])}`} aria-pressed={model.mention === role} onClick={() => onAction({ type: 'mention', mention: model.mention === role ? null : role })}>
            <Icon aria-hidden />
            <b>{t(`role.${role}`)}</b>
          </button>
        )
      })}
    </div>
  ) : null
  const picked = model.mention ? (
    <div className={`fw-rt-cx-bar fw-fchat-role ${departmentToneClass(ASK_TO_TONE[model.mention])}`} role="group" aria-label={`@ ${t(`role.${model.mention}`)}`}>
      <b className="fw-fchat-role-w">{`@ ${t(`role.${model.mention}`)}`}</b>
      <Button size="sm" variant="quiet" className="icon fw-fchat-x" aria-label={t('composer.noMention')} title={t('composer.noMention')} onClick={() => onAction({ type: 'mention', mention: null })}>
        <X size={20} aria-hidden />
      </Button>
    </div>
  ) : null
  const said = model.said ? (
    <div className="fw-rt-cx-bar fw-rt-cx-notes fw-fchat-said" data-tone={model.said.tone} role={model.said.tone === 'danger' || model.said.tone === 'warning' ? 'alert' : 'status'}>
      <p className="fw-rt-cx-line">{model.said.words}</p>
    </div>
  ) : null

  return (
    <ComposerRow
      data={{ 'data-floor-chat': 'composer' }}
      bar={
        roles || picked || said ? (
          <>
            {roles}
            {picked}
            {said}
          </>
        ) : null
      }
      plus={
        <span className="fw-rt-clip">
          <Button size="sm" variant="quiet" className="icon fw-fchat-round" aria-label={t('composer.photo')} title={t('composer.photo')} heldReason={held} onClick={() => onAction({ type: 'media', kind: 'PHOTO' })}>
            <Camera size={24} aria-hidden />
          </Button>
        </span>
      }
      chip={
        <span className="fw-rt-clip">
          <Button size="sm" variant="quiet" className="icon fw-fchat-round fw-fchat-atb" aria-label={t('composer.mention')} title={t('composer.mention')} aria-pressed={model.roles || model.mention !== null} onClick={() => onAction({ type: 'roles', open: !model.roles })}>
            <AtSign size={24} aria-hidden />
          </Button>
        </span>
      }
      box={{
        input: (
          <Textarea
            className="fw-rt-cx-text fw-fchat-in"
            rows={1}
            value={model.text}
            maxLength={FLOOR_TEXT_MAX}
            aria-label={t('composer.box')}
            placeholder={t('composer.box')}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onAction({ type: 'text', text: event.target.value })}
            onKeyDown={(event) => composerKeys(event, { enterSends: true, body: model.text }, { send, escape: () => onAction({ type: 'roles', open: false }) })}
          />
        ),
        ref: boxRef,
        helpers: (
          <Button size="sm" variant="quiet" className="icon fw-fchat-round fw-fchat-mic" aria-label={t('composer.voice')} title={t('composer.voice')} heldReason={held} onClick={() => onAction({ type: 'media', kind: 'AUDIO' })}>
            <Mic size={24} aria-hidden />
          </Button>
        ),
      }}
      send={{ label: t('composer.send'), held: model.busy ? t('composer.busy') : model.text.trim() ? null : t('composer.empty'), onSend: send }}
      length={[...model.text].length}
      announce={model.said?.words ?? ''}
    />
  )
}
