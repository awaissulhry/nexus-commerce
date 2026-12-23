'use client'

import Link from 'next/link'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeSession } from '../../../../lib/session/context'
import { labelsHref } from '../../../../record-panels/standard-label/model'
import { StandardLabelAct } from '../../../../record-panels/standard-label/StandardLabelAct'
import { NEW_NS } from './model'

/**
 * The garment label of a product that has none: one press makes the standard one from the product's own facts, also when its version is in
 * use already (a version in use is frozen, so the label is the product's own). By hand: the labels' own page, with this product chosen.
 */
export function LabelWindow({ styleId, onClose, onMade }: { readonly styleId: string; readonly onClose: () => void; readonly onMade: () => void }) {
  const t = useT(NEW_NS)
  const session = useOfficeSession()
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={t('label.title')}
      footer={
        <>
          <Button onClick={onClose}>{t('label.close')}</Button>
          <Button asChild>
            <Link href={labelsHref(companyPrefix(session.company?.code ?? ''), styleId)}>{t('label.byHand')}</Link>
          </Button>
        </>
      }
    >
      <p>{t('label.line')}</p>
      <StandardLabelAct styleId={styleId} onMade={onMade} />
    </Modal>
  )
}
