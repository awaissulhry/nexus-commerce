'use client'

/**
 * A product's tags, changed where they stand: a press opens the list of all tags with a search; each tick shows at once and
 * is saved behind it (with Undo). "New tag…" opens the tag window for this product. An empty cell offers "Add" under the
 * pointer and on focus, in room it always has.
 */
import { Plus } from 'lucide-react'
import type { ProductRow } from '../../_types'
import { DetailPopover, OptionList } from '@/design-system/components'
import { Button, TagGlyph } from '@/design-system/primitives'
import { useProductCellActions } from './cellActions'
import styles from './cells.module.css'

const GLYPHS = 5

export function TagsCell({ row }: { row: ProductRow }) {
  const { tags: all, editHeld, setTag, openTags } = useProductCellActions()
  const own = row.tags ?? []
  const solo = own.length === 1 ? own[0] : null
  const shown = (
    <span className={styles.tags}>
      {solo ? <span className={styles.tagSolo}><TagGlyph icon={solo.icon} color={solo.color} size={12} /><span>{solo.name}</span></span>
        : own.slice(0, GLYPHS).map((t) => <span key={t.id} className={styles.tagGlyph}><TagGlyph icon={t.icon} color={t.color} size={12} /></span>)}
      {own.length > GLYPHS && <span className={styles.muted}>+{own.length - GLYPHS}</span>}
      {own.length === 0 && !editHeld && <span className={styles.hint}><Plus size={12} aria-hidden /> Add</span>}
    </span>
  )
  const names = own.map((t) => t.name).join(', ')
  if (editHeld) return <span title={names || editHeld}>{shown}</span>
  const under = row.parentId === null ? row.childCount ?? 0 : 0
  return (
    <DetailPopover
      triggerClassName={styles.press}
      triggerLabel={own.length ? `Tags of ${row.sku}: ${names}. Change them` : `${row.sku} has no tags. Add one`}
      label={`Tags of ${row.sku}`}
      hoverDelay={0}
      panelClassName="nds-detailpop-scroll"
      trigger={shown}
    >
      {({ close }) => (
        <div className={styles.tagPanel}>
          <div className="nds-detailpop-h">Tags of {row.sku}{under > 0 ? ` and its ${under} ${under === 1 ? 'variation' : 'variations'}` : ''}</div>
          <OptionList
            selectAll={false}
            searchable={all.length > 7}
            listClassName={styles.tagList}
            emptyLabel="No tag has this name"
            options={all.map((t) => ({ value: t.id, label: <span className={styles.tagOption}><TagGlyph icon={t.icon} color={t.color} size={12} /> {t.name}</span>, searchText: t.name }))}
            value={own.map((t) => t.id)}
            onChange={(next) => {
              for (const tag of all) {
                const was = own.some((t) => t.id === tag.id), now = next.includes(tag.id)
                if (was !== now) setTag(row, tag, now)
              }
            }}
          />
          <Button size="sm" onClick={() => { close(); openTags(row) }}><Plus size={13} aria-hidden /> New tag…</Button>
        </div>
      )}
    </DetailPopover>
  )
}
