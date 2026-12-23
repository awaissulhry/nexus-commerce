'use client'

import { useEffect, useState } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import type { ApiClient } from '../../../lib/api/client'
import { DESIGNER_CONTACT_NS } from '../../../lib/designer-contact/model'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale } from '../../../lib/i18n/provider'
import { filePictureOf, openStoredFile, type FilePicture } from '../../../lib/pdf/file-picture'
import { DesignLookWindow } from './view/DesignLookWindow'

export interface DesignLookProps {
  readonly api: ApiClient
  readonly open: boolean
  /** The file the customer is asked about. */
  readonly fileId: string | null
  /** The other designs that go with it, each with its own picture in the window. */
  readonly others?: readonly string[]
  /** Designs of the order that one question cannot hold beside these: said, never left out in silence. */
  readonly leftOut?: number
  /** The day the customer said yes to a design of this order already: this question asks about it again. */
  readonly saidYesOn?: string | null
  /** The customer said no to exactly this design, at this moment, and nothing newer is there. */
  readonly saidNoAt?: string | null
  readonly customer: string
  readonly order: string
  readonly busy: boolean
  readonly problem?: string | null
  /** The customer has an older design to answer: this one takes its place, with the same press. */
  readonly replaces?: boolean
  readonly onSend: () => void
  readonly onClose: () => void
}

type Read = FilePicture | 'failed'
const WORDS: readonly string[] = [DESIGNER_CONTACT_NS]
const NONE: readonly string[] = []
const fileOf = (id: string, read: FilePicture, opened: ReadonlySet<string>) => ({ id, name: read.name, src: read.src, pages: read.pages, seen: read.src !== null || opened.has(id) })

/** The look before a design goes to the customer (./view/DesignLookWindow.tsx), with the file read as it opens: its picture and its name. */
export function DesignLook({ api, open, fileId, others = NONE, leftOut = 0, saidYesOn = null, saidNoAt = null, customer, order, busy, problem = null, replaces = false, onSend, onClose }: DesignLookProps) {
  const locale = useLocale()
  const [reads, setReads] = useState<ReadonlyMap<string, Read>>(new Map())
  /** The files without a picture here that were opened: they are seen. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const wanted = fileId === null ? NONE : [fileId, ...others.filter((id) => id !== fileId)]
  const key = wanted.join(',')
  useEffect(() => {
    if (!open || key === '') return
    let gone = false
    setReads(new Map())
    setOpened(new Set())
    const keep = (id: string, read: Read) => !gone && setReads((now) => new Map(now).set(id, read))
    for (const id of key.split(',')) filePictureOf(api, id).then((picture) => keep(id, picture), () => keep(id, 'failed'))
    return () => {
      gone = true
    }
  }, [api, open, key])
  if (!open) return null
  const design = wanted.length === 0 ? ('none' as const) : wanted.some((id) => reads.get(id) === 'failed') ? ('failed' as const) : wanted.some((id) => !reads.has(id)) ? ('reading' as const) : { files: wanted.map((id) => fileOf(id, reads.get(id) as FilePicture, opened)) }
  return (
    <WithMessages namespaces={WORDS}>
      <DesignLookWindow
        model={{ open, customer, order, design, busy, problem, replaces, leftOut, saidYesOn, saidNoOn: saidNoAt ? formatDate(saidNoAt, { locale }) : null }}
        onSend={onSend}
        onClose={onClose}
        onOpenFile={(id) =>
          void openStoredFile(api, id).then(
            () => setOpened((now) => new Set(now).add(id)),
            () => setReads((now) => new Map(now).set(id, 'failed')),
          )
        }
      />
    </WithMessages>
  )
}
