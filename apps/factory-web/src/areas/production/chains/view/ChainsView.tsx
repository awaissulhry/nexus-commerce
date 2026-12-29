'use client'

import { Check, Hourglass, Plus, Route, RotateCcw, Shirt } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Select } from '@nexus/ui/primitives'
import { departmentToneClass, departmentToneOf } from '../../../../lib/department/model'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { cardPictureOf } from '../../baskets/model'
import { PageBand } from '../../baskets/parts/PageBand'
import type { Chain, ChainBehalf, ChainLine, ChainPicture } from '../api'
import { CHAINS_NAMESPACE, cellFull, cellOf, cellShare, chainCodeLineOf, chainFacts, chainNameOf, chainPicturesOf, chainPlaceOf, chainToneOf, countBarOf, countHeld, lotNameOf, madeOnChain, mayCount, selectionOf, stepShare, whoOf, type ChainSel, type Phrase } from '../model'
import { sized } from '../../../../lib/size'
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
 * owb-fl-lm16 (look row 30; P/lines.js chainMatrix `.lc` buttons, chainSelBar; lead 88's yes of 2026-11-29): an office person who may
 * count for someone at the chain's site (the read of who a count may name answered) taps a cell (a lot at a step: a button, pressed
 * while selected) and, under the table, "Tap a cell to count pieces at a step." becomes the cell's bar in the step's colour: its
 * picture, "model · size S · step", "n of N done · m wait from the step before", For whom (the person, or the chain's station) and
 * "+12 (a bundle)" · "All done" — each bundle one report on that person's behalf (the server's). owr-s5-2 step 4 (R6 D1; P/lines.js
 * chainSelBar `−b` with the undo icon ↻): "−12" stands first, only on the cell of this person's last count and only inside its Undo time
 * (the page says when: `takeBack`); −1 and +1 are not drawn (KEEP: a count is one report per bundle and step; piece pay comes from
 * them; a worker's count is taken back with the floor's own Undo). Anyone else reads the cells as before, with no hint.
 * owr-s5-17 (look row W-8 (1), (3); P/lines.js chainHead, chainMatrix, chainSelBar; the S5 lead's pick of 2026-11-30): an order still
 * Confirmed while its work stands on the chain is made on it too (model madeOnChain): the head wears the step it is at; with no picture
 * the garment sign. The card ends with the prototype's hint "Tap a cell to count pieces at a step." for a person who may count (KEEP:
 * only who may count reads the promise; a tap does nothing for anyone else) — never the "Slowest step: …" line the prototype has not
 * (the column head's red "n wait" flag says the slowest step).
 * owr-s5-20 step 10 (look S5-14 (1), (2); P/lines.js:15–17 chainSelBar; the lead's A of 2026-11-30): the bar offers the prototype's five
 * — "↺ −12 · −1 · +1 · +12 (a bundle) · All done" — on the EXISTING commands only (model countBarOf): ↺ −12 and −1 take back the office
 * person's OWN last count (chains/take-back, never a worker's), HELD with the reason while there is none on this cell (or, −1, when it was
 * more than one piece); +1 is the same count, only when a bundle is one piece (else held: a count is one whole bundle). For whom stays.
 */

/**
 * One order picture through the office picture part (the read holds its small address; nothing else is read). owr-s5-20 step 11b: a lot
 * with no picture draws the part's shirt mark (`picture` null), as the floor's lots now do.
 */
function OrderPic({ id, number, picture, size }: { readonly id: string; readonly number: string; readonly picture: ChainPicture | null; readonly size: 'board' | 'line' }) {
  const drawn = cardPictureOf(number, id, picture)
  return <RecordPicture source="order" recordId={id} number={number} picture={drawn?.picture ?? null} held={drawn?.held ?? null} size={size} />
}

export interface ChainsModel {
  readonly lines: readonly ChainLine[]
  readonly lineId: string | null
  readonly chain: Chain | null
  readonly state: 'loading' | 'ready' | 'failed'
  readonly problem: string | null
  /** owb-fl-lm16: who a count may name; null or absent: the reader may not count here (the cells stay read-only). */
  readonly behalf?: ChainBehalf | null
  /** owb-fl-lm16: the cell tapped. */
  readonly sel?: ChainSel | null
  /** owb-fl-lm16: the person or station picked for the count. */
  readonly who?: string | null
  readonly busy?: boolean
  /** owb-fl-lm16: what the last count said (it went; it stopped; it was refused), in words. */
  readonly note?: { readonly tone: 'success' | 'warning' | 'danger'; readonly said: Phrase; readonly why: Phrase | null } | null
  /** owr-s5-2 step 4: "−12" on the selected cell — this person's last count there, inside its Undo time; null or absent: none. */
  readonly takeBack?: { readonly pieces: number } | null
}

export interface ChainsCountActions {
  readonly onCell: (sel: ChainSel) => void
  readonly onWho: (id: string) => void
  readonly onCount: (all: boolean) => void
  /** owr-s5-2 step 4: "−12", the last count taken back. */
  readonly onTakeBack?: () => void
}

/** owr-s5-f2 (FLOOR finish audit row 5): a step's name in the reader's language (its own translation), else as the routing says it. */
function useStepName(): (step: Pick<Chain['steps'][number], 'name' | 'nameI18n'>) => string {
  const locale = useLocale()
  return (step) => step.nameI18n?.[locale]?.trim() || step.name
}

export function ChainsView({ model, onLine, onRetry, count }: { model: ChainsModel; onLine: (lineId: string) => void; onRetry: () => void; count?: ChainsCountActions }) {
  const t = useT(CHAINS_NAMESPACE)
  const stepName = useStepName()
  const behalf = model.behalf ?? null
  const counting = mayCount(behalf) && count !== undefined ? { behalf, actions: count } : null
  const chain = model.chain
  const facts = chain ? chainFacts(chain) : null
  const toneOf = (step: Chain['steps'][number]) => departmentToneOf(step.department?.tone)
  // owb-fl-lm11: an order made on the chain is where the chain is (P whereOf `chain`); its life chip and the card's edge say it.
  // owr-s5-17 (look row W-8 (1)): still Confirmed while its work stands on the line is made on it too (model madeOnChain).
  const place = chain && facts && madeOnChain(chain.order?.life) ? chainPlaceOf(chain, facts.pieces) : null
  const codeLine = chain ? chainCodeLineOf(chain) : null
  const pictures = chain ? chainPicturesOf(chain) : []
  const tone = chain ? chainToneOf(chain, place) : null
  return (
    <div className="fw-chains-page">
      <PageBand title={t('chain.title')} line={t('chain.line')} />
      {model.lines.length > 1 ? (
        <div className="fw-chains-bar">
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
      {model.state === 'loading' ? <p className="fw-chains-muted">{t('chain.loading')}</p> : null}
      {model.state === 'ready' && model.lines.length === 0 ? <EmptyState icon={<Route aria-hidden />} title={t('chain.noLines')} description={t('chain.noLinesHint')} /> : null}
      {model.state === 'ready' && chain && facts ? (
        <>
          <section className={`fw-chains-hero${tone ? ` ${departmentToneClass(tone)}` : ''}`} data-tone={tone ? '' : undefined} data-pictures={pictures.length > 0 || undefined} aria-labelledby="fw-ch-name">
            {pictures.length > 0 ? (
              <span className="fw-chains-pics">
                {pictures.map((picture) => (
                  <OrderPic key={picture.fileId} id={picture.fileId} number={chain.order?.number ?? chain.line.name} picture={picture} size="board" />
                ))}
              </span>
            ) : (
              // owr-s5-17 (look row W-8 (1); P/ui.js orderPics: the order's garment pictures): no picture, the garment sign
              <span className="fw-chains-hero-icon" aria-hidden>
                <Shirt />
              </span>
            )}
            <div className="fw-chains-hero-text">
              {codeLine ? <span className="fw-chains-hero-code">{codeLine}</span> : null}
              <h2 id="fw-ch-name" className="fw-chains-hero-name">
                {facts.pieces > 0 ? t('chain.namePieces', { name: chainNameOf(chain), count: facts.pieces }) : chainNameOf(chain)}
              </h2>
              <span className="fw-chains-hero-row">
                {place ? (
                  <span className={`fw-dept-chip fw-chains-life ${departmentToneClass(toneOf(place))}`}>
                    <span className="fw-dept-dot" aria-hidden>
                      <Route />
                    </span>
                    <span className="fw-dept-name">{place.name}</span>
                  </span>
                ) : chain.order ? (
                  <StateChip life={chain.order.life} />
                ) : null}
                <span className="fw-chains-hero-facts">
                  {[t('chain.one'), t('chain.models', { count: facts.models }), t('chain.lots', { count: facts.lots }), ...(facts.bundle ? [t('chain.bundles', { count: facts.bundle })] : [])].join(' · ')}
                </span>
              </span>
              {chain.steps.length > 0 ? (
                <span className="fw-chains-hero-bar" aria-hidden>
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
            <section className="fw-chains-card" aria-labelledby="fw-ch-matrix">
              <div className="fw-chains-cardhead">
                <h2 id="fw-ch-matrix" className="fw-chains-cardtitle">
                  {t('chain.matrix')}
                </h2>
                <span className="fw-chains-muted">{t('chain.legend')}</span>
              </div>
              <div className="fw-chains-frame">
                <table className="fw-chains-table">
                  <caption className="nds-vh">{t('chain.caption', { name: chain.line.name })}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="fw-chains-lot">
                        {t('chain.lot')}
                      </th>
                      {chain.steps.map((step, index) => (
                        <th key={step.operationId} scope="col" className={departmentToneClass(toneOf(step))} data-slowest={step.slowest || undefined}>
                          <span className="fw-chains-head">
                            <span className="fw-chains-no">{index + 1}</span>
                            <span className="fw-chains-stepname">{stepName(step)}</span>
                          </span>
                          <span className="fw-chains-total">
                            {step.done} / {facts.pieces}
                          </span>
                          {step.slowest ? (
                            <span className="fw-chains-slow">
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
                        <th scope="row" className="fw-chains-lot">
                          <span className="fw-chains-lotrow">
                            {/* owr-s5-20 step 11b (look W-8 (2b)): every lot its model's picture (or the shirt mark) and the model's name */}
                            <OrderPic id={lot.workOrderSizeId} number={lotNameOf(lot)} picture={lot.picture ?? null} size="line" />
                            <span>
                              <span className="fw-chains-model">{lotNameOf(lot)}</span> <span className="fw-chains-size">{sized(lot.size)}</span>
                              {lot.quantity !== undefined ? <span className="fw-chains-pieces">{t('chain.pieces', { count: lot.quantity })}</span> : null}
                            </span>
                          </span>
                        </th>
                        {chain.steps.map((step) => {
                          const cell = cellOf(lot, step.operationId)
                          const full = cellFull(lot, cell.done)
                          const inner = (
                            <>
                              {full ? <Check aria-hidden className="fw-chains-tick" /> : null}
                              <b>{cell.done}</b>
                              {lot.quantity !== undefined ? <span className="fw-chains-of">/ {lot.quantity}</span> : null}
                              {cell.waiting > 0 ? <span className="nds-vh">{t('chain.waiting', { count: cell.waiting })}</span> : null}
                              <i style={{ inlineSize: `${cellShare(lot, cell.done)}%` }} aria-hidden />
                            </>
                          )
                          const look = { className: `fw-chains-cell ${departmentToneClass(toneOf(step))}`, 'data-full': full || undefined, 'data-part': (!full && cell.done > 0) || undefined }
                          const on = model.sel?.workOrderSizeId === lot.workOrderSizeId && model.sel?.operationId === step.operationId
                          return (
                            <td key={step.operationId}>
                              {counting ? (
                                <button
                                  type="button"
                                  {...look}
                                  aria-pressed={on}
                                  aria-label={t('sel.cell', { model: lotNameOf(lot), size: lot.size, step: stepName(step), done: cell.done, quantity: lot.quantity ?? '—' })}
                                  onClick={() => counting.actions.onCell({ workOrderSizeId: lot.workOrderSizeId, operationId: step.operationId })}
                                >
                                  {inner}
                                </button>
                              ) : (
                                <span {...look}>{inner}</span>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {counting ? <SelBar chain={chain} model={model} behalf={counting.behalf} actions={counting.actions} /> : null}
            </section>
          )}
        </>
      ) : null}
    </div>
  )
}

/**
 * owb-fl-lm16 (P/lines.js chainSelBar): under the table, the hint until a cell is tapped; then the cell's bar in the step's colour —
 * its picture, "model · size S · step", "n of N done · m wait from the step before", For whom, "+12 (a bundle)" and "All done" (held,
 * with the reason said, while nobody is picked, the cell is full or a count is on its way); then what the last count said.
 */
function SelBar({ chain, model, behalf, actions }: { readonly chain: Chain; readonly model: ChainsModel; readonly behalf: ChainBehalf; readonly actions: ChainsCountActions }) {
  const t = useT(CHAINS_NAMESPACE)
  const stepName = useStepName()
  const selected = selectionOf(chain, model.sel ?? null)
  const note = model.note ? (
    <p className={`fw-chains-note fw-chains-note-${model.note.tone}`} role="status">
      {[t(model.note.said.key, model.note.said.values), ...(model.note.why ? [t(model.note.why.key, model.note.why.values)] : [])].join(' ')}
    </p>
  ) : null
  if (!selected) {
    return (
      <>
        <p className="fw-chains-muted fw-chains-hint">{t('sel.hint')}</p>
        {note}
      </>
    )
  }
  const who = whoOf(behalf, model.who ?? null)
  const held = countHeld(behalf, who, selected, model.busy === true)
  const heldReason = held ? t(held) : null
  // owr-s5-20 step 10: the five of the prototype's bar; the take-back only with the page's offer of the office's own last count.
  const bar = countBarOf(selected.bundle, model.takeBack && actions.onTakeBack ? model.takeBack : null)
  const phrase = (said: Phrase): string => t(said.key, said.values)
  const takeBack = () => actions.onTakeBack?.()
  const tone = departmentToneClass(departmentToneOf(selected.step.department?.tone))
  const facts = [t('sel.done', { done: selected.done, quantity: selected.quantity ?? '—' }), ...(selected.waiting !== null ? [t('sel.wait', { n: selected.waiting })] : [])].join(' · ')
  return (
    <>
      <div className={`fw-chains-sel ${tone}`} role="group" aria-labelledby="fw-chains-sel-name">
        <OrderPic id={selected.lot.workOrderSizeId} number={lotNameOf(selected.lot)} picture={selected.lot.picture ?? null} size="line" />
        <div className="fw-chains-sel-text">
          <span id="fw-chains-sel-name" className="fw-chains-sel-name">
            {t('sel.name', { model: lotNameOf(selected.lot), size: selected.lot.size, step: stepName(selected.step) })}
          </span>
          <span className="fw-chains-sel-facts">{facts}</span>
        </div>
        <Field label={t('sel.who')} htmlFor="fw-ch-who">
          <Select id="fw-ch-who" value={who ?? ''} onChange={(event) => actions.onWho(event.target.value)}>
            <option value="" disabled>
              {t(behalf.subject === 'STATION' ? 'sel.whoPickStation' : 'sel.whoPick')}
            </option>
            {behalf.who.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </Field>
        <span className="fw-chains-sel-acts">
          <Button heldReason={model.busy ? t('sel.busy') : bar.minusBundle ? phrase(bar.minusBundle) : null} aria-label={t('sel.takeBackLabel', { count: bar.pieces })} onClick={takeBack}>
            <RotateCcw aria-hidden /> {t('sel.takeBack', { count: bar.pieces })}
          </Button>
          <Button heldReason={model.busy ? t('sel.busy') : bar.minusOne ? phrase(bar.minusOne) : null} aria-label={t('sel.takeBackLabel', { count: 1 })} onClick={takeBack}>
            {t('sel.takeBack', { count: 1 })}
          </Button>
          <Button heldReason={heldReason ?? (bar.plusOne ? phrase(bar.plusOne) : null)} onClick={() => actions.onCount(false)}>
            {t('sel.plus', { count: 1 })}
          </Button>
          <Button className="fw-chains-tone" heldReason={heldReason} onClick={() => actions.onCount(false)}>
            <Plus aria-hidden /> {selected.bundle ? t('sel.bundle', { count: selected.bundle }) : t('sel.bundleWord')}
          </Button>
          <Button heldReason={heldReason} onClick={() => actions.onCount(true)}>
            <Check aria-hidden /> {t('sel.all')}
          </Button>
        </span>
      </div>
      {note}
    </>
  )
}
