'use client'

import { useId, useState, type ReactNode } from 'react'
import { ArrowLeftRight, Check, ChevronDown, ChevronUp, Eye, FileText, Hourglass, Image as ImageIcon, Lock, MessageSquare, Pencil, Send, Undo2, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Textarea } from '../../i18n/ds-parts'
import { formatDate, formatDateTime, formatTime } from '../../i18n/format'
import { useLocale, useT } from '../../i18n/provider'
import { useThumbnail } from '../../record-thread/card/use-thumbnails'
import { Avatar } from '../../record-thread/parts/Avatar'
import { StoreImage } from '../../store-address/StoreImage'
import { DESIGNER_CONTACT_NS, designLineOf, firstNameOf, maySetAside, passStateKey, type MessageMark } from '../model'
import type { OpenChange, Pass } from '../schemas'
import '../designer-contact.css'

/**
 * What goes between a factory designer and a customer through the office, in the order's chat (over the writing box):
 *
 *   the office    one card per thing that waits: "Dina wants to send this to Seed Racing" · Send · Change… · No; "Dina asks to write to …" · You
 *                 pass it on · May write · No; "Dina's design is ready" · Look… · No; "Seed Racing asks to change the design" · Pass to Dina.
 *   the designer  their own things: "For Seed Racing · waits for the office" · Take it back; what was not sent, and why; what the customer asks to
 *                 change, once the office passed it on.
 *   the band      a designer reads who does not read this chat, with "Ask to write".
 */

export interface PassCardsModel {
  readonly reader: 'office' | 'designer'
  readonly customer: string
  readonly passes: readonly Pass[]
  /** The office: a design the customer asks to change, to be passed on to one of these designers. */
  readonly changes?: readonly OpenChange[]
  /** The thing a press runs on; its buttons hold. */
  readonly busy: string | null
  readonly offline: boolean
  /** A press that did not go, in words; `anyway`: the next press sends it all the same (a warning, never a wall). */
  readonly problem: { readonly id: string; readonly words: string; readonly anyway?: boolean } | null
  /** "Change…": the words as the reader changes them, before the same Send. */
  readonly editing: { readonly id: string; readonly words: string } | null
}

export interface PassCardsActions {
  readonly onSend?: (pass: Pass) => void
  /** The words open in the card to be changed (null: closed again). */
  readonly onEdit?: (edit: { readonly id: string; readonly words: string } | null) => void
  readonly onNo?: (pass: Pass) => void
  readonly onAllow?: (pass: Pass, step: 'PASS' | 'WRITE') => void
  readonly onLook?: (pass: Pass) => void
  readonly onTakeBack?: (pass: Pass) => void
  /** The designer read that it was not sent: the card goes. */
  readonly onPutAway?: (pass: Pass) => void
  readonly onPassChange?: (change: OpenChange, designerId: string) => void
  readonly onOpenFile?: (fileId: string) => void
}

/** ONE card stands over the box: the others open on a press, and one that is being changed, or could not go, is never hidden. */
export function PassCards({ model, actions }: { readonly model: PassCardsModel; readonly actions: PassCardsActions }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const list = useId()
  const [opened, setOpened] = useState(false)
  const cards = [
    ...(model.changes ?? []).map((change) => ({ id: change.requestId, card: <ChangeCard change={change} model={model} actions={actions} /> })),
    ...model.passes.map((pass) => ({ id: pass.id, card: model.reader === 'office' ? <OfficeCard pass={pass} model={model} actions={actions} /> : <OwnCard pass={pass} model={model} actions={actions} /> })),
  ]
  if (cards.length === 0) return null
  const behind = cards.slice(1)
  const open = opened || behind.some(({ id }) => id === model.problem?.id || id === model.editing?.id)
  return (
    <div className="fw-dc-cards">
      <ul id={list} className="fw-dc-list" aria-label={t('cards.label')}>
        {(open ? cards : cards.slice(0, 1)).map(({ id, card }) => (
          <li key={id}>{card}</li>
        ))}
      </ul>
      {behind.length > 0 ? (
        <Button size="sm" variant="quiet" className="fw-dc-rest" aria-expanded={open} aria-controls={list} onClick={() => setOpened(!open)}>
          {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />} {open ? t('cards.less') : t('cards.more', { count: behind.length })}
        </Button>
      ) : null}
    </div>
  )
}

/** "Seed Racing asks to change the design": the words, and one press to the designer. The designer reads it from the office, never by itself. */
function ChangeCard({ change, model, actions }: { readonly change: OpenChange; readonly model: PassCardsModel; readonly actions: PassCardsActions }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const held = model.offline ? t('held.offline') : model.busy ? t('held.busy') : null
  const title = t('card.CHANGE', { customer: model.customer })
  return (
    <div className="fw-dc-card is-change" role="group" aria-label={title}>
      <p className="fw-dc-card-h">
        <Pencil size={16} aria-hidden />
        <b>{title}</b>
      </p>
      <p className="fw-dc-words">{change.words || t('pass.changeNoWords')}</p>
      <div className="fw-dc-acts">
        {change.designers.map((designer, index) => (
          <Button key={designer.id} size="sm" variant={index === 0 ? 'primary' : 'secondary'} heldReason={held} onClick={() => actions.onPassChange?.(change, designer.id)}>
            <ArrowLeftRight size={14} aria-hidden /> {t('act.passTo', { name: firstNameOf(designer.name) })}
          </Button>
        ))}
      </div>
      {model.problem?.id === change.requestId ? (
        <p className="fw-dc-note is-bad" role="alert">
          {model.problem.words}
        </p>
      ) : null}
    </div>
  )
}

function OfficeCard({ pass, model, actions }: { readonly pass: Pass; readonly model: PassCardsModel; readonly actions: PassCardsActions }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const words = { name: firstNameOf(pass.designer.name), customer: model.customer }
  const held = model.offline ? t('held.offline') : model.busy ? t('held.busy') : null
  const editing = model.editing?.id === pass.id ? model.editing : null
  const empty = editing !== null && editing.words.trim() === '' && pass.attachments.length === 0
  const anyway = model.problem?.id === pass.id && model.problem.anyway === true
  return (
    <div className="fw-dc-card" role="group" aria-label={t(`card.${pass.kind}`, words)}>
      <p className="fw-dc-card-h">
        <Avatar name={pass.designer.name} size="sm" />
        <b>{t(`card.${pass.kind}`, words)}</b>
      </p>
      {editing ? (
        <>
          <Textarea rows={3} autoFocus value={editing.words} aria-label={t('cards.words')} onChange={(event) => actions.onEdit?.({ id: pass.id, words: event.currentTarget.value })} />
          <Files pass={pass} onOpen={actions.onOpenFile} />
        </>
      ) : pass.kind === 'DESIGN' ? (
        <Files pass={pass} onOpen={actions.onOpenFile} />
      ) : (
        <Words pass={pass} onOpen={actions.onOpenFile} />
      )}
      <div className="fw-dc-acts">
        {pass.kind === 'MESSAGE' && pass.may.send ? (
          <>
            <Button size="sm" variant="primary" heldReason={held ?? (empty ? t('held.empty') : null)} onClick={() => actions.onSend?.(pass)}>
              <Send size={14} aria-hidden /> {t(anyway ? 'act.sendAnyway' : 'act.send')}
            </Button>
            {editing ? (
              <Button size="sm" onClick={() => actions.onEdit?.(null)}>
                {t('act.asWas')}
              </Button>
            ) : (
              <Button size="sm" heldReason={held} onClick={() => actions.onEdit?.({ id: pass.id, words: pass.words })}>
                <Pencil size={14} aria-hidden /> {t('act.change')}
              </Button>
            )}
          </>
        ) : null}
        {pass.kind === 'ASK' && pass.may.decline ? (
          <>
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions.onAllow?.(pass, 'PASS')}>
              <ArrowLeftRight size={14} aria-hidden /> {t('step.PASS.title')}
            </Button>
            <Button size="sm" heldReason={held} onClick={() => actions.onAllow?.(pass, 'WRITE')}>
              <MessageSquare size={14} aria-hidden /> {t('step.WRITE.short')}
            </Button>
          </>
        ) : null}
        {pass.kind === 'DESIGN' && pass.design?.fileId && actions.onLook ? (
          <Button size="sm" variant="primary" heldReason={held} onClick={() => actions.onLook?.(pass)}>
            <Eye size={14} aria-hidden /> {t('act.look')}
          </Button>
        ) : null}
        {pass.may.decline ? (
          <Button size="sm" variant="quiet" heldReason={held} onClick={() => actions.onNo?.(pass)}>
            {t('act.no')}
          </Button>
        ) : null}
      </div>
      {model.problem?.id === pass.id ? (
        <p className="fw-dc-note is-bad" role="alert">
          {model.problem.words}
        </p>
      ) : null}
    </div>
  )
}

function OwnCard({ pass, model, actions }: { readonly pass: Pass; readonly model: PassCardsModel; readonly actions: PassCardsActions }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const by = pass.moved?.by ? firstNameOf(pass.moved.by) : t('theOffice')
  const waits = pass.state === 'WAITS'
  const change = pass.kind === 'SHOWN' ? pass.change : null
  const Icon = change ? ArrowLeftRight : waits ? Hourglass : X
  return (
    <div className={`fw-dc-own${waits ? '' : change ? ' is-shown' : ' is-no'}`}>
      <p className="fw-dc-own-h">
        <Icon size={13} aria-hidden />
        <span>{change ? t('pass.change', { customer: model.customer, by }) : t(passStateKey(pass), { customer: model.customer, by })}</span>
      </p>
      {change ? <p className="fw-dc-words">{change.words || t('pass.changeNoWords')}</p> : <Words pass={pass} onOpen={actions.onOpenFile} />}
      {pass.moved?.words ? <p className="fw-dc-note">{t('pass.why', { by, words: pass.moved.words })}</p> : null}
      {pass.may.takeBack ? (
        <div className="fw-dc-acts">
          <Button size="sm" variant="quiet" heldReason={model.offline ? t('held.offline') : model.busy ? t('held.busy') : null} onClick={() => actions.onTakeBack?.(pass)}>
            <Undo2 size={14} aria-hidden /> {t('act.takeBack')}
          </Button>
        </div>
      ) : null}
      {maySetAside(pass) && actions.onPutAway ? (
        <div className="fw-dc-acts">
          <Button size="sm" variant="quiet" onClick={() => actions.onPutAway?.(pass)}>
            <Check size={14} aria-hidden /> {t('act.putAway')}
          </Button>
        </div>
      ) : null}
      {model.problem?.id === pass.id ? (
        <p className="fw-dc-note is-bad" role="alert">
          {model.problem.words}
        </p>
      ) : null}
    </div>
  )
}

function Words({ pass, onOpen }: { readonly pass: Pass; readonly onOpen: PassCardsActions['onOpenFile'] }) {
  return (
    <>
      {pass.words ? <p className="fw-dc-words">{pass.words}</p> : null}
      <Files pass={pass} onOpen={onOpen} />
    </>
  )
}

function Files({ pass, onOpen }: { readonly pass: Pass; readonly onOpen: PassCardsActions['onOpenFile'] }) {
  const t = useT(DESIGNER_CONTACT_NS)
  if (pass.attachments.length === 0) return null
  return (
    <ul className="fw-dc-files" aria-label={t('files')}>
      {pass.attachments.map((file) => (
        <li key={file.id}>
          <FileButton file={file} label={t('openFile', { name: file.originalName })} onOpen={() => onOpen?.(file.id)} />
        </li>
      ))}
    </ul>
  )
}

/** A picture by its small preview (the thread's own reads), any other file by its name. */
function FileButton({ file, label, onOpen }: { readonly file: Pass['attachments'][number]; readonly label: string; readonly onOpen: () => void }) {
  const picture = file.contentType.startsWith('image/')
  const src = useThumbnail(picture ? file.id : null)
  return (
    <button type="button" className={picture ? 'fw-dc-pic' : 'fw-dc-file'} onClick={onOpen} aria-label={label} title={file.originalName}>
      {picture ? src ? <StoreImage src={src} alt="" /> : <ImageIcon size={20} aria-hidden /> : <FileText size={14} aria-hidden />}
      {picture ? null : <span>{file.originalName}</span>}
    </button>
  )
}

/** The designer's band over the chat: who does not read it, and the one press to ask. */
export function WallBand({ customer, step, asked, busy, onAsk }: { readonly customer: string; readonly step: 'NONE' | 'PASS'; readonly asked: boolean; readonly busy: boolean; readonly onAsk: () => void }) {
  const t = useT(DESIGNER_CONTACT_NS)
  return (
    <div className="fw-dc-band" role="note">
      <Lock size={13} aria-hidden />
      <span>{t(`band.${step}`, { customer })}</span>
      {step === 'NONE' && !asked ? (
        <Button size="sm" heldReason={busy ? t('held.busy') : null} onClick={onAsk}>
          {t('act.ask')}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * On a message of the conversation: a customer's word passed on ("passed on by Sam"; the office: to whom, and taken back) · the office's message for a
 * designer · a design's note: where the design is now ("Sent to Seed Racing, 13:18", with Undo while the customer has not answered; "Approved by …").
 */
export function WallMarks({ marks, reader, customer, busy, onTakeBack, onUndoDesign }: { readonly marks: readonly MessageMark[]; readonly reader: 'office' | 'designer'; readonly customer: string; readonly busy: boolean; readonly onTakeBack: (pass: Pass) => void; readonly onUndoDesign: (pass: Pass) => void }): ReactNode {
  const t = useT(DESIGNER_CONTACT_NS)
  return (
    <>
      {marks.map(({ kind, pass }) => {
        if (kind === 'design') return <DesignMark key={`${kind}:${pass.id}`} pass={pass} customer={customer} busy={busy} onUndo={() => onUndoDesign(pass)} />
        const by = pass.moved?.by ? firstNameOf(pass.moved.by) : t('theOffice')
        const name = firstNameOf(pass.designer.name)
        return (
          <span key={`${kind}:${pass.id}`} className="fw-dc-mark">
            {kind === 'shown' ? <ArrowLeftRight size={12} aria-hidden /> : <Send size={12} aria-hidden />}
            <span>{t(`mark.${kind}.${reader}`, { by, name })}</span>
            {kind === 'shown' && pass.may.undo ? (
              <button type="button" className="fw-dc-link" disabled={busy} onClick={() => onTakeBack(pass)}>
                {t('act.undoShown')}
              </button>
            ) : null}
          </span>
        )
      })}
    </>
  )
}

function DesignMark({ pass, customer, busy, onUndo }: { readonly pass: Pass; readonly customer: string; readonly busy: boolean; readonly onUndo: () => void }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const locale = useLocale()
  const line = designLineOf(pass)
  const at = formatDate(line.at, { locale }) === formatDate(new Date(), { locale }) ? formatTime(line.at, { locale }) : formatDateTime(line.at, { locale })
  const done = line.key === 'approved' || line.key === 'approvedWithChanges'
  return (
    <span className="fw-dc-mark fw-dc-design" data-done={done || undefined}>
      {done ? <Check size={14} aria-hidden /> : line.key === 'change' ? <Pencil size={14} aria-hidden /> : line.key === 'no' ? <X size={14} aria-hidden /> : <Send size={14} aria-hidden />}
      <span>{line.by && line.key !== 'no' ? t(`mark.design.${line.key}By`, { by: line.by, at }) : t(`mark.design.${line.key}`, { customer, at })}</span>
      {pass.approval?.takeBack ? (
        <button type="button" className="fw-dc-link" disabled={busy} onClick={onUndo}>
          {t('act.undoSent')}
        </button>
      ) : null}
    </span>
  )
}

/** "Pass to Dina" on a customer's message: one small button per designer on the order it was not passed to yet. */
export function PassTo({ designers, busy, onPass }: { readonly designers: readonly { readonly id: string; readonly name: string }[]; readonly busy: boolean; readonly onPass: (designerId: string) => void }): ReactNode {
  const t = useT(DESIGNER_CONTACT_NS)
  return (
    <>
      {designers.map((designer) => (
        <button key={designer.id} type="button" className="fw-dc-passto" disabled={busy} onClick={() => onPass(designer.id)}>
          <ArrowLeftRight size={12} aria-hidden />
          <span>{t('act.passTo', { name: firstNameOf(designer.name) })}</span>
        </button>
      ))}
    </>
  )
}
