'use client'

import { useId, useState, type ReactElement } from 'react'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { Banner, Field } from '@nexus/ui/components'
import { FileDropzone, Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { newProductHeld, NEW_PRODUCT_NAME_MAX, PRODUCT_CELL_NS, PRODUCT_TYPES, type NewProduct, type ProductType } from '../model'
import { useKindWord } from './ProductCell'

/**
 * Session 2 PR 2 (N5; design 5 "New product") — New… in the product list: a name and a kind are enough (the factory's kinds); a
 * picture if the person wants one, offered only where the host's route takes it (`pictures`: PR 1's designs route). "Add to the
 * line" hands it to the host, which makes the customer's own design (only this customer and the factory see it) and puts it on the
 * row at once.
 */
export function NewProductWindow({ startName, pictures, busy, refusal, onCancel, onAdd }: { readonly startName: string; readonly pictures: boolean; readonly busy: boolean; readonly refusal: string | null; readonly onCancel: () => void; readonly onAdd: (product: NewProduct) => void }): ReactElement {
  const t = useT(PRODUCT_CELL_NS)
  const kindWord = useKindWord()
  const [name, setName] = useState(startName)
  const [kind, setKind] = useState<ProductType | ''>('')
  const [picture, setPicture] = useState<File | null>(null)
  const [tried, setTried] = useState(false)
  const held = newProductHeld({ name, kind })
  const nameId = useId()
  const kindId = useId()
  const add = () => {
    setTried(true)
    if (held || kind === '') return
    onAdd({ name: name.trim(), kind, ...(picture ? { picture } : {}) })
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
      <div className="fw-pc-new">
        <Field label={t('new.name')} htmlFor={nameId} error={tried && held === 'new.needName' ? t(held) : tried && held === 'new.tooLong' ? t(held) : undefined}>
          <Input id={nameId} value={name} maxLength={NEW_PRODUCT_NAME_MAX} autoFocus onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={t('new.kind')} htmlFor={kindId} hint={t('new.kindHint', { kinds: PRODUCT_TYPES.map(kindWord).join(' · ') })} error={tried && held === 'new.needKind' ? t(held) : undefined}>
          <Select id={kindId} value={kind} onChange={(event) => setKind(event.target.value as ProductType | '')}>
            <option value="">{t('new.pickKind')}</option>
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {kindWord(type)}
              </option>
            ))}
          </Select>
        </Field>
        {pictures ? (
          <Field label={t('new.picture')}>
            <FileDropzone accept=".png,.jpg,.jpeg,.webp,.heic" multiple={false} maxBytes={15 * 1024 * 1024} onFiles={(files) => setPicture(files[0] ?? null)} hint={picture ? picture.name : undefined} />
          </Field>
        ) : null}
        <p className="fw-pc-quiet">{t('new.enough')}</p>
        {refusal ? <Banner tone="danger" title={refusal} /> : null}
        {tried && held ? (
          <span id={`${nameId}-held`} className="fw-pc-quiet" role="status">
            {t(held)}
          </span>
        ) : null}
      </div>
    </Modal>
  )
}
