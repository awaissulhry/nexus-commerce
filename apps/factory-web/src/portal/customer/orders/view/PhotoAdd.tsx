'use client'

import { useRef } from 'react'
import { Camera, Image as ImageIcon, RotateCw, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { HeldFile } from '../../../../lib/request-compose/files'
import { COMPOSE_NS } from '../../../../lib/request-compose/model'
import { usePageWords } from '../page-words'
import './photo-add.css'

/**
 * Photos of what is wrong, in the window that tells it: one button (a phone offers its camera) and the photos chosen, each with its way out.
 * One that is not taken says why in its row. Draws; the container sends.
 */
export interface PhotoAddModel {
  readonly held: readonly HeldFile[]
  readonly leftOut: number
  /** Uploads from outside are closed: the server's own words, or `true` for the same sentence from our own list. */
  readonly closed: string | true | null
  /** Why none can be added now (a preview, no connection, sending), in words; null: they can. */
  readonly heldReason: string | null
}

/** The one sentence where a photo or a file could be added, while none can come from outside. */
export function FilesClosed() {
  const tc = useT(COMPOSE_NS)
  return <p className="fw-pphotos-closed">{tc('files.closed')}</p>
}

export function PhotoAdd({ model, onAdd, onRemove, onRetry }: { readonly model: PhotoAddModel; readonly onAdd?: (files: File[]) => void; readonly onRemove?: (key: string) => void; readonly onRetry?: () => void }) {
  const t = usePageWords()
  const tc = useT(COMPOSE_NS)
  const input = useRef<HTMLInputElement>(null)
  if (model.closed !== null) return model.closed === true ? <FilesClosed /> : <p className="fw-pphotos-closed">{model.closed}</p>
  const failed = model.held.some((file) => file.state === 'failed')
  return (
    <div className="fw-pphotos">
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t('photos.add')}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = ''
          if (files.length > 0) onAdd?.(files)
        }}
      />
      <Button heldReason={model.heldReason} onClick={() => input.current?.click()}>
        <Camera size={16} aria-hidden /> {t('photos.add')}
      </Button>
      {model.held.length > 0 ? (
        <ul className="fw-pphotos-list" aria-label={t('photos.label')}>
          {model.held.map((file) => {
            const why = file.problem ? tc(file.problem.key, file.problem.params) : file.state === 'failed' ? (file.failure ?? tc('files.state.failed')) : null
            return (
              <li key={file.key} className={why ? 'is-bad' : undefined}>
                {file.state === 'uploading' ? <Spinner size={16} /> : <ImageIcon size={16} aria-hidden />}
                <span>
                  {file.name}
                  {why ? <small>{why}</small> : file.state === 'scanning' ? <small>{t('photos.checking')}</small> : null}
                </span>
                <Button size="sm" variant="quiet" aria-label={tc('files.remove', { name: file.name })} heldReason={file.state === 'uploading' ? tc('files.state.uploading') : null} onClick={() => onRemove?.(file.key)}>
                  <X size={16} aria-hidden />
                </Button>
              </li>
            )
          })}
        </ul>
      ) : null}
      {failed && onRetry ? (
        <Button size="sm" onClick={onRetry}>
          <RotateCw size={14} aria-hidden /> {t('photos.again')}
        </Button>
      ) : null}
      {model.leftOut > 0 ? <Banner tone="warning" title={tc('files.leftOut', { count: model.leftOut })} /> : null}
    </div>
  )
}
