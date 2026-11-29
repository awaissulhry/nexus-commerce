'use client'

import { Check, Hourglass, Route, RotateCcw } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Select } from '@nexus/ui/primitives'
import { departmentToneClass, departmentToneOf } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { cardPictureOf } from '../../baskets/model'
import { PageBand } from '../../baskets/parts/PageBand'
import type { Chain, ChainLine, ChainPicture } from '../api'
import { CHAINS_NAMESPACE, cellFull, cellOf, cellShare, chainCodeLineOf, chainFacts, chainNameOf, chainPicturesOf, chainPlaceOf, chainToneOf, slowestOf, stepShare } from '../model'
import '../../../../lib/department/department.css'
import '../../../../lib/dept-solid/dept-solid.css'
import '../chains.css'

/**
 * owb-fl9 step 3, owb-fl-lm3b (look match: design § 4.8, § 5d; P/lines.js chainHead, chainMatrix; P/office.js page `lines`) — Production
 * › Chains: the head "Chains" and its grey line in the shell's band row, then the chain's head card (its code, its name · pieces, "One
 * chain · n models · n size lots · bundles of n", a bar a step in the step's colour) and the matrix "Every model and size, at every
 * step": a tinted head a step (its number, name, done of all; the slowest one outlined red with "n wait"), a row a lot (model, size,
 * pieces) and a cell a lot at a step (done / pieces, a tick when full, a bar in the step's colour). A picker only when there are
 * several chains. The table scrolls inside its frame on a narrow window, never the page. The view fetches nothing.
 * owb-fl-lm10 row 30 (P/lines.js chainMatrix `.lmx th`): the page loads the department tones (heads, discs, bar and cells in their
 * step's colour; the solid step: lib/dept-solid) and a column head names the STEP ("Final inspection"), never its department.
 * owb-fl-lm11 (look row 30; P/lines.js chainHead, P/ui.js lifeChip0): the head card says the chain's ORDER when every lot is one
 * order's — "SEED-SO-… · SEED-C1" (number · customer CODE), its subject · pieces, its life chip beside the facts (made on the chain:
 * the step it is at, in that step's colour, which is also the card's edge; else the order's life word) — else the line as before;
 * a cell says "done / pieces" and the facts "bundles of n" (the read's quantities).
 * owb-fl-lm13 (look row 30; P/lines.js chainHead `door === 'office'`): the head's small line says the order's number and its customer's
 * NAME ("SEED-SO-0105 · Northline Track Days": the read's office-only `customerName`; its code when the read names none).
 * owb-fl-lm14 (look row 30; P/lines.js chainHead `orderPics(o, 84)` + `.herocard t-<lifeTone>`, chainMatrix `pic(…, 34)`): the head
 * card draws the chain's model pictures (the office picture part, 84 px wide and 105 high: P `.pic.lg.tall`) in place of the route
 * icon, and a lot row its picture first (34 px); the card's top edge and a soft wash are the order's life colour (made on the chain: the
 * step it is at; Confirmed: emerald); the name 24 px, the life chip 12 px (chains.css).
 */

/** One order picture through the office picture part (the read holds its small address; nothing else is read). */
function OrderPic({ id, number, picture, size }: { readonly id: string; readonly number: string; readonly picture: ChainPicture; readonly size: 'board' | 'line' }) {
  const drawn = cardPictureOf(number, id, picture)
  return <RecordPicture source="order" recordId={id} number={number} picture={drawn?.picture ?? null} held={drawn?.held ?? null} size={size} />
}

export interface ChainsModel {
  readonly lines: readonly ChainLine[]
  readonly lineId: string | null
  readonly chain: Chain | null
  readonly state: 'loading' | 'ready' | 'failed'
  readonly problem: string | null
}

export function ChainsView({ model, onLine, onRetry }: { model: ChainsModel; onLine: (lineId: string) => void; onRetry: () => void }) {
  const t = useT(CHAINS_NAMESPACE)
  const chain = model.chain
  const slow = chain ? slowestOf(chain) : null
  const facts = chain ? chainFacts(chain) : null
  const toneOf = (step: Chain['steps'][number]) => departmentToneOf(step.department?.tone)
  // owb-fl-lm11: an order made on the chain is where the chain is (P whereOf `chain`); its life chip and the card's edge say it.
  const place = chain && facts && chain.order?.life === 'IN_PRODUCTION' ? chainPlaceOf(chain, facts.pieces) : null
  const codeLine = chain ? chainCodeLineOf(chain) : null
  const pictures = chain ? chainPicturesOf(chain) : []
  const tone = chain ? chainToneOf(chain, place) : null
  return (
    <div className="fw-ch-page">
      <PageBand title={t('chain.title')} line={t('chain.line')} />
      {model.lines.length > 1 ? (
        <div className="fw-ch-bar">
          <Field label={t('chain.pick')} htmlFor="fw-ch-line">
            <Select id="fw-ch-line" value={model.lineId ?? ''} onChange={(event) => onLine(event.target.value)}>
              {model.lines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ) : null}
      {model.state === 'failed' ? (
        <Banner
          tone="danger"
          title={t(model.problem ?? 'error.read')}
          action={
            <Button size="sm" onClick={onRetry}>
              <RotateCcw aria-hidden /> {t('chain.retry')}
            </Button>
          }
        />
      ) : null}
      {model.state === 'loading' ? <p className="fw-ch-muted">{t('chain.loading')}</p> : null}
      {model.state === 'ready' && model.lines.length === 0 ? <EmptyState icon={<Route aria-hidden />} title={t('chain.noLines')} description={t('chain.noLinesHint')} /> : null}
      {model.state === 'ready' && chain && facts ? (
        <>
          <section className={`fw-ch-hero${tone ? ` ${departmentToneClass(tone)}` : ''}`} data-tone={tone ? '' : undefined} data-pictures={pictures.length > 0 || undefined} aria-labelledby="fw-ch-name">
            {pictures.length > 0 ? (
              <span className="fw-ch-pics">
                {pictures.map((picture) => (
                  <OrderPic key={picture.fileId} id={picture.fileId} number={chain.order?.number ?? chain.line.name} picture={picture} size="board" />
                ))}
              </span>
            ) : (
              <span className="fw-ch-hero-icon" aria-hidden>
                <Route />
              </span>
            )}
            <div className="fw-ch-hero-text">
              {codeLine ? <span className="fw-ch-hero-code">{codeLine}</span> : null}
              <h2 id="fw-ch-name" className="fw-ch-hero-name">
                {facts.pieces > 0 ? t('chain.namePieces', { name: chainNameOf(chain), count: facts.pieces }) : chainNameOf(chain)}
              </h2>
              <span className="fw-ch-hero-row">
                {place ? (
                  <span className={`fw-dept-chip fw-ch-life ${departmentToneClass(toneOf(place))}`}>
                    <span className="fw-dept-dot" aria-hidden>
                      <Route />
                    </span>
                    <span className="fw-dept-name">{place.name}</span>
                  </span>
                ) : chain.order ? (
                  <StateChip life={chain.order.life} />
                ) : null}
                <span className="fw-ch-hero-facts">
                  {[t('chain.one'), t('chain.models', { count: facts.models }), t('chain.lots', { count: facts.lots }), ...(facts.bundle ? [t('chain.bundles', { count: facts.bundle })] : [])].join(' · ')}
                </span>
              </span>
              {chain.steps.length > 0 ? (
                <span className="fw-ch-hero-bar" aria-hidden>
                  {chain.steps.map((step) => (
                    <i key={step.operationId} className={departmentToneClass(toneOf(step))}>
                      <b style={{ inlineSize: `${stepShare(step, facts.pieces)}%` }} />
                    </i>
                  ))}
                </span>
              ) : null}
            </div>
          </section>
          {chain.lots.length === 0 ? (
            <EmptyState icon={<Route aria-hidden />} title={t('chain.noLots')} description={t('chain.noLotsHint')} />
          ) : (
            <section className="fw-ch-card" aria-labelledby="fw-ch-matrix">
              <div className="fw-ch-cardhead">
                <h2 id="fw-ch-matrix" className="fw-ch-cardtitle">
                  {t('chain.matrix')}
                </h2>
                <span className="fw-ch-muted">{t('chain.legend')}</span>
              </div>
              <div className="fw-ch-frame">
                <table className="fw-ch-table">
                  <caption className="nds-vh">{t('chain.caption', { name: chain.line.name })}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="fw-ch-lot">
                        {t('chain.lot')}
                      </th>
                      {chain.steps.map((step, index) => (
                        <th key={step.operationId} scope="col" className={departmentToneClass(toneOf(step))} data-slowest={step.slowest || undefined}>
                          <span className="fw-ch-head">
                            <span className="fw-ch-no">{index + 1}</span>
                            <span className="fw-ch-stepname">{step.name}</span>
                          </span>
                          <span className="fw-ch-total">
                            {step.done} / {facts.pieces}
                          </span>
                          {step.slowest ? (
                            <span className="fw-ch-slow">
                              <Hourglass aria-hidden /> {t('chain.slowWord', { count: step.waiting })}
                            </span>
                          ) : null}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {chain.lots.map((lot) => (
                      <tr key={lot.workOrderSizeId}>
                        <th scope="row" className="fw-ch-lot">
                          <span className="fw-ch-lotrow">
                            {lot.picture ? <OrderPic id={lot.workOrderSizeId} number={lot.model} picture={lot.picture} size="line" /> : null}
                            <span>
                              <span className="fw-ch-model">{lot.model}</span> <span className="fw-ch-size">{lot.size}</span>
                              {lot.quantity !== undefined ? <span className="fw-ch-pieces">{t('chain.pieces', { count: lot.quantity })}</span> : null}
                            </span>
                          </span>
                        </th>
                        {chain.steps.map((step) => {
                          const cell = cellOf(lot, step.operationId)
                          const full = cellFull(lot, cell.done)
                          return (
                            <td key={step.operationId}>
                              <span className={`fw-ch-cell ${departmentToneClass(toneOf(step))}`} data-full={full || undefined} data-part={(!full && cell.done > 0) || undefined}>
                                {full ? <Check aria-hidden className="fw-ch-tick" /> : null}
                                <b>{cell.done}</b>
                                {lot.quantity !== undefined ? <span className="fw-ch-of">/ {lot.quantity}</span> : null}
                                {cell.waiting > 0 ? <span className="nds-vh">{t('chain.waiting', { count: cell.waiting })}</span> : null}
                                <i style={{ inlineSize: `${cellShare(lot, cell.done)}%` }} aria-hidden />
                              </span>
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {slow ? (
                <p className="fw-ch-muted">
                  <Hourglass aria-hidden className="fw-ch-icon" /> {t('chain.slowest', { no: slow.index + 1, step: slow.step.name, count: slow.step.waiting })}
                </p>
              ) : null}
            </section>
          )}
        </>
      ) : null}
    </div>
  )
}
