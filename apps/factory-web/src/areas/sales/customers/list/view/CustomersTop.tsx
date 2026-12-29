'use client'

import { Fragment, type ReactNode } from 'react'
import { Users, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import type { Translate } from '../../../../../lib/i18n/messages'
import { Section } from '../../../../../lib/record-sections/Kit'
import { OfficeTiles } from '../../../../../lib/orders-sheet/view/OfficeCards'
import type { PartyWorkBand, PartyWorkGroup } from '../../../../parties/_shared/api'
import { leanAnswerOf, leanTilesOf } from '../lean'
import '../list.css'

/**
 * owr-s2-10b step 1 (O8; prototype rec.js custList `sec({ title:'All customers' … groupTiles })`) — the "All customers" card on top of
 * the customers list: the users tile in emerald, the title ("Your customers" when every grant of the reader's orders.view names its
 * customers), the count of customers, the ⓘ, the sentence "n customers need you now. m orders in work." and the six group tiles of the
 * customers' orders (the office's ONE counter tile, lib/orders-sheet OfficeTiles). A tile is the band's door: a press shows the customers
 * with an order in that group, pressed again (or "Show all") everybody. The counts are the band's read (the server's, never summed from
 * the loaded rows); "—" while it reads; a failed read says so in the sentence (its `parties` words). Fetches nothing.
 */
export function CustomersTop({ band, problem, total, work, onWork, c, p, more = null }: { band: PartyWorkBand | null; problem: string | null; total: number | null; work: PartyWorkGroup | null; onWork: (group: PartyWorkGroup | null) => void; c: Translate; p: Translate; /** owr-s2-32 step 1b: the page's ONE More actions menu (the shared list draws it), last in the head. */ more?: ReactNode }) {
  const answer = leanAnswerOf(band)
  const tiles = leanTilesOf(band).map((tile) => {
    const label = c(tile.key)
    const on = work === tile.group
    return {
      key: tile.group,
      count: tile.count,
      label,
      icon: tile.icon,
      tone: tile.tone,
      pressed: on,
      title: on ? c('lean.tileOn') : c('lean.tile', { group: label }),
      onClick: () => onWork(on ? null : tile.group),
    }
  })
  // On a phone it stands under the tiles: in the head it would take a line of its own there, and every tile would move down under the finger.
  const showAllAt = (place: 'head' | 'below') =>
    work ? (
      <Button key="all" size="sm" className={`fw-cl-all is-${place}`} onClick={() => onWork(null)}>
        <X size={13} aria-hidden /> {c('lean.showAll')}
      </Button>
    ) : null
  const showAll = showAllAt('head')
  return (
    <Section
      id="customers-all"
      icon={<Users aria-hidden />}
      tone="emerald"
      title={c(band?.limited ? 'band.label.yours' : 'band.label.all')}
      count={total}
      info={<p>{c('lean.info')}</p>}
      buttons={[...(showAll ? [showAll] : []), ...(more ? [<Fragment key="more">{more}</Fragment>] : [])]}
      answer={
        problem ? (
          p(problem)
        ) : answer ? (
          <>
            <b>{c('lean.needs', { count: answer.needs })}</b> {c('lean.inWork', { count: answer.inWork })}
          </>
        ) : (
          c('lean.reading')
        )
      }
    >
      <OfficeTiles tiles={tiles} label={c('lean.tiles')} />
      {showAllAt('below')}
    </Section>
  )
}
