'use client'

import type { ReactNode } from 'react'
import { CheckCheck, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { GridSelectionActions, SelectionLabel } from '@nexus/ui/grid'
import { useT } from '../../i18n/provider'
import { sheetIconOf } from '../icons'
import type { OrdersSheetProps } from '../model'
import { SHEET_NS } from '../rows'
import '../orders-sheet.css' // owr-s2-26: the band's own look (a held act greyed as the design) wherever the band stands

/**
 * owr-s2-3 (walk 33; prototype sheet.js sheetBulk + bulkBar) → owr-s2-15 (look round 2, C-O6 / C-P2: the design's ONE band in the Sheet
 * AND the List of both doors, prototype office.js / portal.js `sheetBulk(door, list)` above the List's table): the selection's acts as
 * ONE band across the card under the toolbar — "✓ n selected", each act with how many of the selected it takes ("Restrict on the floor
 * · 1"; none: held, greyed, it says why), the door's own control (the portal's "For your customer…"), Clear at the end. Nothing selected:
 * no band. The words are the part's (`orders-sheet`); the host wraps its messages.
 * owr-s2-26 (look round 3, C-O6; prototype v2.css:842): a held act is greyed at the design's .45 (orders-sheet.css `.fw-osh-bulk`).
 * N15 (Session 3, the look at 1440): short of room, the held acts go first, then the words (orders-sheet.css); each act keeps its name.
 */
export function BulkBand({ selected, bulk, slot, onClear }: { selected: readonly string[]; bulk: OrdersSheetProps['bulk']; slot?: ReactNode; onClear: () => void }) {
  const t = useT(SHEET_NS)
  if (selected.length === 0) return null
  return (
    <div className="fw-osh-bulk" role="region" aria-label={t('part.selected', { count: selected.length })}>
      <GridSelectionActions>
        <span className="fw-osh-selcount">
          <CheckCheck size={16} aria-hidden />
          {t('part.selected', { count: selected.length })}
        </span>
        {bulk.map((act) => {
          const Icon = sheetIconOf(act.icon)
          const count = act.countOf ? act.countOf(selected) : null
          const said = count ? (act.wordsOf ? act.wordsOf(count) : t('part.bulkCount', { words: act.words, count })) : act.words
          const words = act.ellipsis ? `${said}…` : said
          return (
            <Button key={act.id} size="sm" aria-label={words} variant={act.primary ? 'primary' : 'secondary'} heldReason={count === 0 ? t('part.bulkNone') : null} onClick={() => act.run(selected)}>
              {Icon && <Icon size={14} aria-hidden />}
              <SelectionLabel>{words}</SelectionLabel>
            </Button>
          )
        })}
        {slot ?? null}
        <span className="fw-osh-grow" />
        <Button size="sm" variant="quiet" onClick={onClear}>
          <X size={14} aria-hidden /> {t('part.clear')}
        </Button>
      </GridSelectionActions>
    </div>
  )
}
