'use client'

/**
 * One tile that takes photos: on a phone it opens the camera, on a computer a file or the camera of the computer. A photo is made
 * smaller before it leaves (a phone makes 6 MB of one), and it stands in the return at once.
 */
import { useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { addPhoto } from '../_lib/api'
import s from './parts.module.css'

const LONGEST = 1600, MOST = 10
async function smaller(file: File): Promise<File> {
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height))
    if (scale === 1 && file.size < 1_500_000) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale)
    canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85))
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
  } catch { return file }
}

export function PhotoTaker({ returnId, itemId, count, label = 'Photo', held, onAdded, onFail }: { returnId: string; itemId: string; count: number; label?: string; held?: string | null; onAdded: (urls: string[]) => void; onFail: (words: string) => void }) {
  const field = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const take = () => {
    // A field that stands only for the time of the choice: nothing to tab over.
    const input = document.createElement('input')
    field.current = input
    input.type = 'file'
    input.accept = 'image/*'
    input.setAttribute('capture', 'environment')
    input.multiple = true
    input.onchange = () => void send([...(input.files ?? [])])
    input.click()
  }
  const send = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    let left = MOST - count
    for (const file of files) {
      if (left <= 0) { onFail(`${MOST} photos at most for one piece.`); break }
      const answer = await addPhoto(returnId, itemId, await smaller(file))
      if (!answer.data) { onFail(`The photo was not saved. ${answer.error}`); break }
      left -= 1
      onAdded(answer.data.photoUrls ?? [answer.data.url])
    }
    setBusy(false)
  }
  return <Button variant="quiet" className={s.taker} heldReason={held ?? (busy ? 'The photo is on its way…' : count >= MOST ? `${MOST} photos at most for one piece.` : null)} onClick={take}><Camera size={16} aria-hidden />{busy ? 'Saving…' : label}</Button>
}
