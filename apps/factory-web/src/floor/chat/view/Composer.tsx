'use client'

import { useMemo, useRef, type ChangeEvent, type ReactNode } from 'react'
import { AtSign, Camera, Pencil, UserCheck, X } from 'lucide-react'
import { Button, Textarea } from '@nexus/ui/primitives'
import { ComposerRow, composerKeys, useBoxGrow } from '../../../lib/record-thread/composer/view/ComposerRow'
import { useComposerVoice, VoiceBar } from '../../../lib/record-thread/voice/view/VoiceBar'
import { departmentToneClass } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { I18nProvider, useLocale } from '../../../lib/i18n/provider'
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
  /** A design case only: the recording strip as it records (the live page: the recorder's own state). */
  readonly drawRecording?: boolean
}

export type ComposerAction =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'send' }
  | { readonly type: 'roles'; readonly open: boolean }
  | { readonly type: 'mention'; readonly mention: Mention | null }
  /** The camera: the floor's ONE photo window. */
  | { readonly type: 'media'; readonly kind: 'PHOTO' }
  /** A voice message recorded in the strip and sent (Send, or the 120 s limit). */
  | { readonly type: 'voice'; readonly blob: Blob; readonly openedAt: number }
  /** The microphone with no network: the line says why. */
  | { readonly type: 'voiceHeld' }

const ROLE_ICON: Readonly<Record<Mention, typeof Pencil>> = { DESIGNER: Pencil, TEAM_LEADER: UserCheck }

const RT_COMPOSER = 'record-thread-composer'
const noop = (): void => undefined

/**
 * The floor's own words over S1's recording strip (its "Recording…", × and Send say the floor's words, Urdu too: prototype chat.js:140
 * `FW('recording')`); S1's strip is drawn as it is, only its three words come from the floor's catalogue.
 */
function FloorVoiceWords({ t, children }: { t: Translate; children: ReactNode }) {
  const locale = useLocale()
  const messages = useMemo(() => ({ [RT_COMPOSER]: { 'voice.recording': t('composer.recording'), 'voice.office.cancel': t('composer.voiceDelete'), 'voice.office.send': t('composer.voiceSend') } }), [t])
  return (
    <I18nProvider locale={locale} messages={messages}>
      {children}
    </I18nProvider>
  )
}

/**
 * owr-s5-3 step 1 (prototype chat.js `chatComposer` :131-145, the floor door; css v2 `.fl .cd-comp`, `.fl .rbtn` 56, `.fl .cd-in` 56,
 * :549 the mic stands where Send stands) — the floor's composer on S1's ONE composer row (rt ComposerRow): the @ list above it
 * (Designer · Team leader, the ask's colours), the picked @ as ONE bar ("@ Designer" ×), the camera · @ · the box ("Write a message") ·
 * the microphone while the box is empty, Send once something is typed. The camera opens the floor's ONE photo window (held with no
 * network); a text with no network waits on the phone. Enter sends, Shift+Enter makes a new line (the shared keys). No reply and no
 * delete on the floor (prototype `.fl .wacts` hidden).
 * The rest (prototype :140, 2 taps): the microphone starts S1's recording strip in the row's place — the red dot · "Recording…" · the
 * bars · × "Stop and delete the recording" · Send "Send the voice message" — on the app's ONE recorder (lib/voice) at the chat's 120 s.
 * The microphone with no network says why (a voice message needs the network); a refused microphone says so in the line.
 * owr-s5-20 step 4 (look S5-5 (1), S5-3 (3); P chat.js chatComposer `.rbtn.atb aria-pressed`, `<input class="cd-in">`): the @ is drawn
 * pressed while its choice is open or one is picked (`aria-pressed`, chat.css: the DS's pressed look); "Write a message" stays on ONE
 * line (chat.css `.fw-fchat-in::placeholder`), the box as wide as the prototype's (the chat page's 8 px on a phone).
 */
export function Composer({ model, t, onAction }: { model: ComposerModel; t: Translate; onAction: (action: ComposerAction) => void }) {
  const boxRef = useRef<HTMLDivElement>(null)
  useBoxGrow(boxRef, { body: model.text })
  const voice = useComposerVoice((take) => onAction({ type: 'voice', blob: take.blob, openedAt: take.openedAt }), 'floor')
  const held = model.online ? null : t('composer.needsNetwork')
  const empty = model.text.trim() === ''
  const send = () => {
    if (!model.busy && !empty) onAction({ type: 'send' })
  }
  const mic = empty && !model.busy ? { label: t('composer.voice'), onRecord: model.online ? voice.start : () => onAction({ type: 'voiceHeld' }) } : null
  const strip = voice.bar ?? (model.drawRecording ? <VoiceBar door="floor" onSend={noop} onCancel={noop} /> : null)
  const told = voice.failed ? ({ tone: 'danger', words: t('composer.micFailed') } as const) : model.said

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
  const said = told ? (
    <div className="fw-rt-cx-bar fw-rt-cx-notes fw-fchat-said" data-tone={told.tone} role={told.tone === 'danger' || told.tone === 'warning' ? 'alert' : 'status'}>
      <p className="fw-rt-cx-line">{told.words}</p>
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
      }}
      mic={mic}
      recording={strip ? <FloorVoiceWords t={t}>{strip}</FloorVoiceWords> : null}
      send={{ label: t('composer.send'), held: model.busy ? t('composer.busy') : empty ? t('composer.empty') : null, onSend: send }}
      length={[...model.text].length}
      announce={told?.words ?? ''}
    />
  )
}
