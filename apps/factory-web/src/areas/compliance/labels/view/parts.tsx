'use client'

import { Fragment, type ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { LABEL_PRINT_TONE, labelCanRetry, type LabelPrintState } from '@nexus/ui/components/LabelPreview/index'
import { Button, Pill } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { QualityMessages } from '../../../quality/_shared/parts'
import type { LabelTemplate, Rendered } from '../api'
import { STATUS_TONE } from '../model'
import { paperOf } from '../paper'
import { LabelPaperView } from './LabelPaper'
import { chipClassOf } from '../../../_shared/record-frame/band-chip'
import { Kbd } from '../../../../lib/keys/keys'
import '../labels.css'

/**
 * The parts both Labels & marking screens draw (the list and the label record, SCR-053): the screen's words with the
 * shared quality words, the status pill (a word with every colour), the label sheet to scale (./LabelPaper), with
 * the CE mark, the EN 17092 pictogram and the care symbols drawn as STAND-INS (words in a dashed box, never the
 * artwork: the real artwork is an outside item for the Owner) — and the keys dialog. Nothing here fetches.
 */

export function LabelsMessages({ children }: { children?: ReactNode }) {
  // B-W2b-270: the W2b words (compliance-labels-depth) beside W1's.
  return <QualityMessages namespaces={['labels', 'compliance-labels-depth']}>{children}</QualityMessages>
}

// owr-b-6b (D12): `flag` draws the part as a record band's chip (band-chip.ts: the design's flag, outlined in its own tone); off by default.
export function StatusPill({ status, flag = false }: { status: LabelTemplate['status']; flag?: boolean }) {
  const t = useT('labels')
  return (
    <Pill tone={STATUS_TONE[status]} dot className={flag ? chipClassOf(STATUS_TONE[status]) : undefined}>
      {t(`status.${status}`)}
    </Pill>
  )
}

/**
 * The label sheet: the rendered label to scale and whole, with the measures of the print (../paper), the stand-ins named above it, and, for a
 * test print, the job's state with Retry. What says that it is no label for garments stands above the paper: on the print it is a band across it.
 */
export function LabelSheet({ label, widthMm, heightMm, test, print, onRetry, retryHeld }: { label: Rendered; widthMm: number; heightMm: number; test?: boolean; print?: LabelPrintState; onRetry?: () => void; retryHeld?: string | null }) {
  const t = useT('labels')
  const d = useT('compliance-labels-depth')
  const paper = paperOf(label, widthMm, heightMm, {
    ce: t('sheet.ce'),
    pictogram: (standard, ppeClass) => t('sheet.pictogram', { standard: standard || '—', class: ppeClass || '—' }),
    care: (words) => t('sheet.care', { words }),
    qr: (address) => (address === null ? d('sheet.qrAtPrint') : d('sheet.qr', { value: address })),
  })
  const bands = [...(test ? [t('sheet.test')] : []), ...label.banner]
  return (
    <div className="fw-lb-sheet">
      {paper.marks.length > 0 && <Banner tone="warning" title={t('sheet.standInsTitle')}>{t('sheet.standInsBody')}</Banner>}
      <div className="fw-lb-sheet-paper">
        {bands.length > 0 ? (
          <p className="fw-lb-bands">
            {bands.map((band) => (
              <span key={band}>{band}</span>
            ))}
          </p>
        ) : null}
        <LabelPaperView paper={paper} name={t('sheet.name', { code: label.template.code, revision: label.template.revision })} />
      </div>
      {paper.side === null ? null : <Banner tone="danger" title={t('sheet.side')} />}
      {paper.end === null ? null : <p className="fw-q-hint">{t('sheet.end')}</p>}
      {print ? (
        <div className="fw-lb-fit" role="status">
          <Pill tone={LABEL_PRINT_TONE[print.status]} dot>
            {print.label}
          </Pill>
          {print.detail ? <span className="fw-q-hint">{print.detail}</span> : null}
          {onRetry && labelCanRetry(print) ? (
            <Button size="sm" variant="primary" heldReason={retryHeld ?? null} onClick={onRetry}>
              {t('test.retry')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className="fw-q-hint">{t('sheet.textSize')}</p>
    </div>
  )
}

/** The page's keys in a dialog (`?`, and the keys panel's "All shortcuts"). */
export function ShortcutsDialog({ open, keys, onClose }: { open: boolean; keys: ReadonlyArray<{ keys: readonly string[]; does: string }>; onClose?: () => void }) {
  const t = useT('labels')
  const q = useT('quality')
  return (
    <Modal open={open} onClose={() => onClose?.()} title={t('keys.title')} size="sm" footer={<Button onClick={() => onClose?.()}>{q('common.close')}</Button>}>
      <dl className="fw-lb-keymap">
        {keys.map((entry) => (
          <Fragment key={entry.does}>
            <dt>
              {entry.keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dt>
            <dd>{entry.does}</dd>
          </Fragment>
        ))}
      </dl>
    </Modal>
  )
}

/** A key's words: a `lists` message key (the frame's keys), else the screen's own words. */
export function useListWords() {
  const t = useT('lists')
  return (does: string) => {
    const text = t(does)
    return text === does ? does : text
  }
}
