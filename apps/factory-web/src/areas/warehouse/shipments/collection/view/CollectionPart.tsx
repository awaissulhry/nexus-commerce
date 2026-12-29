'use client'

import { useRef, type ReactElement } from 'react'
import { FileText, Paperclip } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { TypedInput } from '../../../../../lib/typed-cell/TypedInput'
import type { CollectionWrite } from '../api'
import { typedWriteOf, type CollectionModel, type CollectionRow } from '../model'

export interface CollectionActions {
  /** A typed part, when it changed (the window's ONE write path; the server keeps the plate in capitals). */
  /** True: saved. */
  readonly onWrite?: (body: CollectionWrite) => Promise<boolean>
  /** The scan or photo of the signed DDT: uploaded as a file of the shipment, then named. */
  readonly onSignedDdt?: (file: File) => void
  /** Open the signed DDT (a presigned link that lives 60 seconds). */
  readonly onOpenDdt?: () => void
}

/** The signed DDT a person attaches: a scan (PDF) or a photo. */
const DDT_TYPES = 'application/pdf,image/jpeg,image/png'

/**
 * owr-s2-collect (no-stops § 1 S4) — inside "How it travels", when the customer's own carrier collects: who collected · the plate ·
 * the signed DDT. A field saves itself when the person leaves it (as the parcels' tracking numbers do, prototype ship.js:129); the
 * DDT is "Attach the signed DDT…", then its name with Open. After the goods left only a part still missing is a field; a part set is
 * its words. A missing part nobody may fill here says why, once.
 */
export function CollectionPart({ model, busy, actions }: { model: CollectionModel; busy: boolean; actions: CollectionActions }): ReactElement {
  const t = useT('shipment-window')
  const picker = useRef<HTMLInputElement | null>(null)
  const label = (row: CollectionRow) => t(`collect.part.${row.part}`)
  return (
    <div className="fw-sw-collect" role="group" aria-label={t('collect.title')}>
      {model.rows.map((row) => {
        if (row.part === 'SIGNATURE') {
          return (
            <div key={row.part} className="fw-sw-field">
              <span className="fw-sw-label">{label(row)}</span>
              <span className="fw-sw-chips">
                {row.value ? (
                  <Button size="sm" variant="secondary" onClick={actions.onOpenDdt} disabled={busy}>
                    <FileText size={14} aria-hidden /> {row.value}
                  </Button>
                ) : !row.edit ? (
                  <span className="fw-sw-muted">{t('collect.none')}</span>
                ) : null}
                {row.edit ? (
                  <>
                    <input
                      ref={picker}
                      type="file"
                      accept={DDT_TYPES}
                      hidden
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0]
                        event.currentTarget.value = ''
                        if (file) actions.onSignedDdt?.(file)
                      }}
                    />
                    <Button size="sm" variant="secondary" onClick={() => picker.current?.click()} disabled={busy}>
                      <Paperclip size={14} aria-hidden /> {t(row.value ? 'collect.replace' : 'collect.attach')}
                    </Button>
                  </>
                ) : null}
              </span>
            </div>
          )
        }
        const part = row.part
        if (!row.edit) {
          return (
            <div key={part} className="fw-sw-field">
              <span className="fw-sw-label">{label(row)}</span>
              <span className={row.value ? undefined : 'fw-sw-muted'}>{row.value ?? t('collect.none')}</span>
            </div>
          )
        }
        return (
          <Field key={part} label={label(row)}>
            <TypedInput
              of={part}
              size="sm"
              fieldClassName={part === 'PLATE' ? 'fw-sw-inp fw-sw-plate' : 'fw-sw-inp'}
              says={row.value ?? ''}
              maxLength={part === 'PLATE' ? 20 : 200}
              autoComplete="off"
              disabled={busy}
              what={label(row)}
              placeholder={t(`collect.placeholder.${part}`)}
              onWrite={async (text) => {
                const body = typedWriteOf(part, text, row.value)
                return !body || ((await actions.onWrite?.(body)) ?? true)
              }}
            />
          </Field>
        )
      })}
      {model.missing.length > 0 ? (
        <p className="fw-sw-small" role="note">
          {t('collect.missing', { parts: model.missing.map((part) => t(`collect.missingPart.${part}`)).join(', ') })}
          {model.held ? ` ${t(`collect.held.${model.held}`)}` : ''}
        </p>
      ) : null}
    </div>
  )
}
