'use client'

import { Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { StyleView } from '../../api'
import { revisionLinesOfStyle } from '../../versions/model'
import { AsksSection } from '../../versions/view/AsksSection'
import { RevisionsSection, VersionsAnswer } from '../../versions/view/VersionsFace'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { useProductWords } from '../product-words'

/**
 * owb-pd4 step 4.2 (design § 5q "Who": sales reads Overview, Sizes, Compliance, Versions & changes; the designer Compliance too) — the
 * two tabs a reader gets without their usual right, in the section kit:
 *   HeldCompliance   a reader without the tab's right (compliance.certificates.view or product.compliance.view: the designer; Sales
 *                    reads it with product.compliance.view since owb-b-f1d): the tab says so, in words, instead of an empty page or an error.
 *   RevisionsOnly    Versions & changes without the BOM's right (sales; owr-s4-8, walk 66): the design's face — the answer line, the
 *                    revisions from the product's own read ("You" / "A colleague", the day, the flag), "Changes asked" with "Ask for the
 *                    change"; comparing revisions and their drift stay with the BOM's right (the tab's closed "More").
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

export function RevisionsOnly({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const me = model.asks?.me ?? model.personId ?? ''
  return (
    <div className="fw-pt fw-pd-vr">
      <VersionsAnswer style={style} />
      <RevisionsSection lines={{ status: 'ready', value: revisionLinesOfStyle(style.revisions, me) }} />
      <AsksSection model={model.asks} actions={actions?.asks} />
    </div>
  )
}
