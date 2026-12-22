'use client'

import { useEffect, useState } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import type { ApiClient } from '../../../lib/api/client'
import { DESIGNER_CONTACT_NS } from '../../../lib/designer-contact/model'
import { filePictureOf, openStoredFile, type FilePicture } from '../../../lib/pdf/file-picture'
import { DesignLookWindow } from './view/DesignLookWindow'

export interface DesignLookProps {
  readonly api: ApiClient
  readonly open: boolean
  /** The file the customer is asked about. */
  readonly fileId: string | null
  readonly customer: string
  readonly order: string
  readonly busy: boolean
  readonly problem?: string | null
  /** The customer has an older design to answer: this one takes its place, with the same press. */
  readonly replaces?: boolean
  readonly onSend: () => void
  readonly onClose: () => void
}

const WORDS: readonly string[] = [DESIGNER_CONTACT_NS]

/** The look before a design goes to the customer (./view/DesignLookWindow.tsx), with the file read as it opens: its picture and its name. */
export function DesignLook({ api, open, fileId, customer, order, busy, problem = null, replaces = false, onSend, onClose }: DesignLookProps) {
  const [read, setRead] = useState<FilePicture | { readonly fileId: string; readonly failed: true } | null>(null)
  /** A file without a picture here was opened: it is seen. */
  const [opened, setOpened] = useState<string | null>(null)
  useEffect(() => {
    if (!open || !fileId) return
    let gone = false
    setRead(null)
    setOpened(null)
    filePictureOf(api, fileId)
      .then((picture) => !gone && setRead(picture))
      .catch(() => !gone && setRead({ fileId, failed: true }))
    return () => {
      gone = true
    }
  }, [api, open, fileId])
  if (!open) return null
  const design = fileId === null ? ('none' as const) : read?.fileId !== fileId ? ('reading' as const) : 'failed' in read ? ('failed' as const) : { name: read.name, src: read.src, pages: read.pages, seen: read.src !== null || opened === fileId }
  return (
    <WithMessages namespaces={WORDS}>
      <DesignLookWindow
        model={{ open, customer, order, design, busy, problem, replaces }}
        onSend={onSend}
        onClose={onClose}
        onOpenFile={() => {
          if (!fileId) return
          openStoredFile(api, fileId)
            .then(() => setOpened(fileId))
            .catch(() => setRead({ fileId, failed: true }))
        }}
      />
    </WithMessages>
  )
}
