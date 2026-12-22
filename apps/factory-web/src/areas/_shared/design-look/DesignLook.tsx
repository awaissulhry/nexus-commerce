'use client'

import { useEffect, useState } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import { downloadLink } from '../../../record-panels/api'
import type { ApiClient } from '../../../lib/api/client'
import { browserAddress } from '../../../lib/api/browser-address'
import { DESIGNER_CONTACT_NS } from '../../../lib/designer-contact/model'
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
  readonly onSend: () => void
  readonly onClose: () => void
}

const WORDS: readonly string[] = [DESIGNER_CONTACT_NS]

/** The look before a design goes to the customer (./view/DesignLookWindow.tsx), with the file read as it opens. */
export function DesignLook({ api, open, fileId, customer, order, busy, problem = null, onSend, onClose }: DesignLookProps) {
  const [read, setRead] = useState<{ readonly fileId: string; readonly src: string | null } | null>(null)
  useEffect(() => {
    if (!open || !fileId) return
    let gone = false
    setRead(null)
    downloadLink(api, fileId)
      .then((answer) => !gone && setRead({ fileId, src: browserAddress(answer.download.url) }))
      .catch(() => !gone && setRead({ fileId, src: null }))
    return () => {
      gone = true
    }
  }, [api, open, fileId])
  if (!open) return null
  const src = fileId === null ? null : read?.fileId === fileId ? read.src : undefined
  return (
    <WithMessages namespaces={WORDS}>
      <DesignLookWindow model={{ open, customer, order, src, busy, problem }} onSend={onSend} onClose={onClose} />
    </WithMessages>
  )
}
