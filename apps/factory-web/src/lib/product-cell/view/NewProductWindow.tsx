'use client'

import { useId, useState, type ReactElement } from 'react'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { Banner, Field } from '@nexus/ui/components'
import { FileDropzone, Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { newProductHeld, NEW_PRODUCT_NAME_MAX, PRODUCT_CELL_NS, type NewProduct, type NewProductKind } from '../model'

/**
 * Session 2 PR 2 (N5; design 5 "New product") — New… in the product list: a name and a kind are enough (`kinds`: the factory's own
 * product types, null while they are read); a picture if the person wants one. "Add to the line" hands it to the host, which makes the
 * customer's own design (only this customer and the factory see it) and puts it on the row at once.
 */
export function NewProductWindow({ startName, kinds, busy, refusal, picture: takesPicture = true, onCancel, onAdd }: { readonly startName: string; readonly kinds: readonly NewProductKind[] | null; readonly busy: boolean; readonly refusal: string | null; /** false: no picture can go with it here (a confirmed order: it goes to the files of the line); closed: no file can be sent now, so none is spoken of. */ readonly picture?: boolean | 'closed'; readonly onCancel: () => void; readonly onAdd: (product: NewProduct) => void }): ReactElement {
  const t = useT(PRODUCT_CELL_NS)
  const [name, setName] = useState(startName.slice(0, NEW_PRODUCT_NAME_MAX))
  const [kind, setKind] = useState('')
  const [picture, setPicture] = useState<File | null>(null)
  const [tried, setTried] = useState(false)
  const held = newProductHeld({ name, kindId: kind })
  const nameId = useId()
  const kindId = useId()
  const add = () => {
    setTried(true)
    if (held) return
    onAdd({ name: name.trim(), kindId: kind, ...(picture ? { picture } : {}) })
  }
  return (
    <Modal
      open
      onClose={onCancel}
      title={t('new.title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('new.cancel')}
          </Button>
          <Button variant="primary" onClick={add} disabled={busy} aria-describedby={tried && held ? `${nameId}-held` : undefined}>
            {t('new.add')}
          </Button>
        </>
      }
    >
      <div className="fw-prc-new">
        <Field label={t('new.name')} htmlFor={nameId} error={tried && held === 'new.needName' ? t(held) : tried && held === 'new.tooLong' ? t(held) : undefined}>
          <Input id={nameId} value={name} maxLength={NEW_PRODUCT_NAME_MAX} autoFocus onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={t('new.kind')} htmlFor={kindId} hint={kinds === null ? t('new.kindsLoading') : kinds.length > 0 ? t('new.kindHint', { kinds: kinds.map((entry) => entry.words).join(' · ') }) : t('new.kindsNone')} error={tried && held === 'new.needKind' ? t(held) : undefined}>
          <Select id={kindId} value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">{t('new.pickKind')}</option>
            {(kinds ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.words}
              </option>
            ))}
          </Select>
        </Field>
        {takesPicture === true ? (
          <Field label={t('new.picture')}>
            <FileDropzone accept=".png,.jpg,.jpeg,.webp" multiple={false} maxBytes={15 * 1024 * 1024} onFiles={(files) => setPicture(files[0] ?? null)} hint={picture ? picture.name : undefined} />
          </Field>
        ) : null}
        <p className="fw-prc-quiet">{t(takesPicture === false ? 'new.pictureLater' : 'new.enough')}</p>
        {refusal ? <Banner tone="danger" title={refusal} /> : null}
        {tried && held ? (
          <span id={`${nameId}-held`} className="fw-prc-quiet" role="status">
            {t(held)}
          </span>
        ) : null}
      </div>
    </Modal>
  )
}
