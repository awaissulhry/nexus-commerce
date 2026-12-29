'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Download, Eye } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { PdfViewer } from '@nexus/ui/components/PdfViewer/index'
import { pdfViewerLabels } from '../../pdf/labels'
import { FileRow, Lightbox, Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { StoreThumbnail } from '../../store-address/StoreThumbnail'
import { FILES_CELL_NS, fileSignOf, type CellFile } from '../model'
import { signIconOf } from './FilesCell'
import type { FilesDoor } from './FilesWindow'
import '../files-cell.css'

/** A record's files on its page, to look at: a small picture, where each belongs, Look (big, on the page) and Download. Nothing is changed here. */
export function FilesList({ files, door, label }: { readonly files: readonly (CellFile & { readonly where?: string | null })[]; readonly door: Pick<FilesDoor, 'onView' | 'onDownload'>; readonly label: string }): ReactElement {
  const shell = useT('shell')
  const t = useT(FILES_CELL_NS)
  const [big, setBig] = useState<(CellFile & { readonly url: string }) | null>(null)
  const [unread, setUnread] = useState<string | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  const shown = big?.url ?? null
  useEffect(() => (shown ? () => URL.revokeObjectURL(shown) : undefined), [shown])
  const failed = (file: CellFile) => () => open.current && setUnread(t('file.openFailed', { name: file.name ?? '' }))
  const view = (file: CellFile) => {
    setUnread(null)
    Promise.resolve(door.onView?.(file))
      .then((url) => (url ? (open.current ? setBig({ ...file, url }) : URL.revokeObjectURL(url)) : undefined))
      .catch(failed(file))
  }
  const download = (file: CellFile) => {
    setUnread(null)
    Promise.resolve(door.onDownload?.(file)).catch(failed(file))
  }
  return (
    <>
      {unread ? <Banner tone="danger" title={unread} /> : null}
      <ul className="fw-fw-list" aria-label={label}>
        {files.map((file) => {
          const ready = file.status === 'AVAILABLE'
          const sign = fileSignOf(file)
          return (
            <li key={file.id} className="fw-fw-pictured">
              <StoreThumbnail src={file.thumbUrl ?? null} alt="" icon={signIconOf(file)} />
              <FileRow
                name={file.name ?? t('window.measures')}
                size={file.sizeBytes}
                status={ready ? [file.where, file.personal ? t('window.measures') : null].filter(Boolean).join(' · ') || undefined : t('file.scanning')}
                // A name the reader may not read is a file they may not open.
                actions={
                  !ready || file.name === null
                    ? []
                    : [
                        ...(door.onView && (sign === 'picture' || sign === 'pdf')
                          ? [
                              <Button key="view" size="sm" variant="secondary" onClick={() => view(file)} aria-label={t('file.viewNamed', { name: file.name })}>
                                <Eye size={14} aria-hidden />
                                {t('file.view')}
                              </Button>,
                            ]
                          : []),
                        ...(door.onDownload
                          ? [
                              <Button key="download" size="sm" variant="ghost" onClick={() => download(file)} aria-label={t('file.downloadNamed', { name: file.name })}>
                                <Download size={14} aria-hidden />
                                {t('file.download')}
                              </Button>,
                            ]
                          : []),
                      ]
                }
              />
            </li>
          )
        })}
      </ul>
      {big && fileSignOf(big) === 'picture' ? <Lightbox open onClose={() => setBig(null)} items={[{ url: big.url, alt: big.name ?? '' }]} index={0} onIndex={() => undefined} /> : null}
      {big && fileSignOf(big) === 'pdf' ? (
        <Modal open onClose={() => setBig(null)} title={big.name ?? ''} size="xl">
          <PdfViewer labels={pdfViewerLabels(shell)} src={big.url} title={big.name ?? ''} fileName={big.name ?? undefined} />
        </Modal>
      ) : null}
    </>
  )
}
