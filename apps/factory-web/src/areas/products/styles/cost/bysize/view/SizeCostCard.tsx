'use client'

import { Ruler } from 'lucide-react'
import { Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { Section } from '../../../../../../lib/record-sections/Kit'
import { rich } from '../../now/view/rich'
import type { SizeCosts } from '../model'
import { sized } from '../../../../../../lib/size'
import '../../now/cost.css'

/**
 * owr-s4-15c (look round 3 SP-15 e; prototype js/cost.js:74-76 `sec({ title:'By size', icon:'ruler', tone:'blue', n:sizes.length, info,
 * answer, body })`) — the design's "By size", from the live cost: the blue ruler tile, "By size" with how many sizes, the ⓘ (what grows
 * with the size), the answer ("From size **54** one piece costs € x or more above the base size. A size surcharge keeps the margin."),
 * and ONE table — Size · Materials · Cost now · Against <base>: the base row tinted with its "base" tag (v2.css:1239 `tr.cbase`), more
 * in red with "+", less in green with "−", the same "—". It keeps its columns on a phone (cost.js:76 `data-stackw="0"`). The version's
 * suggested surcharges (Use) live under "More" (bysize/view/BySizeCard). Draws its model; fetches nothing.
 */

export interface SizeCostModel extends SizeCosts {
  readonly money: (amount: string | null | undefined) => string
}

export function SizeCostCard({ model }: { model: SizeCostModel }) {
  const t = useT('products-cost')
  return (
    <Section
      id="ct-sizes"
      icon={<Ruler />}
      tone="blue"
      title={t('size.title')}
      count={model.rows.length}
      info={<p>{t('size.info')}</p>}
      answer={rich(t(model.answer.key, model.answer.params))}
    >
      <div className="fw-ct-scroll">
        <table className="fw-ct-sizes" aria-label={t('size.title')}>
          <thead>
            <tr>
              <th scope="col">{t('size.col.size')}</th>
              <th scope="col" className="fw-ct-num">
                {t('size.col.materials')}
              </th>
              <th scope="col" className="fw-ct-num">
                {t('size.col.now')}
              </th>
              <th scope="col" className="fw-ct-num">
                {t('size.col.against', { base: model.base })}
              </th>
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => {
              const against = row.against === null ? null : Number(row.against)
              return (
                <tr key={row.size} className={row.base ? 'fw-ct-base' : undefined}>
                  <td>
                    <span className="fw-ct-name">
                      <b>{sized(row.size)}</b>
                      {row.base && <Tag tone="neutral">{t('size.base')}</Tag>}
                    </span>
                  </td>
                  <td className="fw-ct-num">{model.money(row.materials)}</td>
                  <td className="fw-ct-num">{row.total === null ? t('size.notKnown') : model.money(row.total)}</td>
                  <td className={`fw-ct-num ${against !== null && against > 0 ? 'fw-ct-up' : against !== null && against < 0 ? 'fw-ct-down' : 'fw-ct-same'}`}>
                    {against === null || against === 0 ? '—' : `${against > 0 ? '+ ' : '− '}${model.money(String(Math.abs(against)))}`}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
