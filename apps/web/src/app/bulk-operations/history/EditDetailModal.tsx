'use client'

/**
 * Bulk operations › History › Edits › one save (HIST-2, board History-edits, detail): a DS DetailModal.
 *   header  when it was saved · who · where · products · cells · the result · ‹ 2 of 50 › (K / J)
 *   banner  refused cells ("8 cells were refused and not saved."), and a note when listing cells have no "before"
 *   body    one card per product family: SKU · Field · Before → after · what happened (saved, or the refusal's reason);
 *           a cost cell the reader may not see says so instead of its values
 * Read only: there is no "put back" for a save (later).
 */
import { useEffect, useState } from 'react'
import { Banner, Card } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { ChangeValue } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Pill, Skeleton } from '@/design-system/primitives'
import { readSheetSave } from './historyApi'
import { CHANNEL_BEFORE_NOTE, dayAndTime, saveResult, sheetFieldWords, shown, sourceWords, type SheetSaveCell, type SheetSaveDetail, type SheetSaveLine } from './historyModel'
import s from './history.module.css'

export interface EditDetailModalProps {
  saveKey: string
  /** The line of the list: the head stands at once, and the window has its height before the cells are read. */
  known?: SheetSaveLine
  nav?: DetailNav
  onClose: () => void
}

/** What a cost cell says to a reader without the cost right (the server sent no values). */
const WITHHELD = 'Hidden: you may not see costs.'

export function EditDetailModal({ saveKey, known, nav, onClose }: EditDetailModalProps) {
  const [detail, setDetail] = useState<SheetSaveDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let live = true
    setDetail(null)
    setError(null)
    void readSheetSave(saveKey).then((res) => {
      if (!live) return
      if (res.ok) setDetail(res.body)
      else setError(res.error)
    })
    return () => { live = false }
  }, [saveKey, tries])

  const line = detail?.line ?? known
  const when = line ? dayAndTime(line.savedAt) : null
  const result = line ? saveResult(line) : null

  return (
    <DetailModal
      open
      onClose={onClose}
      title={when ? `Save of ${when.day.toLowerCase() === 'today' || when.day.toLowerCase() === 'yesterday' ? when.day.toLowerCase() : when.day} ${when.time}` : 'Save'}
      subtitle={line ? `${line.who ?? 'Nobody recorded'} · ${line.where ?? '—'}${line.source ? ` · from ${sourceWords(line.source)}` : ''} · ${line.products.toLocaleString('en-GB')} ${line.products === 1 ? 'product' : 'products'} · ${line.cells.toLocaleString('en-GB')} ${line.cells === 1 ? 'cell' : 'cells'}` : undefined}
      meta={result ? <Pill tone={result.tone}>{result.words}</Pill> : undefined}
      nav={nav}
      loading={!detail && !error}
      loadingBody={known && <Skeleton height={saveRoom(known)} />}
      error={error ?? undefined}
      onRetry={() => setTries((n) => n + 1)}
    >
      {detail && (
        <div className={s.detailBody}>
          {detail.line.refused > 0 && (
            <Banner tone="warning" title={`${detail.line.refused.toLocaleString('en-GB')} ${detail.line.refused === 1 ? 'cell was' : 'cells were'} refused and not saved.`}>
              {`Each refused cell says why. Fix it in the sheet${detail.line.saved > 0 ? `; the other ${detail.line.saved.toLocaleString('en-GB')} ${detail.line.saved === 1 ? 'cell is' : 'cells are'} saved` : ''}.`}
            </Banner>
          )}
          {detail.channelBeforeMissing && <Banner tone="info">{CHANNEL_BEFORE_NOTE}</Banner>}
          {detail.groups.map((g) => (
            <Card key={g.productId} header={g.name ?? g.sku ?? 'A product no longer in Nexus'} description={g.sku ?? undefined} headingLevel={3} padded={false}>
              <DataGrid ariaLabel={`Cells of ${g.name ?? g.sku ?? 'this product'}`} columns={CELL_COLUMNS} rows={g.cells.map((c, i) => ({ ...c, i }))} rowKey={(c) => `${c.i}`} />
            </Card>
          ))}
        </div>
      )}
    </DetailModal>
  )
}

/** About the height of the cells of a save: a card per product (head and column names) and a line per cell. */
const saveRoom = (line: SheetSaveLine) => Math.min(640, line.products * 96 + line.cells * 40)

type CellLine = SheetSaveCell & { i: number }

const CELL_COLUMNS: Array<Column<CellLine>> = [
  { key: 'sku', label: 'SKU', width: 250, render: (c) => <span className={s.mono}>{c.sku ?? '—'}</span> },
  { key: 'field', label: 'Field', width: 140, render: (c) => sheetFieldWords(c.field) },
  {
    key: 'change', label: 'Before → after', width: 280, render: (c) => (c.refused || c.withheld
      ? <span className={s.reason}>—</span>
      : <ChangeValue compact hideLabels changes={[{ label: sheetFieldWords(c.field), from: c.beforeKnown ? shown(c.from) : '—', to: shown(c.to) }]} />),
  },
  {
    key: 'note', label: 'What happened', render: (c) => (c.refused
      ? <span className={s.error}>{`Refused · ${c.refused}`}</span>
      : c.withheld ? <span className={s.reason}>{WITHHELD}</span>
        : <span className={s.reason}>{c.where ? `Saved · ${c.where}` : 'Saved'}</span>),
  },
]
