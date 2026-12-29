'use client'

import { useId, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import { AtSign, Camera, Check, Lock, Paperclip, Plus, X } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { FilterChip, Tooltip } from '@nexus/ui/primitives'
import { Textarea } from '../../../i18n/ds-parts'
import { useLocale, useT } from '../../../i18n/provider'
import { ComposerHeld, ComposerRow, composerKeys, LinkBar, ReplyLine, useBoxGrow } from '../../composer/view/ComposerRow'
import { dayOf, shortDateOf } from '../../parts/time'
import type { SenderTone } from '../../parts/tones'
import type { DraftFile } from '../../attachments/model'
import { AttachmentTray, CameraButton, photosOnly } from '../../attachments/view/AttachmentTray'
import { showsMic } from '../../voice/model'
import { useComposerVoice } from '../../voice/view/VoiceBar'
import type { VoiceTake } from '../../../voice'
// owr-s1-7b (7.2): in the chat panel the box names the people of the chat (the host's ChatMentions): the @ button, the list, the chips.
import { chatMentionsIn, MentionInput, useChatMentions, type MentionInputHandle } from '../../helpers/view/MentionInput'
import { withoutMention } from '../../helpers/model'
import { usePanelPlace } from '../../head/panel-place'
import '../../helpers/helpers.css'

/** What a reply answers, as its bar says it: who (the author rule), one line, their colour, when. */
export interface PartnerReplyBar {
  readonly who: string
  readonly line: string
  readonly tone: SenderTone
  readonly at: string
}

/** "Ask <name>, factory designer" (F-CP-156): a checkbox drawn as a chip; held: a lock and its reason (focusable, never disabled). */
export interface PartnerDesigner {
  /** Its words ("Ask Dora Campione, factory designer"): the host's catalogue. */
  readonly ask: string
  readonly on: boolean
  /** The rule, in the chip's tooltip and for a screen reader. */
  readonly hint: string
  /** Why it cannot be ticked now, in words; null: it can. */
  readonly held: string | null
  /** An "@" being typed that matches the name: the chip completes it ("@Dora Campione ") and ticks. */
  readonly completes: boolean
}

/** The link kind's "+": the record's files shared with the guest that may go with the message (A10: no quote there). */
export interface PartnerAttach {
  readonly files: readonly { readonly id: string; readonly name: string }[]
  readonly attached: readonly string[]
}

export interface PartnerComposerModel {
  readonly value: string
  readonly busy: boolean
  /** Writing is held (no right, closed, a preview): ONE line in place of the box, in the host's words. */
  readonly held: string | null
  readonly reply?: PartnerReplyBar | null | undefined
  /** What the last post said in the ONE bar ("We asked Dora Campione."), or null. */
  readonly said?: string | null | undefined
  readonly designer?: PartnerDesigner | null | undefined
  readonly attach?: PartnerAttach | null | undefined
  /** Pictures and files that stand in the box until Send. */
  readonly files?: readonly DraftFile[] | undefined
  /** "Now" for the reply bar's date (ISO); absent: the clock. */
  readonly now?: string | undefined
}

export interface PartnerComposerActions {
  readonly onChange?: ((value: string) => void) | undefined
  readonly onSend?: (() => void) | undefined
  readonly onDropReply?: (() => void) | undefined
  readonly onAskDesigner?: ((on: boolean) => void) | undefined
  readonly onDesignerChip?: (() => void) | undefined
  readonly onAttach?: ((ids: string[]) => void) | undefined
  /** Esc with no reply bar: the focus goes back to the list. */
  readonly onEscape?: (() => void) | undefined
  /** owr-s1-5 (5.2): a voice note recorded here (120 s) — the host uploads it (`durationSeconds`) and sends it. Absent: no mic. */
  readonly onVoice?: ((take: VoiceTake) => void) | undefined
  /** Photos (the camera) and files (the "+", a paste): they stand in the box with their look; Send sends them with the words. Absent: none. */
  readonly onFiles?: ((files: File[]) => void) | undefined
  readonly onRemoveFile?: ((key: string) => void) | undefined
}

/** owr-s1-5 (5.3): the paperclip's kinds — a PDF, an Excel sheet, a CSV, a picture (prototype "Send a file (PDF, Excel)"). */
export const PARTNER_FILE_ACCEPT = 'application/pdf,.pdf,.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,image/*'

/**
 * The partner's writing box on the office's ONE row (ComposerRow). The customer has one reader, the factory, so no tab stands on it: "+" (a
 * file, somebody's name; on a link its shared files) · the words · the camera · the voice (Send while something stands in it). In the box
 * the ONE bar (the reply — colour edge, name, one line, × — or what the last post said) and the chips (the designer chip; a link's
 * attached files). Send is held with why while empty or sending, the counter only near the limit, Enter sends and Shift+Enter makes a new
 * line, Esc drops the reply. Held (no right, closed, a preview): ONE line in place of the box. Draws its model only.
 */
export function PartnerComposer({ model, actions }: { model: PartnerComposerModel; actions?: PartnerComposerActions | undefined }): ReactNode {
  const words = useT('record-thread-partner')
  const box = useT('record-thread-composer')
  const locale = useLocale()
  const boxRef = useRef<HTMLDivElement>(null)
  const [announce, setAnnounce] = useState('')
  const hintId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  useBoxGrow(boxRef, { body: model.value })
  const voice = useComposerVoice(actions?.onVoice, 'portal') // owr-s1-5 (5.2): the ONE recorder, 120 s
  // owr-s1-7b (7.2): the panel draws the thread of the chat it shows, so its box names that chat's people.
  const place = usePanelPlace()
  const inPanel = place !== null
  const empty = box(place?.narrow || place?.bridge ? 'placeholder.plain' : 'placeholder.factory')
  const hostChat = useChatMentions()
  const chat = inPanel ? hostChat : null
  const mentionBox = useRef<MentionInputHandle>(null)

  if (model.held !== null) {
    return (
      <ComposerHeld icon={<Lock size={16} aria-hidden />}>
        <span>{model.held}</span>
      </ComposerHeld>
    )
  }

  // Send is held while there is nothing to send, or while it is sending (the portal box's words).
  const standing = model.files ?? []
  const attached = (model.attach?.attached.length ?? 0) + standing.filter((file) => file.phase !== 'refused').length
  const sendHeld = model.busy ? words('sending') : model.value.trim() === '' && attached === 0 ? words('emptyHeld') : null
  const send = () => {
    if (sendHeld) {
      setAnnounce(sendHeld)
      return
    }
    actions?.onSend?.()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) =>
    composerKeys(event, { enterSends: true, body: model.value }, {
      send,
      escape: () => {
        if (model.reply) actions?.onDropReply?.()
        else actions?.onEscape?.()
      },
    })

  const reply = model.reply ?? null
  const bar = reply ? (
    <LinkBar tone={reply.tone} label={box('link.replying', { who: reply.who, when: shortDateOf(reply.at, locale, dayOf(model.now ?? new Date().toISOString())) })} drop={{ label: box('link.dropReply'), onDrop: () => actions?.onDropReply?.() }}>
      <ReplyLine who={reply.who} line={reply.line} />
    </LinkBar>
  ) : model.said ? (
    <div className="fw-rt-cx-bar fw-rt-cx-notes" role="status">
      <p className="fw-rt-cx-line">{model.said}</p>
    </div>
  ) : null

  const designer = model.designer ?? null
  const attach = model.attach ?? null
  const shownFiles = attach ? attach.files.filter((file) => attach.attached.includes(file.id)) : []
  const chips =
    designer || shownFiles.length > 0 ? (
      <div className="fw-rt-cx-chips">
        {designer && <DesignerChip designer={designer} hintId={hintId} actions={actions} />}
        {shownFiles.map((file) => (
          <span key={file.id} className="fw-rt-cx-chip fw-rtp-file">
            <Paperclip size={13} aria-hidden />
            <span>{file.name}</span>
            <button type="button" className="fw-rt-cx-chip-x" aria-label={words('attach.drop', { name: file.name })} onClick={() => actions?.onAttach?.(attach!.attached.filter((id) => id !== file.id))}>
              <X size={12} aria-hidden />
            </button>
          </span>
        ))}
      </div>
    ) : null

  // The link kind's "+": the record's shared files, ticked to go with the message ("Only files already shared with you…" as its hint).
  const plus =
    attach && attach.files.length > 0 ? (
      <Menu
        className="fw-rt-clip-menu"
        label={<Plus size={18} aria-hidden />}
        items={[
          { id: 'attach-heading', heading: true, label: words('attach.label') },
          ...attach.files.map((file) => ({
            id: `attach-${file.id}`,
            label: file.name,
            checked: attach.attached.includes(file.id),
            onSelect: () => actions?.onAttach?.(attach.attached.includes(file.id) ? attach.attached.filter((id) => id !== file.id) : attach.files.map((one) => one.id).filter((id) => id === file.id || attach.attached.includes(id))),
          })),
        ] satisfies MenuItemDef[]}
        triggerProps={{ 'aria-label': words('attach.label'), 'aria-description': words('attach.hint'), className: 'nds-btn quiet sm icon' }}
      />
    ) : null

  // Outside the link kind: a file of theirs, and somebody of the chat by name.
  const onFiles = actions?.onFiles
  const more: MenuItemDef[] = [
    ...(onFiles
      ? [
          { id: 'file', label: box('file.portal'), icon: <Paperclip size={14} aria-hidden />, onSelect: () => fileInput.current?.click() },
          { id: 'photo', label: box('photo.portal'), icon: <Camera size={14} aria-hidden />, onSelect: () => photoInput.current?.click() },
        ]
      : []),
    ...(chat ? [{ id: 'mention', label: box('plus.mention'), icon: <AtSign size={14} aria-hidden />, onSelect: () => requestAnimationFrame(() => mentionBox.current?.startMention()) }] : []),
  ]
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files]
    if (!onFiles || files.length === 0) return
    event.preventDefault()
    onFiles(files)
  }
  const take = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])]
    input.value = ''
    if (files.length > 0) onFiles?.(files)
  }
  const clip =
    !plus && more.length > 0 ? (
      <span className="fw-rt-clip">
        <Menu className="fw-rt-clip-menu" label={<Plus size={18} aria-hidden />} items={more} triggerProps={{ 'aria-label': box('plus.label'), title: box('plus.label'), className: 'nds-btn quiet sm icon' }} />
        {onFiles && <input ref={fileInput} type="file" multiple accept={PARTNER_FILE_ACCEPT} hidden tabIndex={-1} aria-hidden="true" onChange={(event) => take(event.currentTarget)} />}
        {onFiles && <input ref={photoInput} type="file" multiple accept="image/*" hidden tabIndex={-1} aria-hidden="true" onChange={(event) => take(event.currentTarget)} />}
      </span>
    ) : null
  const mic = actions?.onVoice && showsMic({ body: model.value, hasFiles: attached > 0, voice: true }) ? { label: box('voice.portal.record'), onRecord: voice.start } : null
  const named = chat ? chatMentionsIn(model.value, chat) : []

  return (
    <ComposerRow
      bar={bar}
      chips={chips}
      plus={plus ?? clip}
      camera={onFiles && model.value.trim() === '' && standing.length === 0 ? <CameraButton canUpload onFiles={(files) => onFiles(photosOnly(files))} label={box('photo.portal')} /> : null}
      mic={mic}
      recording={voice.bar}
      box={{
        input: chat ? (
          <MentionInput
            ref={mentionBox}
            className="fw-rt-cx-text"
            rows={1}
            value={model.value}
            onChange={(value) => actions?.onChange?.(value)}
            people={[]}
            mode="chat"
            chat={chat}
            label={words('box')}
            placeholder={empty}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
        ) : (
          <div className="fw-rtm">
            <Textarea
              className="fw-rt-cx-text"
              rows={1}
              value={model.value}
              aria-label={words('box')}
              placeholder={empty}
              onChange={(event: ChangeEvent<HTMLTextAreaElement>) => actions?.onChange?.(event.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />
          </div>
        ),
        ref: boxRef,
        tray: standing.length > 0 ? <AttachmentTray files={standing} partyName="" onRemove={(key) => actions?.onRemoveFile?.(key)} onRetry={send} /> : undefined,
      }}
      send={{ label: words('send'), held: sendHeld, onSend: send }}
      length={[...model.value].length}
      lines={
        <>
          {attached > 0 ? (
            <p className="fw-rt-cx-line" role="status">
              {words('attach.attached', { count: attached })}
            </p>
          ) : null}
          {voice.failed ? <p className="fw-rt-cx-line">{box('voice.portal.failed')}</p> : null}
          {/* owr-s1-7b: "You mention:" — a chip per person the text names, × takes the @name out of the text. */}
          {chat && named.length > 0 ? chat.chips({ people: named, onDrop: (person) => actions?.onChange?.(withoutMention(model.value, person)) }) : null}
        </>
      }
      announce={announce}
    />
  )
}

/**
 * The designer chip: a checkbox (Space toggles it), the rule in its tooltip; held: a lock, `aria-disabled`, why in the tooltip.
 * ds-controls 2026-12-19 (PR-C): the DS FilterChip (its capsule, size, words and focus ring) — it was a hand-made chip. It keeps the
 * checkbox's role and `aria-checked` (a golden finds it by role and reads it checked; the DS chip's `pressed` would make it a toggle
 * button). PR-D: the DS chip's own checkbox mode (`checked`: the role, `aria-checked` and the engaged look keyed on it), so partner.css
 * no longer restates that look.
 */
function DesignerChip({ designer, hintId, actions }: { designer: PartnerDesigner; hintId: string; actions?: PartnerComposerActions | undefined }): ReactNode {
  const held = designer.held
  const on = designer.on && held === null
  // Its name is its words only ("Ask Dora Campione, factory designer"); the rule (or why it is held) describes it.
  return (
    <>
      <Tooltip label={held ?? designer.hint} portal>
        <FilterChip
          checked={on}
          aria-disabled={held !== null ? true : undefined}
          aria-describedby={hintId}
          className={`fw-rtp-designer${held !== null ? ' is-held' : ''}`}
          onClick={() => {
            if (held !== null) return
            if (designer.completes && !on) actions?.onDesignerChip?.()
            else actions?.onAskDesigner?.(!on)
          }}
        >
          {held !== null ? <Lock size={13} aria-hidden /> : on ? <Check size={13} aria-hidden /> : <AtSign size={13} aria-hidden />}
          {designer.ask}
        </FilterChip>
      </Tooltip>
      <span id={hintId} className="nds-vh">
        {held ?? designer.hint}
      </span>
    </>
  )
}
