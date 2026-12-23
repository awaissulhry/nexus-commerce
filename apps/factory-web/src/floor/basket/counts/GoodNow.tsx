'use client'

import { Check } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useFloorWindowLabels } from '../parts'

/** Before "All good" of a basket whose call "a piece is bad" is still open: asked once, so that a bad garment does not go on by a quick press. */
export function GoodNow({ code, busy, onYes, onNo }: { readonly code: string; readonly busy: boolean; readonly onYes: () => void; readonly onNo: () => void }) {
  const t = useT('floor-counts')
  const labels = useFloorWindowLabels()
  return (
    <Modal
      open
      onClose={onNo}
      title={t('goodNow.title')}
      size="md"
      sheet
      className="fw-floor-dialog"
      labels={labels}
      footer={
        <>
          <FloorButton size="lg" variant="secondary" onClick={onNo}>
            {t('goodNow.no')}
          </FloorButton>
          <FloorButton size="lg" variant="primary" icon={<Check />} heldReason={busy ? t('sending') : null} onClick={onYes}>
            {t('goodNow.yes')}
          </FloorButton>
        </>
      }
    >
      <p className="fw-cnt-sub">{code}</p>
      <p className="fw-floor-dialog-line">{t('goodNow.body')}</p>
    </Modal>
  )
}
