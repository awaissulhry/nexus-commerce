'use client'

import type { ReactNode } from 'react'
import { Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { StyleView } from '../../api'
import { revisionLinesOfStyle, type RevisionLine } from '../../versions/model'
import { AsksSection } from '../../versions/view/AsksSection'
import { peopleOf } from '../../versions/history-model'
import { HistorySection } from '../../versions/view/HistorySection'
import { RevisionsSection, VersionsAnswer } from '../../versions/view/VersionsFace'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { useProductWords } from '../product-words'

/**
 * owb-pd4 step 4.2 (design § 5q "Who": sales reads Overview, Sizes, Compliance, Versions & changes; the designer Compliance too) — the
 * two tabs a reader gets without their usual right, in the section kit:
 *   HeldCompliance   a reader without the tab's right (compliance.certificates.view or product.compliance.view: the designer; Sales
 *                    reads it with product.compliance.view since owb-b-f1d): the tab says so, in words, instead of an empty page or an error.
 *   RevisionsOnly    Versions & changes without the BOM's right (sales; owr-s4-8, walk 66): the design's face — the answer line, the
 *                    revisions from the product's own read (the person's name from the product history's people, else "You" / "A
 *                    colleague"; the day "17/10", the flag), "Changes asked" with "Ask for the change", "What changed" (owr-s4-14b);
 *                    comparing revisions and their drift stay with the BOM's right (the tab's closed "More").
 */
export function HeldCompliance() {
  const { t } = useProductWords()
  return (
    <div className="fw-pt">
      <Section id="compliance-held" title={t('held.compliance.title')} answer={t('held.compliance.answer')} info={<p>{t('held.compliance.info')}</p>}>
        <Quiet>{t('held.compliance.body')}</Quiet>
      </Section>
    </div>
  )
}

export function RevisionsOnly({ style, model, actions, again }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions; again?: (version: RevisionLine) => ReactNode }) {
  const me = model.asks?.me ?? model.personId ?? ''
  return (
    <div className="fw-pt fw-pd-vr">
      <VersionsAnswer style={style} />
      {/* owr-s4-14b (SP-23): the revision rows by name where the office reads names (the product history's people). */}
      <RevisionsSection lines={{ status: 'ready', value: revisionLinesOfStyle(style.revisions, me, peopleOf(model.history?.part)) }} again={again} />
      <AsksSection model={model.asks} actions={actions?.asks} />
      {/* owr-s4-14b item 14 (SP-23; prod.js:110 — the office's Versions & changes ends with "What changed", sales too). */}
      <HistorySection model={model.history} actions={actions?.history} />
    </div>
  )
}
