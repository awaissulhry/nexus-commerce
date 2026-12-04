'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, RadioCard, Select, Spinner } from '@nexus/ui/primitives'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import type { StyleDetail } from '../../../../quotes/api'
import type { LinesTabActions } from '../../lines-tab-model'
import { rowName } from './StyleTable'
import type { StyleCardModel } from '../../lines-table'

/**
 * F-OL-04 (Order LINES lane; preview frame E8) — "+ Add a colour" of one card: a colour of the style not on the order yet, and "Copy the
 * sizes of: {colour}" (any colour row of the card; nothing: an empty row). The row lands at the end of the card, its first box focused.
 */
export function AddColourDialog({ card, style, actions }: { card: StyleCardModel; style: StyleDetail | null | undefined; actions?: LinesTabActions }) {
  const t = useT('orders')
  const [colourwayId, setColourwayId] = useState<string | null>(null)
  const [copyFrom, setCopyFrom] = useState('')
  const taken = new Set(card.rows.map((row) => (row.kind === 'line' ? row.line.colourwayId : row.row.colourwayId)))
  const free = (style?.colourways ?? []).filter((colourway) => colourway.status === 'ACTIVE' && !taken.has(colourway.id))
  const held = !style ? t('editor.styleReading') : !colourwayId ? t('lines.addColourPick') : null
  return (
    <Modal
      open
      onClose={() => actions?.onAddColourOpen?.(null)}
      title={t('lines.addColourTitle', { style: card.code })}
      size="sm"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onAddColourOpen?.(null)}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={() => colourwayId && actions?.onAddColour?.(card.styleId, colourwayId, copyFrom || null)}>
            <Plus size={14} aria-hidden /> {t('lines.addColourGo')}
          </Button>
        </>
      }
    >
      <div className="fw-so-dialog">
        {style === undefined ? (
          <p className="fw-so-hint" role="status">
            <Spinner size={12} /> {t('editor.styleReading')}
          </p>
        ) : style === null ? (
          <Banner tone="warning" title={t('editor.styleUnread')} />
        ) : free.length === 0 ? (
          <p className="fw-so-hint">{t('lines.addColourNone')}</p>
        ) : (
          <>
            <fieldset className="fw-so-choices">
              <legend className="fw-so-legend">{t('lines.col.colour')}</legend>
              {free.map((colourway) => (
                <RadioCard key={colourway.id} variant="row" name={`fw-lt-colour-${card.styleId}`} value={colourway.id} checked={colourwayId === colourway.id} selected={colourwayId === colourway.id} onChange={() => setColourwayId(colourway.id)} title={`${colourway.code} · ${colourway.name}`} />
              ))}
            </fieldset>
            <Field label={t('lines.addColourCopy')}>
              <Select value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)}>
                <option value="">{t('lines.addColourEmpty')}</option>
                {card.rows
                  .filter((row) => !(row.kind === 'line' && (row.removed || row.line.kind !== 'SIZE_GRID')))
                  .map((row) => (
                    <option key={row.key} value={row.key}>
                      {rowName(row)}
                    </option>
                  ))}
              </Select>
            </Field>
          </>
        )}
      </div>
    </Modal>
  )
}
