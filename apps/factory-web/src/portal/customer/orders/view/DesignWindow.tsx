'use client'

import type { ReactNode } from 'react'
import { MessageSquare, Check } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button, Input, Skeleton } from '@nexus/ui/primitives'
import type { MockupSheets } from '../../../../lib/mockup-view/MockupView'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import type { ApprovalPage, OrderLine } from '../api'
import { useOrderWords } from '../words'
import { LinePage, lineName } from './overview/LookWhere'
import { MockSheet } from '../../../../lib/mockup-view/MockupView' // gh-s1-words (E10): the request's own files
import './overview/look.css'
import './order-tabs.css'

/**
 * owr-s1-p1 (FINISH PORTAL H4; P/sheet.js:280-284 `design`): the window "The designer waits for your yes" — "<order> · <subject>", the
 * line "Look at the design. Say yes, or ask for a change. The work goes on in both cases.", each line's design page with its name, and
 * the foot "Ask for a change" · "Yes, the design is right". It answers the order's OPEN design approval (the order read's
 * `designApproval.requestId`) through the portal's ONE answer route (`POST /portal/approvals/:id/answer`).
 * KEPT (the lead 12-04, named in WHAT-DIFFERS § B): the typed name — every approval answer is signed (its record, the receipt mail).
 * "Ask for a change" first opens "What must be different?" (the server's rule: a change ask says what), the second press sends it as
 * REFUSED with the words (P's "change": the design is not approved; WITH_CHANGES would count as approved). Opens from the Overview's
 * notice and the "Asks & changes" row; Esc / × closes; the answer refreshes the page.
 */

export interface DesignWindowModel {
  readonly state: 'loading' | 'error' | 'ready'
  /** "Your order 14 · Race suits 2027". */
  readonly head: string
  readonly lines: readonly OrderLine[]
  /**
   * gh-s1-words (glitch hunt 12-07, E10): what the request asks — its question and its own files (the mockup the office sent), drawn
   * above the lines; before, the window drew only each line's newest page, which can differ from what the yes is recorded against.
   */
  readonly asked?: { readonly question: string; readonly files: readonly { readonly id: string; readonly name: string }[] } | null
  /** The lines' design pages (the Overview's own read). */
  readonly sheets: MockupSheets | null
  /** look: the two answers; change: "What must be different?" is open. */
  readonly step: 'look' | 'change'
  readonly words: string
  readonly name: string
  /** Why nobody can answer here now (a message key). */
  readonly held: string | null
  /** The page's own check or the API's refusal (a message key). */
  readonly problem: string | null
  readonly busy: boolean
}

export interface DesignWindowActions {
  onClose?: () => void
  onRetry?: () => void
  onWords?: (words: string) => void
  onName?: (name: string) => void
  /** "Ask for a change": opens the words, then sends them. */
  onChange?: () => void
  /** "Yes, the design is right". */
  onYes?: () => void
}

/** Why the design cannot be answered here (a message key of portal-orders); null when the person may. */
export function designHeld(page: ApprovalPage | null, facts: { readonly preview: boolean; readonly mayApprove: boolean; readonly offline: boolean }): string | null {
  if (facts.preview) return 'held.preview'
  if (!page) return 'held.reading'
  if (page.request.status !== 'OPEN') return 'designWindow.held.answered'
  if (!facts.mayApprove) return 'designWindow.held.mayApprove'
  if (!page.may.answer) return 'designWindow.held.closed'
  if (facts.offline) return 'held.offline'
  return null
}

/** The page's own check before it sends (a message key); null: it may send. */
export function designWindowProblem(step: DesignWindowModel['step'], decision: 'APPROVED' | 'REFUSED', words: string, name: string, max: number): string | null {
  if (decision === 'REFUSED' && step === 'change' && words.trim() === '') return 'designWindow.problem.what'
  if (words.length > max) return 'reconfirm.problem.long'
  if (name.trim() === '') return 'designWindow.problem.name'
  return null
}

export function DesignWindow({ model, actions }: { model: DesignWindowModel; actions?: DesignWindowActions }): ReactNode {
  const { t } = useOrderWords()
  const held = model.held ? t(model.held) : null
  return (
    <Modal
      open
      sheet
      size="lg"
      width={860 /* P/v2.css:408 `.modal.wide` */}
      onClose={() => actions?.onClose?.()}
      title={t('designWindow.title')}
      closeHeld={model.busy ? t('held.busy') : null}
      footer={
        model.state === 'ready' ? (
          <>
            <Button heldReason={held} disabled={model.busy} onClick={() => actions?.onChange?.()}>
              <MessageSquare size={14} aria-hidden /> {t(model.step === 'change' ? 'designWindow.send' : 'designWindow.change')}
            </Button>
            <Button variant="primary" heldReason={held} disabled={model.busy} onClick={() => actions?.onYes?.()}>
              <Check size={14} aria-hidden /> {t('designWindow.yes')}
            </Button>
          </>
        ) : (
          <Button onClick={() => actions?.onClose?.()}>{t('dialog.close')}</Button>
        )
      }
    >
      <DesignWindowBody model={model} actions={actions} />
    </Modal>
  )
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function DesignWindowBody({ model, actions }: { model: DesignWindowModel; actions?: DesignWindowActions }): ReactNode {
  const { t } = useOrderWords()
  if (model.state === 'loading') return <Skeleton height={160} />
  if (model.state === 'error')
    return (
      <div className="fw-pord-stack">
        <p className="fw-pord-hint">{t('designWindow.failed')}</p>
        {actions?.onRetry ? (
          <Button size="sm" onClick={() => actions.onRetry?.()}>
            {t('designWindow.retry')}
          </Button>
        ) : null}
      </div>
    )
  const nameProblem = model.problem === 'designWindow.problem.name' || model.problem === 'reconfirm.problem.name'
  const wordsProblem = model.problem === 'designWindow.problem.what' || model.problem === 'reconfirm.problem.long'
  return (
    <div className="fw-pdw">
      <div>
        <div className="fw-pdw-head">{model.head}</div>
        <div className="fw-pord-hint">{t('designWindow.line')}</div>
      </div>
      {model.asked && model.asked.files.length > 0 ? (
        <div>
          <div className="fw-pdw-head">{t('designWindow.asked')}</div>
          {model.asked.question ? <p className="fw-pord-hint">{model.asked.question}</p> : null}
          <div className="fw-pdw-views">
            {model.asked.files.map((file) => {
              const sheet = model.sheets?.get(file.id) ?? null
              return (
                <figure key={file.id} className="fw-pdw-view">
                  <span className="fw-pdw-page">
                    <MockSheet src={sheet && sheet !== 'failed' ? sheet.src : null} width={sheet && sheet !== 'failed' ? sheet.width : 297} height={sheet && sheet !== 'failed' ? sheet.height : 210} waiting={sheet === 'failed' ? t('look.mock.failed') : t('look.mock.drawing')} alt={file.name} />
                  </span>
                  <figcaption>{file.name}</figcaption>
                </figure>
              )
            })}
          </div>
          <div className="fw-pord-hint">{t('designWindow.linesBelow')}</div>
        </div>
      ) : null}
      <div className="fw-pdw-views">
        {model.lines.map((line) => {
          const name = lineName(line, t)
          return (
            <figure key={line.id} className="fw-pdw-view">
              <span className="fw-pdw-page">
                <LinePage line={line} sheets={model.sheets} name={name} />
              </span>
              <figcaption>{name}</figcaption>
            </figure>
          )
        })}
      </div>
      {model.step === 'change' ? (
        <Field label={t('designWindow.what')} required error={wordsProblem ? t(model.problem!) : undefined}>
          <Textarea value={model.words} rows={3} autoFocus onChange={(event) => actions?.onWords?.(event.target.value)} />
        </Field>
      ) : null}
      <Field label={t('designWindow.name')} hint={t('designWindow.sign')} required error={nameProblem ? t(model.problem!) : undefined}>
        <Input value={model.name} autoComplete="name" onChange={(event) => actions?.onName?.(event.target.value)} />
      </Field>
      {model.problem && !nameProblem && !wordsProblem ? (
        <p className="fw-pdw-problem" role="alert">
          {t(model.problem)}
        </p>
      ) : null}
    </div>
  )
}
