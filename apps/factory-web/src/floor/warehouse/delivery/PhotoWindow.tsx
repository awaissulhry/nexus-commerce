'use client'

import { PhotoCapture } from '@nexus/ui/components/PhotoCapture/index'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useFloorWindowLabels } from '../../basket/parts'
import { useFloorPhotoWords } from '../../basket/photo/words'
import '../../basket/help/help2.css'

/** One photo of a delivery: the camera is on at once (gloves: no press to start it), nothing is drawn on the picture. */
export function PhotoWindow({ open, title, onPhoto, onClose }: { readonly open: boolean; readonly title: string; readonly onPhoto: (photo: Blob) => void; readonly onClose: () => void }) {
  const words = useFloorPhotoWords()
  const labels = useFloorWindowLabels()
  return (
    <Modal open={open} onClose={onClose} title={title} size="md" sheet className="fw-floor-dialog" labels={labels}>
      {open ? (
        <div className="fw-h2-window">
          <PhotoCapture label={title} words={words} facesHint autoStart markup={false} onCapture={(taken) => onPhoto(taken.photo)} onCancel={onClose} />
        </div>
      ) : null}
    </Modal>
  )
}
