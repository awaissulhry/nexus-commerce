'use client'

/** Stands once in a page with ticked products: shows "Send only the photos" when a button asks for it (`openPhotosMany`). */
import dynamic from 'next/dynamic'
import { closePhotosMany, usePhotosManyAsk } from './ask'

const PhotosMany = dynamic(() => import('./PhotosMany').then((m) => m.PhotosMany), { ssr: false })

export function PhotosManyHost() {
  const ask = usePhotosManyAsk()
  return ask && <PhotosMany key={ask.ids.join()} ids={ask.ids} onClose={closePhotosMany} />
}
