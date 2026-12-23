'use client'

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ArrowLeftRight, Download, FileText, Image as ImageIcon, Send, X } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import Link from 'next/link'
import { formatNumber } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { OfficeFlag } from '../../../../lib/orders-sheet/view/OfficeCards'
import type { CardDraft } from '../use-desk-send'
import { DESIGN_ACCEPT, type DeskWork } from '../work'

const NS = 'design-desk'

/** "4 MB", "40 kB": how heavy a file is, in one short word. */
export function useSizeWords(): (bytes: number) => string {
  const locale = useLocale()
  return (bytes) => (bytes >= 1_000_000 ? `${formatNumber(Math.round(bytes / 1_000_000), locale)} MB` : `${formatNumber(Math.max(1, Math.round(bytes / 1000)), locale)} kB`)
}

/** The picture a dropped file is, from this browser alone (a PDF: its sign). */
function DroppedLook({ file }: { file: File }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!file.type.startsWith('image/')) return setSrc(null)
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <span className="fw-desk-look">{src ? <img src={src} alt="" /> : <FileText size={22} aria-hidden />}</span>
}

/** Where a file is dropped or picked: the design on a card, a file for the worker. With a file in it: its look, its name, and × to take it out. */
export function DropPlace({ file, busy, words, onFile }: { file: File | null; busy: boolean; words: { readonly title: string; readonly hint: string; readonly out: string }; onFile: (file: File | null) => void }) {
  const size = useSizeWords()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const drop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const dropped = event.dataTransfer.files[0]
    if (dropped && !busy) onFile(dropped)
  }
  const drag = { onDragOver: (event: DragEvent) => (event.preventDefault(), setOver(true)), onDragLeave: () => setOver(false), onDrop: drop }
  return (
    <div className="fw-desk-drop" data-over={over || undefined} data-full={file ? true : undefined} {...drag}>
      {file ? (
        <>
          <DroppedLook file={file} />
          <span className="fw-desk-drop-w">
            <b>{file.name}</b>
            <span>{size(file.size)}</span>
          </span>
          <Button size="sm" variant="quiet" className="icon" aria-label={words.out} title={words.out} disabled={busy} onClick={() => onFile(null)}>
            <X size={16} aria-hidden />
          </Button>
        </>
      ) : (
        <button type="button" className="fw-desk-pick" onClick={() => input.current?.click()}>
          <ImageIcon size={22} aria-hidden />
          <span className="fw-desk-drop-w">
            <b>{words.title}</b>
            <span>{words.hint}</span>
          </span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        hidden
        accept={DESIGN_ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const picked = event.target.files?.[0]
          event.target.value = '' // the same file can be picked again
          if (picked) onFile(picked)
        }}
      />
    </div>
  )
}

export interface WorkCardProps {
  readonly work: DeskWork
  readonly draft: CardDraft
  /** Where the order opens. */
  readonly href: string
  readonly picture: ReactNode
  /** Chat with the office. */
  readonly talk: ReactNode
  readonly when: (at: string) => string
  /** This reader may send a design. */
  readonly maySend: boolean
  readonly actions: {
    readonly onFile: (file: File | null) => void
    readonly onWords: (words: string) => void
    readonly onSend: () => void
    /** Look at a file, or at all of them. */
    readonly onLook: (fileId: string | null) => void
    readonly onDownloadAll: () => void
  }
}

/**
 * One job of the designer, done on its card: what to draw (the customer's words the office passed on, the files), the design dropped on it, a word to the
 * office, Send. A reader who sends to the customer themself looks first; without a new file they send the order's picture.
 */
export function WorkCard({ work, draft, href, picture, talk, when, maySend, actions }: WorkCardProps) {
  const t = useT(NS)
  const size = useSizeWords()
  const name = work.subject ?? work.number ?? t('asked.newOrder')
  // The words that matter now: what came back, else the customer's newest word the office passed on.
  const office = work.back?.from === 'OFFICE'
  const passedOn = work.passed ? { words: work.passed.words, who: work.passed.by ? t('work.passedBy', { name: work.passed.by }) : t('work.passed') } : null
  const told = office
    ? [...(work.back?.words ? [{ words: work.back.words, who: work.back.by ? t('work.says', { name: work.back.by }) : t('work.officeSays') }] : []), ...(passedOn ? [passedOn] : [])]
    : passedOn
      ? [passedOn]
      : work.back?.words
        ? [{ words: work.back.words, who: t('work.customerAsks') }]
        : []
  const sub = [
    work.party,
    work.subject ? work.number : null,
    work.pieces === null ? null : t('pieces', { count: work.pieces }),
    work.back ? t('work.back', { when: when(work.back.at) }) : work.givenBy ? t('work.givenBy', { name: work.givenBy, when: when(work.since) }) : t('work.since', { when: when(work.since) }),
  ].filter(Boolean)
  // What Send does now: the dropped design; else, for who sends to the customer, the picture the order has.
  const sends = maySend && (draft.file !== null || (!work.toOffice && Boolean(work.send)))
  return (
    <article className="fw-desk-work" aria-label={name} data-back={work.back ? true : undefined}>
      <header className="fw-desk-work-h">
        <span className="fw-desk-pic">{picture}</span>
        <div className="fw-desk-work-t">
          <h3>
            <Link href={href}>{name}</Link>
            {work.back ? (
              <OfficeFlag tone="orange" icon={ArrowLeftRight}>
                {t(office ? 'work.notSent' : 'work.changeIt')}
              </OfficeFlag>
            ) : null}
          </h3>
          <p>{sub.join(' · ')}</p>
        </div>
        {talk}
      </header>
      {told.map((one) => (
        <p key={one.who} className="fw-desk-told">
          <b>{one.who}</b> {one.words}
        </p>
      ))}
      <div className="fw-desk-hands">
        {work.files.length > 0 ? (
          <div className="fw-desk-files" role="group" aria-label={t('work.files')}>
            {work.files.map((file) => (
              <button key={file.id} type="button" className="fw-desk-file" title={t('work.lookAt', { name: file.name })} aria-label={t('work.lookAt', { name: file.name })} onClick={() => actions.onLook(file.id)}>
                <FileText size={16} aria-hidden />
                <span>
                  <b>{file.name}</b>
                  <span>{size(file.sizeBytes)}</span>
                </span>
              </button>
            ))}
            {work.fileCount > work.files.length ? <Link href={`${href}${href.includes('?') ? '&' : '?'}tab=files`}>{t('work.moreFiles', { count: work.fileCount - work.files.length })}</Link> : null}
            {work.files.length > 1 ? (
              <Button size="sm" onClick={actions.onDownloadAll}>
                <Download size={14} aria-hidden /> {t('work.downloadAll', { count: work.files.length })}
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="fw-desk-nofiles">{t('work.noFiles')}</p>
        )}
        {maySend ? <DropPlace file={draft.file} busy={draft.busy} words={{ title: t('work.drop'), hint: t('work.dropHint'), out: t('work.takeOut') }} onFile={actions.onFile} /> : null}
      </div>
      {draft.problem ? (
        <p className="fw-desk-problem" role="alert">
          {draft.problem}
        </p>
      ) : null}
      {sends ? (
        <div className="fw-desk-send">
          {work.toOffice ? (
            <Field label={t('work.word')}>
              <Input value={draft.words} maxLength={500} disabled={draft.busy} onChange={(event) => actions.onWords(event.target.value)} />
            </Field>
          ) : null}
          <Button variant="primary" heldReason={draft.busy ? t('work.going') : null} onClick={actions.onSend}>
            <Send size={16} aria-hidden /> {t(draft.busy ? 'work.going' : work.toOffice ? 'work.sendOffice' : 'design.look')}
          </Button>
        </div>
      ) : null}
    </article>
  )
}
