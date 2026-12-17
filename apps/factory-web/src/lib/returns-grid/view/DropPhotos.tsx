'use client'

import { useState, type DragEvent, type ReactElement, type ReactNode } from 'react'

/** s4 (N29 · N30) — a row's Photos cell takes photos dropped on it while it is `free`: the sheet's rows and the new window's. */
export function DropPhotos({ free, onFiles, children }: { readonly free: boolean; readonly onFiles: (files: File[]) => void; readonly children: ReactNode }): ReactElement {
  const [over, setOver] = useState(false)
  const holdsFiles = (event: DragEvent) => free && Array.from(event.dataTransfer.types).includes('Files')
  return (
    <span
      className={over ? 'fw-rgr-new-photos is-drop' : 'fw-rgr-new-photos'}
      onDragOver={(event) => {
        if (!holdsFiles(event)) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        if (!holdsFiles(event) || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        onFiles(Array.from(event.dataTransfer.files))
      }}
    >
      {children}
    </span>
  )
}
