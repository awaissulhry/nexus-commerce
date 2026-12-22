'use client'

import { useRef } from 'react'
import Link from 'next/link'
import { Check, FileText, Paperclip, Upload } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Select, Spinner } from '@nexus/ui/primitives'
import type { DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { ADD_PAPER_NS, type Slot } from '../model'
import './add-paper.css'

export interface AddPaperModel {
  readonly product: string | null
  /** null: being read. */
  readonly slots: readonly Slot[] | null
  readonly files: Readonly<Record<string, string>>
  /** Already in: each slot's upload that went through while another was refused. */
  readonly done: readonly string[]
  readonly problems: Readonly<Record<string, { readonly key: string; readonly words: string | null }>>
  readonly failed: string | null
  readonly may: boolean
  readonly busy: boolean
  readonly held: 'busy' | 'noFile' | null
  readonly drafts: readonly { readonly kind: DocumentKind; readonly href: string }[]
}
export interface AddPaperActions {
  readonly onFile: (slot: Slot, file: File) => void
  readonly onLanguage: (slot: Slot, language: string) => void
  readonly onUpload: () => void
  readonly onClose: () => void
  readonly onRetry: () => void
}

function useLanguageName(): (code: string) => string {
  const locale = useLocale()
  return (code) => {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
      return `${name.charAt(0).toUpperCase()}${name.slice(1)}`
    } catch {
      return code
    }
  }
}

/** One paper in one language: the language (chosen, never typed), the PDF, what the server said. */
function SlotLine({ slot, name, isDone, problem, busy, actions }: { readonly slot: Slot; readonly name: string | null; readonly isDone: boolean; readonly problem: AddPaperModel['problems'][string] | null; readonly busy: boolean; readonly actions?: AddPaperActions | undefined }) {
  const t = useT(ADD_PAPER_NS)
  const languageName = useLanguageName()
  const input = useRef<HTMLInputElement>(null)
  const language = languageName(slot.language)
  return (
    <li className="fw-addpaper-slot">
      <span className="fw-addpaper-what">
        <b>{t(`kind.${slot.kind}`)}</b>
        {slot.choices.length > 0 ? (
          <Select aria-label={t('language', { paper: t(`kind.${slot.kind}`) })} value={slot.language} disabled={busy} onChange={(event) => actions?.onLanguage(slot, event.target.value)}>
            {slot.choices.map((code) => (
              <option key={code} value={code}>
                {languageName(code)}
              </option>
            ))}
          </Select>
        ) : (
          <span>{language}</span>
        )}
      </span>
      <span className="fw-addpaper-file">
        {isDone ? (
          <span>
            <Check size={14} aria-hidden /> {t('onFile')}
          </span>
        ) : (
          <>
            <Button size="sm" heldReason={busy ? t('held.busy') : null} aria-label={t('chooseOf', { paper: t(`kind.${slot.kind}`), language })} onClick={() => input.current?.click()}>
              <Paperclip size={14} aria-hidden /> {name ? t('change') : t('choose')}
            </Button>
            {name ? <span className="fw-addpaper-name">{name}</span> : null}
          </>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept=".pdf,application/pdf"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) actions?.onFile(slot, file)
            event.target.value = ''
          }}
        />
      </span>
      {problem ? (
        <span role="alert" className="fw-addpaper-problem">
          {t(problem.key)} {problem.words}
        </span>
      ) : null}
    </li>
  )
}

/** What stands in the window (drawn on its own by the tests: a window opens in the browser only). */
export function AddPaperBody({ model, actions }: { readonly model: AddPaperModel; readonly actions?: AddPaperActions | undefined }) {
  const t = useT(ADD_PAPER_NS)
  const slots = model.slots
  return (
    model.failed ? (
      <Banner tone="danger" title={t(model.failed)} action={<Button size="sm" onClick={() => actions?.onRetry()}>{t('again')}</Button>} />
    ) : slots === null ? (
      <p role="status">
        <Spinner size={14} /> {t('reading')}
      </p>
    ) : slots.length === 0 ? (
      <Banner tone="success" title={t('nothing')} />
    ) : !model.may ? (
      <Banner tone="info" title={t('who')} />
    ) : (
      <div className="fw-addpaper">
        <section aria-labelledby="fw-addpaper-signed">
          <h3 id="fw-addpaper-signed">{t('signed.title')}</h3>
          <p>{t('signed.body')}</p>
          <ul>
            {slots.map((slot) => (
              <SlotLine key={slot.key} slot={slot} name={model.files[slot.key] ?? null} isDone={model.done.includes(slot.key)} problem={model.problems[slot.key] ?? null} busy={model.busy} actions={actions} />
            ))}
          </ul>
        </section>
        <section aria-labelledby="fw-addpaper-draft">
          <h3 id="fw-addpaper-draft">{t('draft.title')}</h3>
          <p>{t('draft.body')}</p>
          <ul>
            {model.drafts.map((draft) => (
              <li key={draft.kind}>
                <Button size="sm" variant="secondary" asChild>
                  <Link href={draft.href}>
                    <FileText size={14} aria-hidden /> {t(`draft.${draft.kind}`)}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    )
  )
}

/**
 * "Add the paper": the two ways side by side. The signed PDF is what opens the release; a draft for the consultant is said to be only that.
 * Every paper the product still needs stands here at once, each language by its name, so the second stop is not found behind the first.
 */
export function AddPaperView({ model, actions }: { readonly model: AddPaperModel; readonly actions?: AddPaperActions | undefined }) {
  const t = useT(ADD_PAPER_NS)
  const slots = model.slots
  return (
    <Modal
      open
      onClose={() => actions?.onClose()}
      title={model.product ? t('titleOf', { product: model.product }) : t('title')}
      size="lg"
      footer={
        <>
          <Button onClick={() => actions?.onClose()}>{t('close')}</Button>
          <span className="grow" />
          {slots && slots.length > 0 && model.may ? (
            <Button variant="primary" heldReason={model.held ? t(`held.${model.held}`) : null} onClick={() => actions?.onUpload()}>
              {model.busy ? <Spinner size={14} /> : <Upload size={16} aria-hidden />} {t('upload')}
            </Button>
          ) : null}
        </>
      }
    >
      <AddPaperBody model={model} actions={actions} />
    </Modal>
  )
}
