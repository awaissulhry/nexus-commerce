'use client'

import { History } from 'lucide-react'
import { Skeleton, Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { Section } from '../../../../../../lib/record-sections/Kit'
import type { Words } from '../../now/model'
import { rich } from '../../now/view/rich'
import type { KeptRow, RoughRow } from '../model'
import '../../now/cost.css'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js prodCostTab › kept) — "Standard cost, kept": the answer ("The orders count with version
 * n: € x, kept <day>." / "No version is kept yet …") and ONE table of the kept versions, newest first: Version (+ "in use") · Kept · By ·
 * Materials · Work + overhead · Other · Total · Why. A version sent for approval says it waits. On a narrow room each row is a small
 * card (owr-s4-20b: the table's OWN room, as the design's `data-stackw="760"`). The versions' own work (approve, compare, a new
 * version, a draft's lines) stays under "More". Draws its model; fetches nothing.
 * owr-s4-14c (look round 2 SP-16; prototype js/cost.js:86-87 `sec({ title:'Standard cost, kept', icon:'history', tone:'emerald', n, info,
 * answer })`): the section kit's head — the emerald history tile, the count of kept versions, the ⓘ (what a version is); the answer the
 * section's first line with its bold words ("version n", "rough standard of a <kind>: € x").
 */

export interface KeptCardModel {
  readonly state: 'reading' | 'failed' | 'ready'
  readonly answer: Words
  readonly rows: readonly KeptRow[]
  /** Version numbers sent for approval that wait for their yes. */
  readonly waiting: readonly number[]
  /** owr-s4-6 (C11): the rough standard of its kind as the last row (absent or null: none typed for its kind). */
  readonly rough?: RoughRow | null
  readonly money: (amount: string | null | undefined) => string
  readonly day: (iso: string) => string
}

export function KeptCard({ model }: { model: KeptCardModel }) {
  const t = useT('products-cost')
  const cell = (amount: string | null) => (amount === null ? '—' : model.money(amount))
  return (
    <Section
      id="ct-kept"
      icon={<History />}
      tone="emerald"
      title={t('kept.title')}
      count={model.state === 'ready' ? model.rows.length || null : null}
      info={<p>{t('kept.info')}</p>}
      answer={model.state === 'ready' ? rich(t(model.answer.key, model.answer.params)) : undefined}
    >
      {model.state === 'reading' && <Skeleton height={96} />}
      {model.state === 'failed' && <p className="fw-ct-hint">{t('kept.failed')}</p>}
      {model.state === 'ready' && (
        <div className="fw-ct-body">
          {(model.rows.length > 0 || model.rough) && (
            // owr-s4-20b (look round 4 SP-15 g; prototype js/cost.js:88 `data-stackw="760"`, css/v2.css:1242-1245): the table's own room
            // (`fw-ct-keptroom`, cost.css) — under 760 px each version is a small card, its labels over its figures.
            <div className="fw-ct-scroll fw-ct-keptroom">
              <table className="fw-ct-table fw-ct-kept" aria-label={t('kept.title')}>
                <thead>
                  <tr>
                    <th scope="col">{t('kept.col.version')}</th>
                    <th scope="col">{t('kept.col.kept')}</th>
                    <th scope="col">{t('kept.col.by')}</th>
                    <th scope="col" className="fw-ct-num">
                      {t('kept.col.materials')}
                    </th>
                    <th scope="col" className="fw-ct-num">
                      {t('kept.col.workOverhead')}
                    </th>
                    <th scope="col" className="fw-ct-num">
                      {t('kept.col.other')}
                    </th>
                    <th scope="col" className="fw-ct-num">
                      {t('kept.col.total')}
                    </th>
                    <th scope="col">{t('kept.col.why')}</th>
                  </tr>
                </thead>
                <tbody>
                  {model.rows.map((row) => (
                    <tr key={row.id} className={row.inUse ? 'fw-ct-inuse' : undefined}>
                      <td className="fw-ct-vname">
                        <span className="fw-ct-name">
                          <b>{t('kept.version', { version: row.version })}</b>
                          {row.inUse && <Tag tone="success">{t('kept.inUse')}</Tag>}
                        </span>
                      </td>
                      <td data-label={t('kept.col.kept')}>{row.keptAt ? model.day(row.keptAt) : '—'}</td>
                      <td data-label={t('kept.col.by')}>{row.by ?? '—'}</td>
                      <td className="fw-ct-num" data-label={t('kept.col.materials')}>
                        {cell(row.materials)}
                      </td>
                      <td className="fw-ct-num" data-label={t('kept.col.workOverhead')}>
                        {cell(row.workOverhead)}
                      </td>
                      <td className="fw-ct-num" data-label={t('kept.col.other')}>
                        {cell(row.other)}
                      </td>
                      <td className="fw-ct-num" data-label={t('kept.col.total')}>
                        <b>{cell(row.total)}</b>
                      </td>
                      <td className="fw-ct-why">{row.why ?? ''}</td>
                    </tr>
                  ))}
                  {/* owr-s4-6 (C11; prototype cost.js:85): "Rough standard" — its total only, "in use" while no version is kept. */}
                  {model.rough && (
                    <tr className={model.rough.inUse ? 'fw-ct-inuse' : undefined}>
                      <td className="fw-ct-vname">
                        <span className="fw-ct-name">
                          <b>{t('kept.rough')}</b>
                          {model.rough.inUse && <Tag tone="success">{t('kept.inUse')}</Tag>}
                        </span>
                      </td>
                      <td data-label={t('kept.col.kept')}>—</td>
                      <td data-label={t('kept.col.by')}>—</td>
                      <td className="fw-ct-num" data-label={t('kept.col.materials')}>
                        —
                      </td>
                      <td className="fw-ct-num" data-label={t('kept.col.workOverhead')}>
                        —
                      </td>
                      <td className="fw-ct-num" data-label={t('kept.col.other')}>
                        —
                      </td>
                      <td className="fw-ct-num" data-label={t('kept.col.total')}>
                        <b>{model.money(model.rough.amount)}</b>
                      </td>
                      <td className="fw-ct-why">{t('kept.roughWhy', { kind: model.rough.kind })}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {model.waiting.map((version) => (
            <p key={version} className="fw-ct-hint">
              {t('kept.waiting', { version })}
            </p>
          ))}
        </div>
      )}
    </Section>
  )
}
