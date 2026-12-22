'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import Link from 'next/link'
import { Check, CircleAlert, Hand, History, Hourglass, Image as ImageIcon, Package, Printer, ShoppingBag } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { departmentIconOf } from '../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { rightRef } from '../../../../lib/i18n/rights'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { HAND_ACT_ICON } from '../../../../lib/team-hand/icons'
import { handActsOf, type HandBasket, type HandPerson } from '../../../../lib/team-hand/model'
import { HAND_ACTS_NS, heldLines } from '../../../../lib/team-hand/words'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { BEHALF_RIGHT, GIVE_RIGHT, HAND_NS, type HandCan, type HandChip } from '../../hand/model'
import { PersonChips } from '../../hand/view/PersonChips'
import type { BasketRead, BoardCard, MoveReason } from '../api'
import { MOVE_REASONS } from '../api'
import { BASKETS_NAMESPACE, basketWordsOf, customerWords, departmentOf, leatherWordOf, moveRow, orderHref, windowNumberOf, type MoveTarget } from '../model'
import '../../../../lib/dept-solid/dept-solid.css'
import { basketNameOf } from '../../../../lib/production/basket-name'

/**
 * owb-fl9 step 1, owb-fl-lm3b (look match: P/office.js modal 'basket'; P/ui.js basketCardPrint) — the basket window, centred (a bottom
 * sheet on a phone):
 *   the head      the window's tinted icon tile (the shell's, owb-of-lm6) and "Basket B-…"
 *   the basket    its picture, its label, the order · customer · leather, where it is (its department's chip)
 *                 and who has it · **Design page** · **Open the order** · **Problem solved** (today's call answer)
 *   Omar has it   S5 N25 (owner round 2026-12-17; picture office-basket): Start for · Done for · Take back · History of this basket; the head
 *                 says "Given · Omar · 10:02 by Tilde" while they have not started
 *   Move it to    EVERY department of ITS route in order, the one it is at filled in its colour, then Ready to ship (back asks why:
 *                 Work again · Moved by mistake · Other; Ready to ship waits until the last step is done)
 *   Give it to    the site's people (names only, where the site names workers), each with what they do now; the one who has it marked
 *   Its card      **Print its card and pages again…** (S3's window) and the card as it is printed: the QR of its code, its number, its
 *                 words, the customer's code and due day, its picture, the departments of its route (with their Urdu names)
 * A person without the right reads the basket.
 * owb-fl-lm7 (P/office.js `.modal.wide`, 860 px): the window is the DS's wide size (xl), not lg (660 px).
 * owb-fl-lm11 (look rows 28, 29; P/office.js the basket window, P/ui.js basketCardPrint): the read names what the basket is made of
 * (`words.leather`), so its big line says the label only (`.b.big`), the facts line "order no. · customer · leather" ("Leather not
 * decided yet" when it names nothing) and the card "label · leather" ("Leather: not decided yet").
 */

export interface BasketWindowModel {
  readonly card: BoardCard
  readonly read: BasketRead | null
  readonly state: 'loading' | 'ready' | 'failed'
  readonly prefix: string
  readonly can: { readonly move: boolean; readonly back: boolean; readonly solve: boolean; readonly give: boolean; readonly printAgain: boolean }
  /** `state` null: what they do now is not known (the board's list only). */
  readonly people: readonly (Omit<HandChip, 'state'> & { readonly state: HandChip['state'] | null })[]
  /** S5 N25: who has it now, as the hand acts take it; null: nobody (or a site that names nobody). */
  readonly holder?: { readonly person: HandPerson; readonly basket: HandBasket; readonly can: HandCan } | null
  /** Who had what, of this basket; null: not the reader's to see. */
  readonly historyHref?: string | null
  /** A move back waits for its reason. */
  readonly backTo: MoveTarget | null
  readonly busy: boolean
  /** The words of the last refusal or failure (null: none). */
  readonly problem: string | null
  /** What just happened (null: nothing yet). */
  readonly done: string | null
  /** The QR of the basket's code (an image address), once drawn; null: not yet. */
  readonly qr?: string | null
}

export interface BasketWindowActions {
  readonly onClose: () => void
  readonly onMove: (target: MoveTarget) => void
  readonly onReason: (reason: MoveReason) => void
  readonly onSolve: () => void
  readonly onGive: (person: Pick<HandChip, 'key' | 'label'>) => void
  readonly onHand: (act: 'start' | 'done' | 'takeBack') => void
  readonly onPrintAgain: () => void
}

/** A department as the "Move it to" row says it: its number and its short name. */
function MoveWords({ dept, name }: { readonly dept: Department | null; readonly name: string }) {
  return dept ? (
    <>
      <span className="fw-bb-mno">{dept.no}</span>
      {dept.shortName}
    </>
  ) : (
    <>{name}</>
  )
}

export function BasketWindow({ model, actions }: { model: BasketWindowModel; actions: BasketWindowActions }) {
  const t = useT(BASKETS_NAMESPACE)
  const locale = useLocale()
  const { card, read } = model
  const orderId = card.salesOrderId ?? read?.basket.salesOrderId ?? null
  const steps = read?.route.steps ?? []
  const place = read?.place?.operationId ?? card.step?.operationId ?? null
  // owr-s5-ov-c4-web (C42): the route right (`can.back`) offers Ready to ship before the last report; the API asks the reason.
  const row = moveRow(steps, place, { passPackFirst: model.can.back })
  const problem = read?.flags?.problem ?? card.flags?.problem ?? null
  const picture = read?.picture?.src ?? card.picture?.src ?? null
  const hereDept = card.step?.department ? departmentOf(card.step.department, locale) : null
  // owb-fl-lm11: the big line is the label only (P `.b.big`); the card says "label · leather" (P basketCardPrint `.cl`).
  const title = read?.basket.words?.label?.trim() || null
  const words = basketWordsOf(read ? { label: read.basket.words?.label ?? null, leather: leatherWordOf(read.basket.words?.leather, t('window.cardLeatherNone')) } : null)
  // owb-fl-lm8 (look row 29): the order's office number first (the work order's only where the basket has no order).
  const facts = [windowNumberOf(read), customerWords(card, 'office'), leatherWordOf(read?.basket.words?.leather, t('window.leatherNone'))].filter((part): part is string => Boolean(part))
  const due = read?.basket.due ? new Date(read.basket.due) : null
  const dueWords = due && !Number.isNaN(due.getTime()) ? due.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' }) : null
  const tiles = steps.filter((step) => step.state !== 'SKIPPED' && step.department).map((step) => ({ key: step.operationId, dept: departmentOf(step.department!, locale), ur: step.department!.nameI18n?.ur ?? null }))

  return (
    <WindowShell
      open
      onClose={actions.onClose}
      title={t('window.title', { code: basketNameOf(card.code) })}
      icon={Package}
      tone="cyan"
      size="xl"
      width={860}
      closeHeld={model.busy ? t('window.busy') : null}
    >
      <div className="fw-bb-window">
        <div className="fw-bb-whead">
          <span className="fw-bb-wpic" aria-hidden>
            {picture ? <StoreImage src={picture} alt="" /> : <ImageIcon />}
          </span>
          <div className="fw-bb-wtext">
            {title ? <p className="fw-bb-wwords">{title}</p> : null}
            {facts.length > 0 ? <p className="fw-bb-wfacts">{facts.join(' · ')}</p> : null}
            <p className="fw-bb-wwhere">
              {hereDept ? <DeptChip dept={hereDept} /> : <span className={`fw-bb-flag ${departmentToneClass('emerald')}`}><Package aria-hidden /> {t('column.ready')}</span>}
              {card.worker?.name ? (
                <span className="fw-bb-worker">
                  <PeoplePicture source={{ name: card.worker.name }} size="sm" nameBeside />
                  <bdi>{card.worker.name}</bdi>
                </span>
              ) : null}
              {model.holder?.basket.state === 'GIVEN' ? <GivenChip holder={model.holder} /> : null}
            </p>
            <div className="fw-bb-wacts">
              {orderId ? (
                <Button size="sm" asChild>
                  <Link href={orderHref(model.prefix, orderId, 'files')}>
                    <ImageIcon aria-hidden /> {t('window.designPage')}
                  </Link>
                </Button>
              ) : null}
              {orderId ? (
                <Button size="sm" asChild>
                  <Link href={orderHref(model.prefix, orderId, 'production')}>
                    <ShoppingBag aria-hidden /> {t('window.openOrder')}
                  </Link>
                </Button>
              ) : null}
              {problem && model.can.solve ? (
                <Button size="sm" variant="primary" heldReason={model.busy ? t('window.busy') : null} onClick={actions.onSolve}>
                  <Check aria-hidden /> {t('window.solved')}
                </Button>
              ) : null}
              {model.historyHref && !model.holder ? <HistoryLink href={model.historyHref} /> : null}
            </div>
          </div>
        </div>

        {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
        {model.done ? <Banner tone="success" title={model.done} /> : null}

        {model.holder ? <HolderPart holder={model.holder} historyHref={model.historyHref ?? null} wait={model.busy ? t('window.busy') : null} onHand={actions.onHand} /> : null}

        <section className="fw-bb-wsec" aria-labelledby="fw-bb-move">
          <h3 id="fw-bb-move" className="fw-bb-wh">
            {t('window.moveTo')}
          </h3>
          {model.state === 'loading' ? (
            <p className="fw-bb-muted">
              <Hourglass aria-hidden className="fw-bb-icon" /> {t('window.loading')}
            </p>
          ) : null}
          {model.state === 'failed' ? (
            <p className="fw-bb-muted">
              <CircleAlert aria-hidden className="fw-bb-icon" /> {t('window.routeFailed')}
            </p>
          ) : null}
          {model.state === 'ready' ? (
            <>
              <div className="fw-bb-targets" role="group" aria-labelledby="fw-bb-move">
                {row.map((entry) => {
                  const dept = entry.step?.department ? departmentOf(entry.step.department, locale) : null
                  const label = entry.step ? <MoveWords dept={dept} name={entry.step.name} /> : (
                    <>
                      <Check aria-hidden /> {t('column.ready')}
                    </>
                  )
                  if (entry.here || !entry.target || !model.can.move) {
                    return (
                      <span key={entry.operationId ?? 'ready'} className={`fw-bb-mstep ${departmentToneClass(entry.step ? (dept?.tone ?? 'slate') : 'emerald')}`} data-here={entry.here || undefined} aria-current={entry.here ? 'step' : undefined}>
                        {label}
                      </span>
                    )
                  }
                  const target = entry.target
                  const held = model.busy ? t('window.busy') : target.held ? t('window.packFirst') : target.kind === 'BACK' && !model.can.back ? t('window.backLeader') : null
                  return (
                    <Button key={entry.operationId ?? 'ready'} size="sm" variant={model.backTo !== null && model.backTo.operationId === target.operationId ? 'tonal' : 'secondary'} heldReason={held} onClick={() => actions.onMove(target)}>
                      {label}
                    </Button>
                  )
                })}
              </div>
              <p className="fw-bb-muted">{model.can.move ? t('window.moveHint') : t('window.readOnly')}</p>
              {model.backTo ? (
                <div className="fw-bb-why" role="group" aria-label={t('window.why')}>
                  <span className="fw-bb-wh">{t('window.why')}</span>
                  {MOVE_REASONS.map((reason) => (
                    <Button key={reason} size="sm" variant="secondary" heldReason={model.busy ? t('window.busy') : null} onClick={() => actions.onReason(reason)}>
                      {t(`reason.${reason}`)}
                    </Button>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </section>

        {model.can.give && model.people.length > 0 ? (
          <section className="fw-bb-wsec" aria-labelledby="fw-bb-give">
            <h3 id="fw-bb-give" className="fw-bb-wh">
              {t('window.giveTo')}
            </h3>
            <PersonChips people={model.people} label={t('window.giveTo')} held={model.busy ? t('window.busy') : null} onGive={actions.onGive} />
          </section>
        ) : null}

        <section className="fw-bb-wsec" aria-labelledby="fw-bb-card">
          <div className="fw-bb-wsec-head">
            <h3 id="fw-bb-card" className="fw-bb-wh">
              {t('window.itsCard')}
            </h3>
            {model.can.printAgain && orderId ? (
              <Button size="sm" variant="secondary" onClick={actions.onPrintAgain}>
                <Printer aria-hidden /> {t('window.printAgain')}
              </Button>
            ) : null}
          </div>
          <div className="fw-bb-cardprev">
            <div className="fw-bb-cardprev-top">
              <span className="fw-bb-cardprev-qr">{model.qr ? <img src={model.qr} alt={t('window.qrOf', { code: basketNameOf(card.code) })} /> : null}</span>
              <span className="fw-bb-cardprev-text">
                <bdi className="fw-bb-cardprev-id">{basketNameOf(card.code)}</bdi>
                {words ? <span className="fw-bb-cardprev-words">{words}</span> : null}
                <span className="fw-bb-cardprev-due">{dueWords ? t('window.cardDue', { code: card.customer?.code ?? card.customerCode ?? '', date: dueWords }) : (card.customer?.code ?? card.customerCode ?? '')}</span>
              </span>
              <span className="fw-bb-cardprev-pic" aria-hidden>
                {picture ? <StoreImage src={picture} alt="" /> : <ImageIcon />}
              </span>
            </div>
            {tiles.length > 0 ? (
              <ul className="fw-bb-cardprev-tiles" aria-label={t('window.cardRoute')}>
                {tiles.map((tile) => {
                  const Icon = departmentIconOf(tile.dept.icon)
                  return (
                    <li key={tile.key} className={`fw-bb-cardprev-tile ${departmentToneClass(tile.dept.tone)}`}>
                      {Icon ? <Icon aria-hidden className="fw-bb-cardprev-icon" /> : null}
                      <span className="fw-bb-cardprev-name">
                        {tile.dept.no} {tile.dept.shortName}
                      </span>
                      {tile.ur ? (
                        <span className="fw-bb-cardprev-ur" dir="rtl" lang="ur">
                          {tile.ur}
                        </span>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </div>
        </section>
      </div>
    </WindowShell>
  )
}

type Holder = NonNullable<BasketWindowModel['holder']>

/** "Given · Omar · 10:02 by Tilde": it is theirs, not started. */
export function GivenChip({ holder: { person, basket } }: { readonly holder: Holder }) {
  const t = useT(HAND_NS)
  const locale = useLocale()
  const at = basket.give?.at ?? null
  const by = basket.give?.by?.trim().split(/\s+/)[0] ?? null
  const time = at ? formatTime(at, { locale }) : ''
  return (
    <span className={`fw-bb-flag ${departmentToneClass('violet')}`}>
      <Hand aria-hidden /> {at ? t(by ? 'basket.givenBy' : 'basket.given', { name: person.label, time, by: by ?? '' }) : t('basket.givenPlain', { name: person.label })}
    </span>
  )
}

/** "Omar has it": the hand acts on this basket. An act that cannot be done now keeps its place, held, and a line under them says why. */
export function HolderPart({ holder, historyHref, wait, onHand }: { readonly holder: Holder; readonly historyHref: string | null; readonly wait: string | null; readonly onHand: BasketWindowActions['onHand'] }) {
  const t = useT(HAND_NS)
  const th = useT(HAND_ACTS_NS)
  const { person, basket, can } = holder
  const { give: _give, ...acts } = handActsOf(person, basket, true) // "Give it to" below gives it to another
  const rightHeld = { start: can.behalf, done: can.behalf, takeBack: can.give }
  return (
    <section className="fw-bb-wsec" aria-labelledby="fw-bb-has">
      <h3 id="fw-bb-has" className="fw-bb-wh">
        {t('basket.has', { name: person.label })}
      </h3>
      <div className="fw-bb-targets" role="group" aria-labelledby="fw-bb-has">
        {(['start', 'done', 'takeBack'] as const).map((act) => (
          <Button
            key={act}
            size="sm"
            variant="secondary"
            className={act === 'takeBack' ? 'fw-hd-back' : undefined}
            heldReason={wait ?? (acts[act] ? th(`held.${acts[act]}`) : rightHeld[act] ? null : act === 'takeBack' ? t('right.give', { right: rightRef(GIVE_RIGHT) }) : t('right.behalf', { right: rightRef(BEHALF_RIGHT) }))}
            onClick={() => onHand(act)}
          >
            {HAND_ACT_ICON[act]} {th(`act.${act}`, { name: person.label })}
          </Button>
        ))}
        {historyHref ? <HistoryLink href={historyHref} /> : null}
      </div>
      {[...heldLines(acts, th), ...(basket.give?.wholeStep ? [t('basket.wholeStep')] : []), ...(basket.give ? [th('back.workGoesOn')] : [])].map((words) => (
        <p key={words} className="fw-bb-muted">
          {words}
        </p>
      ))}
    </section>
  )
}

function HistoryLink({ href }: { readonly href: string }) {
  const t = useT(HAND_NS)
  return (
    <Button size="sm" variant="quiet" asChild>
      <Link href={href}>
        <History size={14} aria-hidden /> {t('basket.history')}
      </Link>
    </Button>
  )
}
