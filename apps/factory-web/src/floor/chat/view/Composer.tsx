'use client'

import { useMemo, useRef, type ChangeEvent, type ReactNode } from 'react'
import { Camera, Hand, Lock, Paperclip, Trash2, Undo2 } from 'lucide-react'
import { FLOOR_PAPER_TYPES } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'
import { Button, Textarea } from '@nexus/ui/primitives'
import { ComposerHeld, ComposerRow, composerKeys, LinkBar, ReplyLine, useBoxGrow } from '../../../lib/record-thread/composer/view/ComposerRow'
import { useComposerVoice, VoiceBar } from '../../../lib/record-thread/voice/view/VoiceBar'
import type { Translate } from '../../../lib/i18n/messages'
import { I18nProvider, useLocale } from '../../../lib/i18n/provider'
import { FLOOR_TEXT_MAX, floorToneOf, whoOf, type WaitingText } from '../model'

/** What the composer shows: the words, the message it answers, the network, a line said after a send. */
export interface ComposerModel {
  readonly text: string
  /** Session 5 N24: the message it answers (its bar above the box); null: none. */
  readonly replyTo: NonNullable<WaitingText['replyTo']> | null
  readonly online: boolean
  /** A send is on its way. */
  readonly busy: boolean
  /** One line above the row after a send or a refusal ("Sent.", "No network: …"); `undoOk`: "You said OK." with Undo for that message. */
  readonly said: { readonly tone: 'info' | 'success' | 'warning' | 'danger'; readonly words: string; readonly undoOk?: string } | null
  /** "Delete your message for everyone?": asked before it goes. */
  readonly deleting?: string | null
  /** A design case only: the recording strip as it records (the live page: the recorder's own state). */
  readonly drawRecording?: boolean
}

export type ComposerAction =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'send' }
  /** The hand, and "Problem": who shall help (the floor's ONE help window). */
  | { readonly type: 'help'; readonly kind: 'ASK' | 'PROBLEM' }
  /** One tap under a message; null takes it back. */
  | { readonly type: 'ok'; readonly id: string; readonly word: OkWord | null }
  /** The worker's own message: asked, then deleted for everyone; null: kept. */
  | { readonly type: 'delete'; readonly id: string | null }
  | { readonly type: 'deleteYes'; readonly id: string }
  /** Session 5 N24: the reply let go; a paper picked (sent at once, as a photo). */
  | { readonly type: 'noReply' }
  | { readonly type: 'file'; readonly file: File }
  /** The camera: the floor's ONE photo window. */
  | { readonly type: 'media'; readonly kind: 'PHOTO' }
  /** A voice message recorded in the strip and sent (Send, or the 120 s limit). */
  | { readonly type: 'voice'; readonly blob: Blob; readonly openedAt: number }
  /** The microphone with no network: the line says why. */
  | { readonly type: 'voiceHeld' }

/** Session 5 N24: the papers the paperclip offers (factory-domain's ONE list; a photo goes by the camera). */
const PAPERS = Object.keys(FLOOR_PAPER_TYPES).join(',')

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
 * The floor's box: four big controls — the camera (the floor's ONE photo window) · the words · the hand · the voice; Send takes the voice's place once
 * something is written. Nobody chooses a kind of message first.
 *
 *   the hand      "who shall help": the floor's ONE help window (the basket's own in a basket's chat). A chat with the brand and a team's room call
 *                 nobody: a paper (PDF, Word, Excel, CSV, text) goes from there instead
 *   the answers   somebody else spoke last: OK · Later · Problem, one tap each, over the box (Answers); "You said OK." has Undo
 *   no network    words wait on the phone and go by themselves; a photo, a voice message and a paper say that they need the network
 *   the voice     starts S1's recording strip in the row's place on the app's ONE recorder (lib/voice): 120 s at most
 *   `closed`      (N23) the office closed the chat: ONE line in place of the box
 * Enter sends, Shift+Enter makes a new line (the shared keys).
 */
export function Composer({ model, t, hand = true, closed = false, onAction }: { model: ComposerModel; t: Translate; hand?: boolean; closed?: boolean; onAction: (action: ComposerAction) => void }) {
  if (closed) {
    return (
      <ComposerHeld icon={<Lock size={18} aria-hidden />}>
        <span>{t('composer.closed')}</span>
      </ComposerHeld>
    )
  }
  return <OpenComposer model={model} t={t} hand={hand} onAction={onAction} />
}

function OpenComposer({ model, t, hand, onAction }: { model: ComposerModel; t: Translate; hand: boolean; onAction: (action: ComposerAction) => void }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const paperRef = useRef<HTMLInputElement>(null)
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

  const reply = model.replyTo
  const replyWho = reply ? whoOf(reply.face, reply.name, false, t) : ''
  const replyBar = reply ? (
    <LinkBar tone={floorToneOf(reply.face, reply.name, false)} label={t('composer.replyTo', { who: replyWho })} drop={{ label: t('composer.noReply'), onDrop: () => onAction({ type: 'noReply' }) }}>
      <ReplyLine who={replyWho} line={reply.text} />
    </LinkBar>
  ) : null
  const asked = model.deleting ? (
    <div className="fw-rt-cx-bar fw-fchat-sure" role="group" aria-label={t('del.ask')}>
      <p className="fw-rt-cx-line">{t('del.ask')}</p>
      <Button variant="danger" onClick={() => onAction({ type: 'deleteYes', id: model.deleting! })}>
        <Trash2 size={18} aria-hidden /> {t('del.yes')}
      </Button>
      <Button onClick={() => onAction({ type: 'delete', id: null })}>{t('del.no')}</Button>
    </div>
  ) : null
  const said = told ? (
    <div className="fw-rt-cx-bar fw-rt-cx-notes fw-fchat-said" data-tone={told.tone} role={told.tone === 'danger' || told.tone === 'warning' ? 'alert' : 'status'}>
      <p className="fw-rt-cx-line">{told.words}</p>
      {'undoOk' in told && told.undoOk ? (
        <Button size="sm" onClick={() => onAction({ type: 'ok', id: told.undoOk!, word: null })}>
          <Undo2 size={16} aria-hidden /> {t('answer.undo')}
        </Button>
      ) : null}
    </div>
  ) : null

  return (
    <ComposerRow
      data={{ 'data-floor-chat': 'composer' }}
      bar={
        replyBar || said || asked ? (
          <>
            {replyBar}
            {said}
            {asked}
          </>
        ) : null
      }
      plus={
        <span className="fw-rt-clip">
          <Button size="sm" variant="quiet" className="icon fw-fchat-round" aria-label={t('composer.photo')} title={t('composer.photo')} heldReason={held} onClick={() => onAction({ type: 'media', kind: 'PHOTO' })}>
            <Camera size={26} aria-hidden />
          </Button>
        </span>
      }
      end={
        hand ? (
          <span className="fw-rt-clip">
            <Button size="sm" variant="quiet" className="icon fw-fchat-round" aria-label={t('composer.hand')} title={t('composer.hand')} aria-haspopup="dialog" onClick={() => onAction({ type: 'help', kind: 'ASK' })}>
              <Hand size={26} aria-hidden />
            </Button>
          </span>
        ) : (
          <span className="fw-rt-clip">
            <Button size="sm" variant="quiet" className="icon fw-fchat-round" aria-label={t('composer.file')} title={t('composer.file')} heldReason={model.online ? (model.busy ? t('composer.busy') : null) : t('composer.fileOffline')} onClick={() => paperRef.current?.click()}>
              <Paperclip size={26} aria-hidden />
            </Button>
            <input
              ref={paperRef}
              type="file"
              hidden
              accept={PAPERS}
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                const file = event.target.files?.[0]
                event.target.value = '' // the same paper can be picked again
                if (file) onAction({ type: 'file', file })
              }}
            />
          </span>
        )
      }
      box={{
        input: (
          <Textarea
            className="fw-rt-cx-text fw-fchat-in"
            rows={1}
            value={model.text}
            maxLength={FLOOR_TEXT_MAX}
            aria-label={t('composer.box')}
            placeholder={t('composer.boxShort')}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onAction({ type: 'text', text: event.target.value })}
            onKeyDown={(event) => composerKeys(event, { enterSends: true, body: model.text }, { send, escape: () => (model.replyTo ? onAction({ type: 'noReply' }) : undefined) })}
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
