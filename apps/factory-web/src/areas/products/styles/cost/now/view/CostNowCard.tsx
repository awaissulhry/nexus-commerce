'use client'

import { Fragment, type ReactNode } from 'react'
import Link from 'next/link'
import { ChartColumn, Layers, Route as RouteIcon } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import type { Department } from '../../../../../../lib/department/model'
import { DeptFlag } from '../../../../../../lib/department/view/DeptFlag'
import { useT } from '../../../../../../lib/i18n/provider'
import { Section } from '../../../../../../lib/record-sections/Kit'
import type { CostOfOne, CostPart, Words } from '../model'
import { KeepRow, type KeepRowModel } from './KeepRow'
import { OtherCostAdd, OtherCostRows, type OtherCostsActions, type OtherCostsModel } from './OtherCosts'
import '../cost.css'

/**
 * owb-pd5b step 5.3 (S4; design plan § 5zh "Cost of one piece, now"; prototype cost.js prodCostTab › sheet) — ONE bar of the 4 parts
 * with their percent, and a table that says HOW each part is worked out (Materials: the lines of the material list, the three biggest
 * shown · Work: the minutes of the route × the cost of one minute ÷ the efficiency · Overhead: a percent on the materials and the work ·
 * Other costs: outside work, freight, duty, packaging, commission). A size that misses an input says "known so far" and how many inputs
 * are missing — never a 0. The doors: "Keep … as the standard cost…" (the ONE primary of the page) and "The factory's rates…". On a
 * narrow room the table is small cards. Draws its model; fetches nothing.
 * owr-s4-14c (look round 2 SP-15; prototype js/cost.js:55-57 `sec({ title, icon:'chart', tone:'slate', info, acts })`, css/v2.css:1232
 * `.cbar`): the section kit's head — the slate chart tile, the title, the three doors on ONE row, the ⓘ (what one piece costs, in the
 * size; no subtitle any more); the bar's parts SATURATED (each tone's solid step) with white numbers; a Work line is its routing step's
 * department as the design's flag (icon + short name), never a work centre; Overhead is its one group line (no sub lines).
 * owr-s4-15c (look round 3 SP-15 a, f, SP-16; prototype css/q-office.css:44, css/v2.css:1234-1235): the design's sheet — grey group
 * rows, "Cost now" over a strong rule, and on a phone ONE grid a row (no head, no label before a figure; was: the 2-column small cards
 * that stacked a part's name one letter a line); no colourway yet = what is missing and its door, never "could not be worked out".
 */

export interface CostLine {
  readonly key: string
  /** owr-s4-14c (SP-15; cost.js:61): a Work line's department (its routing step's), drawn as its flag; absent / null: the name. */
  readonly dept?: Department | null
  readonly name: string
  readonly how: string
  readonly amount: string | null
}

export interface CostPartRow {
  readonly part: CostPart
  readonly amount: string
  readonly share: number
  readonly how: Words
  /** The biggest lines (up to three), in words. */
  readonly lines: readonly CostLine[]
  /** How many lines more than shown. */
  readonly more: number
}

export interface CostNowModel {
  readonly state: 'reading' | 'failed' | 'ready' | 'empty'
  readonly problem: string | null
  readonly cost: CostOfOne | null
  readonly rows: readonly CostPartRow[]
  /** How many inputs are missing (listed under "More"). */
  readonly missing: number
  /** The same by name, each with the page where it is written (../gaps.ts). */
  readonly gaps?: readonly { readonly key: string; readonly words: string; readonly href: string | null }[]
  /** Writes an amount in the page's language and the sheet's currency. */
  readonly money: (amount: string | null | undefined) => string
  /** Why "Keep" waits (null: it opens the window). */
  readonly keepHeld: Words | null
  /** owb-pd-lm6: the record's Materials and Route tabs (the head's buttons, prototype `sbtn('tab', …)`); null: not in a record.
   *  owr-s4-15c (SP-16): + Overview & variants, where a colourway is added (the door under "no colourway yet"). */
  readonly tabs?: { readonly materials: string; readonly route: string; readonly overview?: string } | null
  /** owr-s4-f10 (finish walk W2; prototype cost.js:55-56): a made-to-measure product, costed in its middle size (the answer says so). */
  readonly mtm?: boolean
}

export function CostNowCard({
  model,
  keep,
  onKeepReason,
  onKeep,
  onRetry,
  ratesDoor,
  other,
}: {
  model: CostNowModel
  /** owb-pd-lm5: the Keep row at the card's foot (prototype `ckeep`); null: the cost now is not known (the head's words say why). */
  keep?: KeepRowModel | null
  onKeepReason?: (text: string) => void
  onKeep: () => void
  onRetry: () => void
  ratesDoor?: ReactNode
  /** owb-pd-lm6: the product's other costs of one piece (their rows under "Other costs" and "Add a cost"); null: not read here. */
  other?: { readonly model: OtherCostsModel; readonly actions: OtherCostsActions } | null
}) {
  const t = useT('products-cost')
  const say = (words: Words) => t(words.key, words.params)
  const cost = model.cost
  // owb-pd-lm5/lm6 (LOOK MATCH): the head carries the doors only — Materials · Route (the record's tabs) · The factory's rates…; Keep
  // is the inline row at the foot. owr-s4-14c (SP-15; cost.js:56): on ONE row, in the section kit's head.
  const doors = [
    ...(model.tabs
      ? [
          <Button key="materials" asChild size="sm">
            <Link href={model.tabs.materials}>
              <Layers size={13} aria-hidden /> {t('now.toMaterials')}
            </Link>
          </Button>,
          <Button key="route" asChild size="sm">
            <Link href={model.tabs.route}>
              <RouteIcon size={13} aria-hidden /> {t('now.toRoute')}
            </Link>
          </Button>,
        ]
      : []),
    ...(ratesDoor ? [<Fragment key="rates">{ratesDoor}</Fragment>] : []),
  ]
  return (
    <Section id="ct-now" icon={<ChartColumn />} tone="slate" title={t('now.title')} buttons={doors} answer={model.mtm ? t('now.mtm') : undefined} info={<p>{cost ? t(model.mtm ? 'now.introMtm' : 'now.intro', { size: cost.size }) : t('now.introNoSize')}</p>}>
      {model.state === 'reading' && (
        <div className="fw-ct-body" aria-busy="true">
          <Skeleton height={28} />
          <Skeleton height={120} />
        </div>
      )}
      {model.state === 'failed' && (
        <Banner
          tone="danger"
          title={t('now.failed')}
          action={
            <Button size="sm" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'problem.unavailable')}
        </Banner>
      )}
      {/* owr-s4-15c (look round 3 SP-16): nothing to cost yet says WHAT is missing — the product has no colourway (the API's own
          refusal, now/model nowReadOf) with the door to Overview & variants where one is added — never a server fault */}
      {model.state === 'empty' && (
        <div className="fw-ct-note">
          <span>{t(model.problem ?? 'now.empty')}</span>
          {model.problem === 'problem.noColourway' && model.tabs?.overview && (
            <Button asChild size="sm">
              <Link href={model.tabs.overview}>{t('now.toOverview')}</Link>
            </Button>
          )}
        </div>
      )}
      {model.state === 'ready' && cost && (
        <div className="fw-ct-body">
          <div className="fw-ct-bar" role="img" aria-label={t('now.barLabel', { parts: cost.parts.map((part) => `${t(`part.${part.part}`)} ${part.share} %`).join(', ') })}>
            {cost.parts
              .filter((part) => Number(part.amount) > 0)
              .map((part) => (
                <span key={part.part} className={`fw-ct-seg fw-ct-${part.part}`} style={{ flex: `${Math.max(0.5, Number(part.amount))} 1 0` }}>
                  {part.share >= 6 ? `${part.share} %` : ''}
                </span>
              ))}
          </div>
          <ul className="fw-ct-legend" aria-hidden>
            {cost.parts.map((part) => (
              <li key={part.part} className={`fw-ct-${part.part}`}>
                <span className="fw-ct-dot" />
                {t(`part.${part.part}`)} <b>{part.share} %</b>
              </li>
            ))}
          </ul>
          <div className="fw-ct-scroll">
            {/* owr-s4-15c (look round 3 SP-15 a, f): `fw-ct-sheet` — the design's sheet (cost.css): grey group rows, the total over a
                strong rule, and in a narrow room ONE grid a row (part · For one piece · Share, the "How" line under it). */}
            <table className="fw-ct-table fw-ct-sheet" aria-label={t('now.title')}>
              <thead>
                <tr>
                  <th scope="col">{t('now.col.part')}</th>
                  <th scope="col">{t('now.col.how')}</th>
                  <th scope="col" className="fw-ct-num">
                    {t('now.col.amount')}
                  </th>
                  <th scope="col" className="fw-ct-num">
                    {t('now.col.share')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {model.rows.map((row) => [
                  <tr key={row.part} className={`fw-ct-group fw-ct-${row.part}`}>
                    <td>
                      <span className="fw-ct-name">
                        <span className="fw-ct-dot" aria-hidden />
                        {t(`part.${row.part}`)}
                      </span>
                    </td>
                    {/* owr-s4-20b (look round 4 SP-15 j; prototype js/cost.js:53 `<td class="small muted">${how}</td>`): regular weight, muted */}
                    <td className="fw-ct-how">{say(row.how)}</td>
                    <td className="fw-ct-num">{model.money(row.amount)}</td>
                    <td className="fw-ct-num">{row.share} %</td>
                  </tr>,
                  ...row.lines.map((line) => (
                    <tr key={`${row.part}:${line.key}`} className="fw-ct-sub">
                      <td>{line.dept ? <DeptFlag dept={line.dept} /> : line.name}</td>
                      <td>{line.how}</td>
                      <td className="fw-ct-num">{line.amount === null ? '—' : model.money(line.amount)}</td>
                      <td />
                    </tr>
                  )),
                  ...(row.more > 0
                    ? [
                        <tr key={`${row.part}:more`} className="fw-ct-sub">
                          <td colSpan={4}>
                            {row.part === 'materials' && model.tabs ? (
                              <Link className="fw-ct-link" href={model.tabs.materials}>
                                {t('now.moreOnMaterials', { count: row.more })}
                              </Link>
                            ) : (
                              t('now.moreLines', { count: row.more })
                            )}
                          </td>
                        </tr>,
                      ]
                    : []),
                  // owb-pd-lm6: the product's other costs, each its own row, under the group row "Other costs".
                  ...(row.part === 'other' && other ? [<OtherCostRows key="other:rows" model={other.model} actions={other.actions} />] : []),
                ])}
                <tr className="fw-ct-total">
                  <td>{t('now.total')}</td>
                  <td>{cost.complete ? '' : <Tag tone="warning">{t('now.incomplete', { count: model.missing })}</Tag>}</td>
                  <td className="fw-ct-num">{cost.total !== null ? model.money(cost.total) : t('now.knownSoFar', { amount: model.money(cost.knownTotal) })}</td>
                  <td className="fw-ct-num">100 %</td>
                </tr>
              </tbody>
            </table>
          </div>
          {model.gaps && model.gaps.length > 0 ? (
            <Banner tone="warning" title={t('now.gap.title')}>
              <ul className="fw-st-list">
                {model.gaps.map((gap) => (
                  <li key={gap.key}>
                    {gap.words} {gap.href ? <Link className="fw-ct-link" href={gap.href}>{t('now.gap.go')}</Link> : null}
                  </li>
                ))}
              </ul>
            </Banner>
          ) : null}
          {other && <OtherCostAdd model={other.model} actions={other.actions} />}
          {keep ? (
            <KeepRow model={keep} onReason={onKeepReason ?? (() => undefined)} onKeep={onKeep} />
          ) : model.keepHeld ? (
            <p className="fw-ct-note">{say(model.keepHeld)}</p>
          ) : null}
        </div>
      )}
    </Section>
  )
}
