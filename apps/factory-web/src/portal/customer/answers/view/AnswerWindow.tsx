'use client'

import { useEffect, type ReactNode } from 'react'
import { ArrowLeft, Check, FileText, ImageIcon, Lock, Maximize2 } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { PdfViewer } from '@nexus/ui/components/PdfViewer/index'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { pdfViewerLabels } from '../../../../lib/pdf/labels'
import { answersOf, draftOf, faceOf, nounOf, sendKeyOf, WORDS_MAX, type Ask, type AskFile, type Drafts } from '../model'
import type { AskFiles } from '../use-files'
import { useAnswerWords } from '../words'
import '../answers.css'

/**
 * The window that answers what the factory asks ("5 designs: your yes?"): each one with its picture and its tick, all ticked; the tick taken
 * off one leaves it open, or asks for a change in the customer's own words. One alone opens big, with every picture of it, what is asked and
 * its facts. One yes for all, signed with the name the person is signed in with; the page then offers Undo. Draws only.
 */
export interface AnswerWindowProps {
  readonly asks: readonly Ask[]
  readonly drafts: Drafts
  /** The ask shown big (its pictures one by one); null: all beside each other. One ask alone is always big. */
  readonly big: string | null
  readonly files: AskFiles
  readonly signedAs: string
  readonly busy: boolean
  /** Why it did not go, in words. */
  readonly problem: string | null
  /** Why this person cannot answer now (a preview, no connection), in words. */
  readonly held?: string | null
  /** The facts of the one shown big (a new date, the changed lines); absent while they are read. */
  readonly facts?: ReactNode
  /** How many are asked after this one. */
  readonly left?: number
  readonly onClose: () => void
  /** What was pressed to open it: the keyboard goes back there when the last question is answered. */
  readonly returnFocusTo?: (() => HTMLElement | null) | undefined
  readonly onBig: (id: string | null) => void
  readonly onTick: (id: string) => void
  readonly onWrite: (id: string) => void
  readonly onWords: (id: string, words: string) => void
  readonly onSend: () => void
}

export function AnswerWindow(props: AnswerWindowProps) {
  const words = useAnswerWords()
  const { t } = words
  const { asks, drafts, busy } = props
  const alone = asks.length === 1
  const shown = alone ? asks[0]! : (asks.find((ask) => ask.id === props.big) ?? null)
  const send = sendKeyOf(asks, answersOf(asks, drafts))
  const noun = nounOf(asks.map((ask) => ask.kind))
  const held = props.held ?? (busy ? t('window.sending') : send ? null : t('window.nothing'))
  return (
    <Modal
      open
      sheet
      size={alone ? 'lg' : 'xl'}
      onClose={props.onClose}
      closeHeld={busy ? t('window.sending') : null}
      initialFocus="dialog"
      returnFocusTo={props.returnFocusTo}
      title={alone ? t('window.titleOne', { name: words.nameOf(asks[0]!) }) : t(`window.title.${noun}`, { count: asks.length })}
      subtitle={alone ? words.aboutOf(asks[0]!) : t('window.how')}
      footer={
        <>
          <span className="fw-pans-signed">
            <Lock size={14} aria-hidden />
            {t(noun === 'design' || noun === 'sample' ? 'window.signedMade' : 'window.signed', { name: props.signedAs })}
            {(props.left ?? 0) > 0 ? ` ${t('window.left', { count: props.left! })}` : ''}
          </span>
          <Button heldReason={busy ? t('window.sending') : null} onClick={props.onClose}>
            {t('window.later')}
          </Button>
          <Button variant="primary" heldReason={held} onClick={props.onSend}>
            <Check size={16} aria-hidden />
            {send ? t(send.key, send.params) : t('window.yesOne')}
          </Button>
        </>
      }
    >
      <div className="fw-pans">
        {props.problem ? <Banner tone="danger" title={props.problem} /> : null}
        {shown ? <Big ask={shown} alone={alone} {...props} /> : <Grid {...props} />}
      </div>
    </Modal>
  )
}

function Grid({ asks, drafts, files, busy, onBig, onTick, onWrite, onWords }: AnswerWindowProps) {
  const words = useAnswerWords()
  const { t } = words
  return (
    <ul className="fw-pans-grid">
      {asks.map((ask) => {
        const draft = draftOf(drafts, ask.id)
        const face = faceOf(ask)
        return (
          <li key={ask.id} data-ask={ask.id}>
            <SelectableCard title={<Face file={face} files={files} name={words.cardOf(ask)} />} ariaLabel={t(draft.yes ? 'window.isYes' : 'window.isOpen', { name: words.cardOf(ask), about: words.aboutOf(ask) })} selected={draft.yes} onSelect={() => onTick(ask.id)} labels={{ selected: t('window.tick') }}>
              <span className="fw-pans-name">{words.cardOf(ask)}</span>
              <span className="fw-pans-about">{words.aboutOf(ask)}</span>
              {ask.question.trim() ? <span className="fw-pans-asks">{ask.question}</span> : null}
              {ask.moreFiles ? <span className="fw-pans-asks">{t(ask.moreFilesUnseen ? 'window.pricedOnly' : 'window.priced', { count: ask.moreFiles })}</span> : null}
            </SelectableCard>
            {face && files.of(face)?.state === 'error' ? (
              <Button size="sm" onClick={() => files.want(face, true)}>
                {t('window.again')}
              </Button>
            ) : null}
            {face || ask.question.trim() ? (
              <Button size="sm" variant="quiet" onClick={() => onBig(ask.id)}>
                <Maximize2 size={14} aria-hidden />
                {t('window.big')}
              </Button>
            ) : null}
            {draft.writing ? <Words ask={ask} words={draft.words} busy={busy} onWords={onWords} /> : draft.yes ? null : <WriteButton ask={ask} onWrite={onWrite} />}
          </li>
        )
      })}
    </ul>
  )
}

function WriteButton({ ask, onWrite }: { readonly ask: Ask; readonly onWrite: (id: string) => void }) {
  const { t } = useAnswerWords()
  return (
    <Button size="sm" onClick={() => onWrite(ask.id)}>
      {t('window.change')}
    </Button>
  )
}

function Words({ ask, words, busy, onWords }: { readonly ask: Ask; readonly words: string; readonly busy: boolean; readonly onWords: (id: string, words: string) => void }) {
  const { t } = useAnswerWords()
  return (
    <Field label={t('window.changeWhat')}>
      <Textarea value={words} rows={3} limit={WORDS_MAX} readOnly={busy} autoFocus onChange={(event) => onWords(ask.id, event.target.value)} />
    </Field>
  )
}

/** One ask with every picture of it, what the factory asks, its facts, and its yes or its change. */
function Big({ ask, alone, drafts, files, busy, facts, onBig, onTick, onWrite, onWords }: AnswerWindowProps & { readonly ask: Ask; readonly alone: boolean }) {
  const words = useAnswerWords()
  const { t } = words
  const draft = draftOf(drafts, ask.id)
  return (
    <div className="fw-pans-big">
      {alone ? null : (
        <div className="fw-pans-back">
          <Button size="sm" variant="quiet" onClick={() => onBig(null)}>
            <ArrowLeft size={14} aria-hidden />
            {t('window.all')}
          </Button>
          <strong>{words.nameOf(ask)}</strong>
          <span className="fw-pans-about">{words.aboutOf(ask)}</span>
        </div>
      )}
      {ask.question.trim() ? <p className="fw-pans-question">{ask.question}</p> : null}
      {facts}
      {ask.files.length > 0 ? (
        <ul className="fw-pans-files">
          {ask.files.map((file) => (
            <li key={file.id}>
              <Large file={file} files={files} name={words.nameOf(ask)} />
            </li>
          ))}
        </ul>
      ) : null}
      {/* Nothing says "this is all of it" when it is not. */}
      {ask.moreFiles ? <p className="fw-pans-about">{t(ask.moreFilesUnseen ? 'window.pricedOnly' : 'window.priced', { count: ask.moreFiles })}</p> : null}
      {draft.writing ? <Words ask={ask} words={draft.words} busy={busy} onWords={onWords} /> : null}
      <div className="fw-pans-acts">
        {draft.yes ? (
          <Button size="sm" onClick={() => onWrite(ask.id)}>
            {t(ask.files.length > 0 ? 'window.change' : 'window.notSo')}
          </Button>
        ) : (
          <Button size="sm" onClick={() => onTick(ask.id)}>
            <Check size={14} aria-hidden />
            {t('window.itIsRight')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** The small picture of a card. It is asked for when it is drawn. */
function Face({ file, files, name }: { readonly file: AskFile | null; readonly files: AskFiles; readonly name: string }) {
  const { want } = files
  useEffect(() => {
    if (file) want(file)
  }, [file, want])
  const state = file ? files.of(file) : null
  return (
    <span className="fw-pans-face">
      {state?.state === 'picture' ? <img src={state.url} alt={name} onError={() => file && files.lost?.(file)} /> : file && (state === null || state.state === 'loading') ? <Skeleton height={150} /> : file && state?.state === 'pdf' ? <FileText size={40} aria-hidden /> : <ImageIcon size={40} aria-hidden />}
    </span>
  )
}

function Large({ file, files, name }: { readonly file: AskFile; readonly files: AskFiles; readonly name: string }) {
  const { t } = useAnswerWords()
  const shell = useT('shell')
  const { want } = files
  useEffect(() => want(file), [file, want])
  const state = files.of(file)
  if (state?.state === 'picture') return <img className="fw-pans-large" src={state.url} alt={`${name}: ${file.originalName}`} onError={() => files.lost?.(file)} />
  if (state?.state === 'pdf') return <PdfViewer src={state.bytes} title={file.originalName} fileName={file.originalName} labels={pdfViewerLabels(shell)} height="min(60vh, 640px)" />
  if (state?.state === 'other' || state?.state === 'opened')
    return (
      <Banner
        tone={state.state === 'opened' ? 'success' : 'info'}
        title={t(state.state === 'opened' ? 'window.opened' : 'window.cannotShow', { name: file.originalName })}
        action={
          <Button size="sm" onClick={() => files.open?.(file)}>
            {t('window.openFile')}
          </Button>
        }
      />
    )
  if (state?.state === 'error')
    return (
      <Banner
        tone="warning"
        title={t('window.fileFailed', { name: file.originalName })}
        action={
          <Button size="sm" onClick={() => want(file, true)}>
            {t('window.again')}
          </Button>
        }
      />
    )
  return <Skeleton height={320} />
}
