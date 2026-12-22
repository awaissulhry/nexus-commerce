'use client'

import { Camera, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { DELIVERY_LIMITS } from '@nexus/factory-domain/inventory/deliveries/came'
import { useStockWords } from '../../words'

const PICTURES = 'image/jpeg,image/png,image/webp,image/heic'

/** Take or pick a photo: on a phone the camera opens. The photos wait here until the press; they go up after it. View only. */
export function PhotoPick({ photos, label, onChange }: { readonly photos: readonly File[]; readonly label: string; readonly onChange: (photos: readonly File[]) => void }) {
  const t = useStockWords()
  const full = photos.length >= DELIVERY_LIMITS.photos
  return (
    <span className="fw-sn-photos">
      {photos.map((photo, index) => (
        <span key={`${photo.name}-${index}`} className="fw-sn-photo">
          {photo.name}
          <Button size="sm" variant="quiet" aria-label={t('photo.remove', { name: photo.name })} onClick={() => onChange(photos.filter((_, at) => at !== index))}>
            <X size={12} aria-hidden />
          </Button>
        </span>
      ))}
      {full ? null : (
        <label className="fw-sn-file">
          <Camera size={14} aria-hidden /> {t(photos.length === 0 ? 'photo.add' : 'photo.another')}
          <input
            type="file"
            accept={PICTURES}
            capture="environment"
            multiple
            aria-label={label}
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])]
              event.target.value = ''
              onChange([...photos, ...picked].slice(0, DELIVERY_LIMITS.photos))
            }}
          />
        </label>
      )}
    </span>
  )
}
