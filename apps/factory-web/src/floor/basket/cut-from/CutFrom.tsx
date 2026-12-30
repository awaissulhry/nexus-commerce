'use client'

import { useEffect, useState } from 'react'
import { Replace, Scissors, TriangleAlert } from 'lucide-react'
import type { ApiClient } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { amount, dotted, own, Shelf } from '../../warehouse/view/parts'
import { BASKET_NS } from '../parts'
import { readCutFrom, type CutFromLine } from './api'
import './cut-from.css'

/**
 * Before the first cut: which material, how much of it for this basket, from which lot, and the shelf it lies on. Where the app cannot name
 * one lot it says why and who knows; who cuts never guesses. The worst of it stands above Start too, for this card lies under the big button on
 * a phone. Read beside the page: without it the basket is worked as before.
 */
export function useCutFrom(api: ApiClient, bundleId: string | null, version: number): readonly CutFromLine[] {
  const [rows, setRows] = useState<{ readonly of: string; readonly materials: readonly CutFromLine[] } | null>(null)
  useEffect(() => {
    if (bundleId === null) return
    let here = true
    void readCutFrom(api, bundleId).then((answer) => {
      if (here && answer.ok) setRows({ of: bundleId, materials: answer.value.materials })
    })
    return () => {
      here = false
    }
  }, [api, bundleId, version])
  return rows !== null && rows.of === bundleId ? rows.materials : NONE
}
const NONE: readonly CutFromLine[] = []

/** What stops the cutter first: what must not be cut, then what is not here, then what somebody has to choose. */
const WORST: readonly NonNullable<CutFromLine['why']>[] = ['ON_HOLD', 'NONE_HERE', 'FOR_OTHERS', 'SHORT', 'SHADES', 'SEVERAL_LOTS', 'IN_ROLLS']

/** One line above Start: the material and what to do about it; the others are counted, the card says them. */
export function CutStop({ materials, locale }: { readonly materials: readonly CutFromLine[]; readonly locale: string }) {
  const t = useT(BASKET_NS)
  const stopped = materials.filter((row) => row.why !== null).sort((a, b) => WORST.indexOf(a.why!) - WORST.indexOf(b.why!))
  const [first, ...others] = stopped
  if (!first) return null
  return (
    <p className="fw-bk-dock-note fw-bk-cut-stop" data-tone="warning" role="status">
      <TriangleAlert aria-hidden="true" />
      <span>
        {dotted([nameOf(first), t(`cutFrom.why.${first.why!}`)], locale)}
        {others.length > 0 ? <> {t('cutFrom.more', { count: others.length })}</> : null}
      </span>
    </p>
  )
}

/** The material as one says it: the same leather lies here in another colour too. */
const nameOf = (row: CutFromLine): string => [row.name, row.colour].filter(Boolean).join(', ')

export function CutFrom({ materials, locale }: { readonly materials: readonly CutFromLine[]; readonly locale: string }) {
  const t = useT(BASKET_NS)
  const tu = useT('floor-issue')
  if (materials.length === 0) return null
  return (
    <section className="fw-bk-card fw-bk-cut" aria-label={t('cutFrom.title')}>
      <h2 className="fw-bk-cut-title">
        <Scissors aria-hidden="true" /> {t('cutFrom.title')}
      </h2>
      <ul>
        {materials.map((row) => {
          const quantity = amount(tu, row.quantity, row.uom, locale)
          return (
            <li key={`${row.itemId}|${row.itemColourId ?? ''}`}>
              <div className="fw-bk-cut-what">
                <b>{own(nameOf(row), locale)}</b>
                <span className="fw-bk-cut-much">{row.hides > 0 ? t('cutFrom.much', { count: row.hides, quantity }) : quantity}</span>
              </div>
              {row.instead.length > 0 ? (
                <p className="fw-bk-cut-why">
                  <Replace aria-hidden="true" /> {t('cutFrom.instead', { name: row.instead.map((name) => own(name, locale)).join(', ') })}
                </p>
              ) : null}
              {row.why ? (
                <p className="fw-bk-cut-why">
                  <TriangleAlert aria-hidden="true" /> {t(`cutFrom.why.${row.why}`)}
                </p>
              ) : (
                <div className="fw-bk-cut-where">
                  {row.lots.length + row.hideCodes.length > 0 ? <span>{dotted([row.lots.length > 0 && t('cutFrom.lot', { code: row.lots.join(', ') }), row.hideCodes.length > 0 && t('cutFrom.hide', { count: row.hideCodes.length, code: row.hideCodes.join(', ') })], locale)}</span> : null}
                  {row.given ? <span className="fw-bk-cut-given">{t('cutFrom.given')}</span> : row.places.map((code) => <Shelf key={code} code={code} />)}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
