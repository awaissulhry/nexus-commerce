'use client'

import Link from 'next/link'
import { useT } from '../../../../../lib/i18n/provider'
import { MADE_NS } from '../../made/model'
import { PARTS_OF, stripTabOf, type StyleTab } from '../../model'
import '../../made/made.css'

/** The parts of a tab that has several: "How it is made" and its three parts in full; "Papers" and its two. A tab of one part draws nothing. */
export function PlaceBar({ tab, tabs, hrefOf }: { tab: StyleTab; tabs: readonly StyleTab[]; hrefOf: (tab: StyleTab) => string }) {
  const t = useT(MADE_NS)
  const top = stripTabOf(tab)
  if ((top !== 'made' && top !== 'papers') || tab === 'made') return null
  const places: readonly StyleTab[] = [...(top === 'made' ? (['made'] as const) : []), ...PARTS_OF[top]].filter((place) => tabs.includes(place))
  if (places.length < 2) return null
  return (
    <nav className="fw-made-places" aria-label={t(`place.label.${top}`)}>
      {places.map((place) => (
        <Link key={place} href={hrefOf(place)} aria-current={place === tab ? 'page' : undefined}>
          {t(`place.${place}`)}
        </Link>
      ))}
    </nav>
  )
}
