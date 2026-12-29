'use client'

import { Check, CircleAlert, Hourglass, Plus, RotateCcw, Route, Shirt, User, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, departmentToneOf, type DepartmentTone } from '../../../lib/department/model'
import { useT } from '../../../lib/i18n/provider'
import { StateChip } from '../../../lib/order-cells/view/StateChip'
import { BasketPic } from '../../basket/parts'
import { FloorState } from '../../frame/view/FloorState'
import { FloorEmpty, ToneChip } from '../../leader/view/parts'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { OnlyNamedHere, useNamedShort } from '../../tasks/shared/view/OnlyNamed'
import type { FloorChain } from '../api'
import { chainBundleOf, chainCustomerOf, chainNameOf, chainPicturesOf, chainPieces, chainPlaceOf, chainToneOf, lotAt, lotNameOf, plusOf, undoOpen, type LastReport } from '../model'
import '../../leader/leader.css'
import '../../board/board.css'
import '../chain-pictures.css'
import { ChainStepName } from './ChainStepName' // owr-s5-f2: a step's name in the floor's language (Urdu over English)
import { sized } from '../../../lib/size'

/**
 * owb-fl9 step 3, owb-fl-lm3b (look match: design § 4.8; P/lines.js chainHead + chainSteps; P/css/v2.css .herocard, .dchip, .lotrow) —
 * a chain on the floor: the chain's head card (its name · pieces, "One chain · n models · n size lots", a bar a step in the step's
 * colour), the steps as round chips that wrap (number, name, done of all; the open one in its tint), the open step's head (its name,
 * done of all, the slowest says "Slowest" and how many wait), then ONE step's lots as big rows: the size in a dark box, the model, done
 * of pieces, what waits, a bar, **+12** (one report of the cell's next bundle) and **−12** (the worker's own Undo of that report: two
 * minutes; otherwise held, with its reason). Never colour alone.
 * owb-fl-lm7 (P/lines.js chainSteps): a chip and the open step's head say the STEP's own name ("Sleeves and finish"), never the
 * department's; the open step's head adds "Mine" when it is this device's step (the page opens on it).
 * owb-fl-lm8 (look row 31; P/lines.js chainHead): the head card shows the line's model pictures on top (its orders' pictures, as
 * the floor may see them) and its customers' CODE above the name; each lot row its model's picture first.
 * owb-fl-lm11 (look row 31; P/lines.js chainHead): the head's name is the chain's ORDER's subject · pieces when every lot is one
 * order's (else the line's name), its life chip sits beside the facts (made on the chain: the step it is at, in that step's colour,
 * also the card's edge) and the facts end "· bundles of n"; a lot says "done / pieces" and +n / −n with one bundle's pieces.
 * owb-fl-lm12 (look row 31; P/ui.js lifeChip0): the head's life chip always shows when the chain names its order — made on the chain,
 * the step it is at with the route icon in that step's solid disc; else the order's life word ("Confirmed"), the office page's same
 * StateChip (lib/order-cells). A held +n (a full lot) or −n draws the prototype's held look: dashed, grey, not faded.
 * owb-fl-lm12b (P v2.css `.chip`): that chip is ONE size in every state, 12 px and 24 px high (chain-pictures.css).
 * owb-fl-lm14 (look row 31; P/lines.js chainHead `orderPics(o, 84)` + `.herocard t-<lifeTone>`, chainSteps `pic(…, 72)`; P v2.css `.fl
 * .small, .fl .chip`): the head's pictures 84 px wide and 105 high, a lot's 72 px; the customer's code, the facts and the life chip
 * 13 px, the name 24 px; the card's top edge and a soft wash are the order's life colour (made on the chain: the step it is at;
 * Confirmed: emerald), never the default blue for an order not yet made (chain-pictures.css, board.css).
 * owr-s5-17 (look row W-8 (1), (2); P/lines.js chainHead, chainSteps; P v2.css `.lotrows`, `.lotrow`, `.lotacts`): an order still
 * Confirmed while its work stands on the chain is made on it too (model MADE_ON_CHAIN): the head wears the step it is at; with no
 * picture the garment sign; on a tablet or a PC (720 px and wider) a lot's +n / −n stand one under the other at its right, the lots
 * in columns of at least 340 px (three a row at 1440); on a phone they stay side by side under it (chain-pictures.css).
 */

export interface ChainModel {
  readonly lineId: string | null
  readonly chain: FloorChain | null
  readonly step: string | null
  readonly state: 'loading' | 'ready' | 'failed'
  readonly online: boolean
  readonly last: LastReport | null
  readonly now: number
  /** The lot being reported (its +12 waits). */
  readonly busy: string | null
  readonly problem: string | null
  /** owb-fl-lm7: this device's step (its head says "Mine"); null: none. */
  readonly mine?: string | null
  /** owb-fl-lm7: a phone looks for the site's chain with a step in its department: 'busy' while it looks, 'failed' when it could not. */
  readonly searching?: 'busy' | 'failed' | null
}

export type ChainAction = { readonly type: 'step'; readonly operationId: string } | { readonly type: 'plus'; readonly workOrderSizeId: string } | { readonly type: 'minus' } | { readonly type: 'retry' }

export function ChainView({ model, onAction }: { model: ChainModel; onAction: (action: ChainAction) => void }) {
  const t = useT('floor-board')
  const named = useNamedShort()
  if (model.searching === 'busy') return <FloorState tone="info" icon={<Route />} title={t('loading')} busy />
  if (model.searching === 'failed')
    return (
      <FloorState tone="warning" icon={<WifiOff />} title={t('failed')}>
        <FloorButton variant="secondary" onClick={() => onAction({ type: 'retry' })}>
          {t('retry')}
        </FloorButton>
      </FloorState>
    )
  if (!model.lineId) return <FloorEmpty icon={<Route />} title={t('chain.noLineTitle')} next={t('chain.noLine')} />
  if (model.state === 'loading') return <FloorState tone="info" icon={<Route />} title={t('loading')} busy />
  if (model.state === 'failed' || !model.chain)
    return (
      <FloorState tone="warning" icon={<WifiOff />} title={t('failed')}>
        <FloorButton variant="secondary" onClick={() => onAction({ type: 'retry' })}>
          {t('retry')}
        </FloorButton>
      </FloorState>
    )
  const chain = model.chain
  const step = chain.steps.find((entry) => entry.operationId === model.step) ?? chain.steps[0]
  // owr-a-gh-floor-pages (S2's visual review V15-P04): a chain with no steps yet still says which chain it is.
  if (!step)
    return (
      <>
        <h2 className="fw-fc-hero-name">{chainNameOf(chain)}</h2>
        <FloorEmpty icon={<Route />} title={t('chain.noSteps')} next={t('chain.noStepsNext')} />
      </>
    )
  const pieces = chainPieces(chain)
  const models = new Set(chain.lots.map((lot) => lot.model)).size
  const toneOf = (entry: FloorChain['steps'][number]): DepartmentTone => departmentToneOf(entry.department?.tone)
  const stepTone = toneOf(step)
  const customer = chainCustomerOf(chain)
  const pictures = chainPicturesOf(chain)
  const bundle = chainBundleOf(chain)
  const place = chainPlaceOf(chain)
  const name = chainNameOf(chain)
  const tone = chainToneOf(chain, place)
  return (
    <div className="fw-floor-stack fw-fb fw-fc">
      <section className={`fw-fc-hero${tone ? ` ${departmentToneClass(tone)}` : ''}`} data-pictures={pictures.length > 0 || undefined} data-tone={tone ? '' : undefined} aria-labelledby="fw-fc-name">
        {pictures.length > 0 ? (
          <span className="fw-fc-pics">
            {pictures.map((picture) => (
              <BasketPic key={picture.fileId} id={picture.fileId} code={chain.line.name} picture={picture} size="board" now={model.now} />
            ))}
          </span>
        ) : (
          // owr-s5-17 (look row W-8 (1); P/ui.js orderPics: the order's garment pictures): with no picture the garment sign, the floor's
          // one no-picture mark (as the help and Steps windows), never the chain sign
          <span className="fw-fc-hero-icon" aria-hidden="true">
            <Shirt />
          </span>
        )}
        <span className="fw-fc-hero-text">
          {customer ? <bdi className="fw-fc-cust">{customer}</bdi> : null}
          <h2 id="fw-fc-name" className="fw-fc-hero-name">
            {pieces > 0 ? t('chain.namePieces', { name, count: pieces }) : name}
          </h2>
          <span className="fw-fc-hero-row">
            {place ? (
              <ToneChip tone={toneOf(place)} icon={<Route />} className="is-small fw-fc-life">
                <bdi>{place.name}</bdi>
              </ToneChip>
            ) : chain.order ? (
              <StateChip life={chain.order.life} />
            ) : null}
            <span className="fw-fc-hero-facts">{[t('chain.one'), t('chain.models', { count: models }), t('chain.lots', { count: chain.lots.length }), ...(bundle !== null ? [t('chain.bundles', { count: bundle })] : [])].join(' · ')}</span>
          </span>
          <span className="fw-fc-hero-bar" aria-hidden="true">
            {chain.steps.map((entry) => (
              <i key={entry.operationId} className={departmentToneClass(toneOf(entry))}>
                <b style={{ inlineSize: `${pieces > 0 ? Math.min(100, Math.round((entry.done / pieces) * 100)) : 0}%` }} />
              </i>
            ))}
          </span>
        </span>
      </section>
      <OnlyNamedHere on={chain.lots.some((lot) => lot.onlyNamed)} />
      <div className="fw-fc-chainsteps" role="group" aria-label={t('chain.steps')}>
        {chain.steps.map((entry, index) => (
          <FloorButton key={entry.operationId} className={`fw-fb-dchip ${departmentToneClass(toneOf(entry))}`} aria-pressed={entry.operationId === step.operationId} onClick={() => onAction({ type: 'step', operationId: entry.operationId })}>
            <span className="fw-ld-disc">{index + 1}</span>
            <bdi className="fw-fb-dchip-name">
              <ChainStepName step={entry} />
            </bdi>
            <span className="fw-fb-dchip-count">{`${entry.done}/${pieces}`}</span>
          </FloorButton>
        ))}
      </div>
      <div className={`fw-ld-sec ${departmentToneClass(stepTone)}`}>
        <h2 className="fw-ld-sec-title">
          <bdi>
            <ChainStepName step={step} />
          </bdi>
        </h2>
        <span className="fw-ld-sec-count">{`${step.done} / ${pieces}`}</span>
        {/* owr-s5-20 step 11 (look W-8 (4); P/lines.js: the slowest step is said in the office only): no "Slowest step" chip on the floor */}
        {model.mine === step.operationId ? (
          <ToneChip tone={stepTone} icon={<User />}>
            {t('chain.mine')}
          </ToneChip>
        ) : null}
      </div>
      {!model.online ? (
        <TaskLine tone="warning" icon={<WifiOff />}>
          {t('chain.offline')}
        </TaskLine>
      ) : null}
      {model.problem ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {model.problem}
        </TaskLine>
      ) : null}
      <ul className="fw-fc-lots">
        {chain.lots.map((lot) => {
          const cell = lotAt(lot, step.operationId)
          const plus = plusOf(lot)
          const canUndo = undoOpen(model.last, lot.workOrderSizeId, step.operationId, model.now)
          const held = !model.online ? t('chain.offline') : model.busy ? t('chain.sending') : null
          const back = canUndo && model.last ? model.last.quantity : plus
          return (
            // owr-s5-20 step 11 (look W-8 (2b); P/lines.js chainSteps `pic(…, 72)` + the model's name): every lot wears its model's
            // picture — the picture part's shirt mark when its order has none — and is named by the model ("Hoodie"), not the item label.
            <li key={lot.workOrderSizeId} className={`fw-fc-lot ${departmentToneClass(stepTone)}`} data-full={cell.full || undefined} data-picture>
              <span className="fw-fc-lotpic">
                <BasketPic id={lot.workOrderSizeId} code={named(lotNameOf(lot))} picture={lot.picture ?? null} size="board" now={model.now} />
              </span>
              <div className="fw-fc-lottext">
                <span className="fw-fc-lothead">
                  <span className="fw-fc-size">{sized(lot.size)}</span>
                  <span className="fw-fc-model">{named(lotNameOf(lot))}</span>
                </span>
                <span className="fw-fc-count">
                  <b>{cell.done}</b>
                  {lot.quantity !== undefined ? <span className="fw-fc-of"> / {lot.quantity}</span> : null}
                  {cell.waiting > 0 ? (
                    <ToneChip tone="slate" icon={<Hourglass />} className="is-small">
                      <span className="nds-vh">{t('chain.waiting', { count: cell.waiting })}</span>
                      <span aria-hidden="true">{cell.waiting}</span>
                    </ToneChip>
                  ) : null}
                  {cell.full ? (
                    <ToneChip tone="emerald" icon={<Check />} className="is-small">
                      <span className="nds-vh">{t('chain.full')}</span>
                    </ToneChip>
                  ) : null}
                </span>
                {lot.quantity !== undefined && lot.quantity > 0 ? (
                  <span className="fw-fc-bar" aria-hidden="true">
                    <i style={{ inlineSize: `${Math.min(100, Math.round((cell.done / lot.quantity) * 100))}%` }} />
                  </span>
                ) : null}
              </div>
              <div className="fw-fc-acts">
                <FloorButton size="lg" className="fw-fc-plus" icon={<Plus />} heldReason={cell.full ? t('chain.full') : held} onClick={() => onAction({ type: 'plus', workOrderSizeId: lot.workOrderSizeId })}>
                  {plus !== null ? `+${plus}` : t('chain.plusBundle')}
                </FloorButton>
                <FloorButton
                  size="lg"
                  className="fw-fc-minus"
                  icon={<RotateCcw />}
                  aria-label={canUndo && model.last ? t('chain.undoLabel', { count: model.last.quantity, code: model.last.bundleCode }) : undefined}
                  heldReason={canUndo ? null : t('chain.undoOnly')}
                  onClick={() => onAction({ type: 'minus' })}
                >
                  {back !== null ? `−${back}` : t('chain.minusBundle')}
                </FloorButton>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
