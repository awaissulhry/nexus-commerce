'use client'

import Link from 'next/link'
import { Landmark, Tag } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { useT } from '../../i18n/provider'
import { NS, type AgreedDoor } from '../model'
import '../agreed-grid.css'

/**
 * owr-s4-3 steps 3.2 / 3.3 — the note above the agreed grids (prototype sheet.js `priceListPage`): the tag, "One price for a product in
 * a material, for each quantity step." in bold, the door's sentence, and the ghost button to the door's other price page (office
 * "Prices by customer", portal "Prices").
 */
export function AgreedNote({ door, pricesHref }: { door: AgreedDoor; pricesHref: string }) {
  const t = useT(NS)
  return (
    <Banner tone="info" icon={<Tag size={18} aria-hidden />} className="fw-agr-note" title={t('note.title')}>
      <span className="fw-agr-notebody">
        <span>{t(`note.body.${door}`)}</span>
        <Button asChild size="sm" variant="ghost">
          <Link href={pricesHref}>
            <Landmark size={14} aria-hidden />
            {t(`note.prices.${door}`)}
          </Link>
        </Button>
      </span>
    </Banner>
  )
}
