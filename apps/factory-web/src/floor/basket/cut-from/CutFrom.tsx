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
 * one lot it says why and who knows; who cuts never guesses. Read beside the page: without it the basket is worked as before.
 */
export function CutFromHere({ api, bundleId, locale, version }: { readonly api: ApiClient; readonly bundleId: string; readonly locale: string; readonly version: number }) {
  const [rows, setRows] = useState<{ readonly of: string; readonly materials: readonly CutFromLine[] } | null>(null)
  useEffect(() => {
    let here = true
    void readCutFrom(api, bundleId).then((answer) => {
      if (here && answer.ok) setRows({ of: bundleId, materials: answer.value.materials })
    })
    return () => {
      here = false
    }
  }, [api, bundleId, version])
  return rows?.of === bundleId ? <CutFrom materials={rows.materials} locale={locale} /> : null
}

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
                <b>{own([row.name, row.colour].filter(Boolean).join(', '), locale)}</b>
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
