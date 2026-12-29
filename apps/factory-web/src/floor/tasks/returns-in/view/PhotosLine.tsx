'use client'

import { useT } from '../../../../lib/i18n/provider'
import { WaitCard } from '../../../frame/view/WaitCard'
import type { PhotosHere } from '../waiting-photos'

/** On every page but its own: photos of a return that are not at the office yet, or never will be. One tap opens the page. View only. */
export function PhotosLine({ photos, onOpen }: { readonly photos: PhotosHere; readonly onOpen: () => void }) {
  const t = useT('floor-returns-in')
  const never = photos.open + photos.other
  if (photos.waiting + never === 0) return null
  const no = photos.waiting === 0
  return <WaitCard no={no} title={t(no ? 'photo.line.no' : 'photo.line.waits', { count: no ? never : photos.waiting })} text={no ? t('photo.line.noText') : t('photo.line.text', { count: photos.waiting })} open={t('photo.line.open')} onOpen={onOpen} />
}
