'use client'

import { useState, type ReactElement } from 'react'
import { Plus } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { PreferencesModal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { LINES_GRID_NS, type GridOwnWords, type LinesGridColumn } from '../model'
import { labelOf, layoutOfPreferences, preferenceColumnsOf, preferencesOfLayout, START_LAYOUT, type GridLayout } from '../labels'

/**
 * Session 2 PR 2 (N6, D4; design 5 "Customise columns · this order") — the Columns button's window: the design system's ONE
 * Customise window (PreferencesModal: show, hide, order) with, in its workspace slot, a name field per column (ONE label map for our
 * columns and the customer's own) and "Add a column…" (the host's own-columns window). No packages/ui change. The host keeps it
 * (`keptHere`: where, in words: on this order, and the next order starts with it).
 */
export function ColumnsWindow<R>({ columns, layout, onClose, onSave, onAddColumn, ownWords }: { readonly columns: readonly LinesGridColumn<R>[]; readonly layout: GridLayout; readonly onClose: () => void; readonly onSave: (next: GridLayout) => void; readonly onAddColumn?: () => void; readonly ownWords?: GridOwnWords }): ReactElement {
  const t = useT(LINES_GRID_NS)
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(columns.map((column) => [column.colId, labelOf(column, layout)])))
  const value = preferencesOfLayout(columns, layout)
  return (
    <PreferencesModal
      open
      onClose={onClose}
      title={ownWords?.columnsTitle ?? t('columns.title')}
      listLabel={t('columns.list')}
      value={value}
      allColumns={preferenceColumnsOf(columns, { ...layout, labels: Object.fromEntries(Object.entries(names).filter(([id, name]) => name.trim() !== '' && name !== columns.find((column) => column.colId === id)?.label)) })}
      defaultVisible={preferencesOfLayout(columns, START_LAYOUT).visibleColumns}
      showSticky={false}
      pageSizeChoices={[]}
      sortFieldOptions={[]}
      onConfirm={(next) => onSave(layoutOfPreferences(columns, next, names, layout))}
      workspaceSlot={
        <div className="fw-lg-names">
          <p className="fw-lg-quiet">{t('columns.namesHint')}</p>
          {columns.map((column) => (
            <label key={column.colId} className="fw-lg-name">
              <span>{column.own ? t('columns.own', { name: column.label }) : column.label}</span>
              <Input size="sm" value={names[column.colId] ?? ''} maxLength={40} aria-label={t('columns.rename', { name: column.label })} onChange={(event) => setNames((now) => ({ ...now, [column.colId]: event.target.value }))} />
            </label>
          ))}
          {onAddColumn ? (
            <Button size="sm" variant="secondary" onClick={onAddColumn}>
              <Plus size={14} aria-hidden />
              {t('columns.add')}
            </Button>
          ) : null}
          <p className="fw-lg-quiet">{ownWords?.columnsKept ?? t('columns.keptHere')}</p>
        </div>
      }
    />
  )
}
