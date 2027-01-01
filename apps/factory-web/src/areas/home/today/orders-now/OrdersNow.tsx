'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Factory, Hand, History, Kanban } from 'lucide-react'
import { WithMessages } from '../../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { DeptStrip } from '../../../../lib/department/view/DeptStrip'
import { departmentOfAnswer, fixedDepartments } from '../../../../lib/department/model'
import { useDepartments } from '../../../../lib/department/use-departments'
import { readLatestChanges } from '../../../../lib/change-log/api'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { pictureReader } from '../../../../lib/record-picture/api'
import { OfficeCard, OfficeEmpty, OfficeTiles, RowCard, RowCards } from '../../../../lib/orders-sheet/view/OfficeCards'
import { readBoard, type Board } from '../../../production/baskets/api'
import { cardPictureOf } from '../../../production/baskets/model'
import { readSheet, type SheetRowRead, type SheetTiles } from '../../../sales/orders/list/office-sheet/api'
import { useNarrow } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { fetchToday } from '../api'
import { TODAY_INCLUDE } from '../model'
import { queueItem } from '../links'
import { sentenceText } from '../words'
import { TILE_LOOK } from '../../../sales/orders/list/office-sheet/tile-look'
import { LAST_CHANGES, NEED_TONE, NOT_COUNTED, TODAY_NS, basketProblemsOf, basketsByDepartmentOf, doesOrderActs, mailCardOf, needHrefOf, needKeyOf, needsOf, needsOfReader, needSubOf, numberedDeptOf, piecesByDepartmentOf, problemKindOf, readsBoard, readsTodayQueue, rowToneOf, todayTilesOf, type Need, whoseYesText } from './model'
import { ToInvoiceCard, useToInvoice } from '../to-invoice/use-to-invoice'
import { LastChanges, type LastChangesRead } from './LastChanges'
import type { PriceWaiting } from '../../../sales/orders/price/api'
import { PriceButton, PriceCard, PriceWindow, usePriceCards } from '../price-cards/PriceCards'
import { PrintNeedCard, usePrintNeeds } from '../print-needs/PrintNeedCards'
import { NAMED, roleNameOf } from '../print-needs/model'
import { fetchCounts } from '../../notifications/api'
import { CustomersWaitCard, useCustomersWaiting } from './CustomersWait'
import { basketThere, FirstStepCard, firstStepsOf, floorStill, mayReady, notBegun, printsNext, useFactoryReady } from './FactoryReady'
import { readMyQueue, type MyQueue } from './my-queue'
import { inReadingOrder, numbersOf, onePerOrder, pointsOf, type OrderRow, type Point, urgentRows } from './one-order'
import { Behind } from './Behind'
import { OneOrder } from './OneOrder'
import { pressOf } from './press'
import { FirstRead, useFirstReads } from '../../../../lib/stand-still/FirstRead'
import './orders-now.css'
import { useMailNow } from '../../../../lib/mail-now/context'

type Read<T> = { readonly status: 'loading' } | { readonly status: 'ready'; readonly value: T } | { readonly status: 'failed' }

/**
 * owb-of4 step 2, re-faced in owb-of-lm1 (LOOK MATCH: prototype office.js officeToday, exactly) — Today of a person who reads every
 * order: the six counter tiles (the Orders sheet's, each a door to its filter) → "The factory now · Every basket, by department." with
 * "Open the baskets board" (S5's board read, one tile per department with the baskets' pictures; a reader without the board counts the
 * pieces of the orders in production, from the sheet) → "Needs you" (the orders' next acts: Confirm the order · Print and start the
 * work · a problem · Choose how to ship · the label) beside "Last changes" (the logs of the orders changed last, merged, newest first).
 * Nothing else: the prototype's Today. Reads: the sheet (first 100, newest change first), the board, five order logs.
 *
 * owr-s2-5 step 1 (O5; prototype office.js:46, :51): a problem in "Needs you" is ONE basket's — "Problem on B-0405: Material missing"
 * (the board read's `code` and `flags.problem.typeCode`), its order's picture, number and customer; a reader without the board keeps
 * the order's "n problems on the floor". "Last changes" = the 7 newest log lines across the orders the reader sees (ONE read, `GET
 * /sales/orders/latest-changes`, owr-s2-1): letters face · what · basket · from → to · "who · order no · time" (LastChanges). The
 * five order logs are no longer read.
 *
 * "Needs you" counts everything that only THIS person can solve: the orders' next acts they have the right for, the prices they set, what the
 * confirmed orders lack before the print and they solve (print-needs), how many customers wait for our answer (./CustomersWait), what they are asked to decide, their tasks and where they were named
 * (./my-queue). ONE row for one order (./one-order): its next act, and "+ 3 more on this order" with the other points in place; the number of the
 * card is the number of its rows. Where a person was hurt (an accident to read, the hours of the report to INAIL) stands first, for who keeps it. The
 * other alerts are everybody's: one line with their number. It never says "Nothing waits" while the bell has a new line for them, and
 * a factory without an order says what is still to do before the first one. "The factory now": each tile names
 * its department's number ("7 · Design", office.js:49) and an empty tile says "—". The tiles are the board's columns — the six and every
 * department on a running basket's route (S5's boardColumns = the prototype's usedStages): Design and Molding show when a basket goes
 * through them, with the board's own count.
 */
export function OrdersNow() {
  return (
    <WithMessages namespaces={[TODAY_NS, 'home', 'home-to-invoice', 'orders-sheet', 'order-life', 'department']}>
      <Now />
    </WithMessages>
  )
}

function Now() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const t = useT(TODAY_NS)
  const sheet = useT('orders-sheet')
  const say = useT('department')
  const locale = useLocale()
  const [first, setFirst] = useState<Read<{ tiles: SheetTiles; rows: readonly SheetRowRead[] }>>({ status: 'loading' })
  const [production, setProduction] = useState<Read<{ rows: readonly SheetRowRead[]; partial: boolean }>>({ status: 'loading' })
  const [board, setBoard] = useState<Read<Board>>({ status: 'loading' })
  // owb-of-lm11: every row that needs the person (approvals, alerts, tasks, mentions: today's queue), page by page ("Show more").
  const [queue, setQueue] = useState<Read<Pick<MyQueue, 'items' | 'first'> & { cursor: string | null; more: boolean }>>({ status: 'loading' })
  // owr-s2-5 (O5 b): the 7 newest log lines across the orders the reader sees.
  const [changes, setChanges] = useState<LastChangesRead>({ status: 'loading' })
  const home = useT('home')
  const mail = useMailNow()
  const orders = session.permissions.includes('orders.view')
  const narrow = useNarrow()
  const boardRight = readsBoard(session.permissions) // L1 (look row 0): the Baskets board's own right
  // owr-s2-18 (S2-21): the queue only for who does none of the orders' acts; everyone else gets the orders' next acts, each with its right.
  const acts = orders && doesOrderActs(session.permissions)
  const queued = readsTodayQueue(acts)
  // Who does the orders' acts: beside them what only this person can solve (asked to decide, their tasks, named by somebody).
  const [mine, setMine] = useState<Read<MyQueue>>({ status: 'loading' })
  useEffect(() => {
    if (queued) return
    const control = new AbortController()
    readMyQueue(api, control.signal)
      .then((value) => !control.signal.aborted && setMine({ status: 'ready', value }))
      .catch(() => !control.signal.aborted && setMine({ status: 'failed' }))
    return () => control.abort()
  }, [api, queued])
  // The bell's own number: with a new line in it, the card never says that nothing waits.
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    const control = new AbortController()
    fetchCounts(api, control.signal).then((counts) => !control.signal.aborted && setUnread(counts.unread), () => undefined)
    return () => control.abort()
  }, [api])

  useEffect(() => {
    if (!queued) return
    const control = new AbortController()
    fetchToday(api, { include: TODAY_INCLUDE }, control.signal)
      .then((answer) => !control.signal.aborted && setQueue({ status: 'ready', value: { items: answer.items, first: new Set(answer.first.map((item) => item.key)), cursor: answer.nextCursor, more: false } }))
      .catch(() => !control.signal.aborted && setQueue({ status: 'failed' }))
    return () => control.abort()
  }, [api, queued])
  const onMore = () => {
    if (queue.status !== 'ready' || !queue.value.cursor || queue.value.more) return
    const { items, first, cursor } = queue.value
    setQueue({ status: 'ready', value: { items, first, cursor, more: true } })
    fetchToday(api, { include: TODAY_INCLUDE, cursor })
      .then((page) => setQueue({ status: 'ready', value: { items: [...items, ...page.items], first, cursor: page.nextCursor, more: false } }))
      .catch(() => setQueue({ status: 'ready', value: { items, first, cursor, more: false } }))
  }

  useEffect(() => {
    if (!orders) return
    const control = new AbortController()
    readSheet(api, { life: 'all', q: '', partyId: null, cursor: null, limit: 100 }, control.signal)
      .then((answer) => !control.signal.aborted && setFirst({ status: 'ready', value: { tiles: answer.tiles, rows: answer.rows } }))
      .catch(() => !control.signal.aborted && setFirst({ status: 'failed' }))
    readLatestChanges(api, LAST_CHANGES, control.signal)
      .then((rows) => !control.signal.aborted && setChanges({ status: 'ready', rows }))
      .catch(() => !control.signal.aborted && setChanges({ status: 'failed' }))
    // No board for this reader: the pieces of the orders in production, by department (the sheet's own read).
    const noBoard = () => {
      setBoard({ status: 'failed' })
      readSheet(api, { life: 'production', q: '', partyId: null, cursor: null, limit: 100 }, control.signal)
        .then((answer) => !control.signal.aborted && setProduction({ status: 'ready', value: { rows: answer.rows, partial: answer.nextCursor !== null } }))
        .catch(() => !control.signal.aborted && setProduction({ status: 'failed' }))
    }
    // L1 (look row 0): the board is asked only by a person with its right (readsBoard) — never a forbidden request first.
    if (boardRight)
      readBoard(api, {}, control.signal)
        .then((answer) => !control.signal.aborted && setBoard({ status: 'ready', value: answer }))
        .catch(() => !control.signal.aborted && noBoard())
    else noBoard()
    return () => control.abort()
  }, [api, orders, boardRight])

  const departments = useMemo(() => fixedDepartments(say), [say])
  // owr-s2-5: the departments as the server names them (a DEPT value, a department's face in "Last changes").
  const { departments: named } = useDepartments(orders ? api : null)
  const pictures = useMemo(() => pictureReader(api), [api])
  // The orders whose price this person sets: each a card with its own window.
  const prices = usePriceCards()
  // What the confirmed orders lack before their print and this person solves (a certificate, a product, a material).
  const lacks = usePrintNeeds()
  const rows = first.status === 'ready' ? first.value.rows : null
  // owr-s2-5 (O5 a): with the board, every basket with an open problem (the board's columns and Ready to ship).
  const baskets = useMemo(() => (board.status === 'ready' ? basketProblemsOf([...board.value.columns, { baskets: board.value.readyToShip }]) : null), [board])
  // A factory whose first basket is not printed yet, or whose baskets nobody ever moved: its next step stands first of all.
  const empty = orders && first.status === 'ready' && notBegun(first.value.rows) && !(board.status === 'ready' && basketThere(board.value.columns, board.value.readyToShip))
  const still = board.status === 'ready' && floorStill(board.value.columns, board.value.readyToShip)
  const toReady = useFactoryReady((empty || still) && mayReady(session.permissions), session.permissions, prefix)
  const steps = empty || still ? firstStepsOf(toReady, still) : []
  const needs = rows ? needsOfReader(needsOf(rows, baskets), session.permissions).filter((need) => !(need.kind === 'print' && need.row && printsNext(steps, need.row.id))) : []
  // The factory's mailbox lets no mail out: first of all, for who can repair it (the queue of everyone else has its own row of it).
  const mailStopped = mailCardOf(mail, acts)
  // One row for one order: what several lists say about the same one stands together, its next step first (./one-order).
  const asked = queued ? (queue.status === 'ready' ? queue.value : null) : mine.status === 'ready' ? mine.value : null
  // Goods that left and have no invoice, for who may make it; the queue's own words for the same goods then stay away.
  const toInvoice = useToInvoice()
  const orderRows = onePerOrder(pointsOf({ invoices: toInvoice.rows, prices: prices.rows, lacks: lacks ?? [], needs, needKey: needKeyOf, items: asked?.items ?? [], ...(asked ? { first: asked.first } : {}), numbers: numbersOf(rows ?? []) }))
  const { now: rowsNow, later, others } = inReadingOrder(orderRows, asked?.first)
  const redBehind = urgentRows(others)
  const [pricing, setPricing] = useState<PriceWaiting | null>(null)
  // The customers who wait for a word of ours, whatever it is about.
  const customers = useCustomersWaiting(session.permissions)
  // The number of the card is the number of its rows: what is seen is what is counted. What can wait has its own line, with its own number.
  const waiting = rowsNow.length + steps.length + (mailStopped ? 1 : 0) + (customers.count ? 1 : 0)
  // Where a person was hurt stands before the customers who wait.
  const hurt = rowsNow.filter((row) => asked?.first.has(row.first.key)).length
  // Ready: who does the orders' acts when the sheet and the board answered (a problem is a basket's); everyone else when the queue did.
  const ready = (acts ? first.status !== 'loading' && board.status !== 'loading' && mine.status !== 'loading' : queue.status !== 'loading') && lacks !== null && toReady !== null
  const needsFailed = acts ? first.status === 'failed' || mine.status === 'failed' : queue.status === 'failed'
  const notAllRead = needsFailed || customers.failed
  // The customers' number is waited for only while there is nothing else to show: no other row stands behind it.
  const settled = ready && toInvoice.ready && (customers.count !== null || waiting > 0)
  const picture = (row: Pick<SheetRowRead, 'kind' | 'id' | 'number'>, size: 'board' | 'phone' = 'board') => (
    <RecordPicture source={row.kind === 'ORDER' ? 'order' : 'portalOrder'} recordId={row.id} number={row.number ?? sheet('part.noNumber')} size={size} read={pictures} />
  )
  // A basket's own picture, as the board read gives it: the design of its line, never another line's.
  const onBoard = board.status === 'ready' ? new Map([...board.value.columns.flatMap((column) => column.baskets), ...board.value.readyToShip].map((basket) => [basket.bundleId, basket])) : null
  const basketPicture = (bundleId: string, size: 'phone' | 'log') => {
    const basket = onBoard?.get(bundleId)
    const drawn = basket ? cardPictureOf(basket.code, bundleId, basket.picture) : null
    return <RecordPicture key={bundleId} source="basket" recordId={bundleId} number={basket?.code ?? ''} size={size} picture={drawn?.picture ?? null} held={drawn?.held ?? null} />
  }
  // A need's picture: the basket it is on, else its order's row.
  const needPicture = (need: Need) => (need.basket ? basketPicture(need.basket.bundleId, 'phone') : need.row ? picture(need.row, 'phone') : undefined)
  // "Problem on B-0405: Material missing" (the prototype's words); a code Today does not word: "Problem on B-0405".
  const needTitle = (need: Need): string => {
    if (need.kind === 'waitsYes') {
      const who = need.row ? whoseYesText(need.row, (role) => roleNameOf(role, t)) : null
      return who ? t('orders.need.waitsYesOf', { who }) : t(`orders.need.${need.row?.waitsFor?.what === 'MEASUREMENTS' ? 'waitsMeasures' : need.row?.waitsFor?.what === 'MORE_MEASURES' ? 'waitsMoreMeasures' : 'waitsYes'}`)
    }
    if (need.kind === 'yesAgain') {
      const changed = need.row?.waitsFor?.changed
      if (!changed || changed.mine) return t('orders.need.yesAgain')
      return t(changed.takeBack ? 'orders.need.yesAgainOrBack' : 'orders.need.yesAgainOf', { who: changed.by ?? t('orders.need.whoAsked') })
    }
    if (need.kind !== 'problem') return t(`orders.need.${need.kind}`)
    if (!need.basket) return t('orders.need.problem', { count: need.problems ?? 1 })
    const kind = problemKindOf(need.basket.typeCode)
    return kind ? t('orders.need.problemOn', { code: need.basket.code, kind: t(`orders.problemKind.${kind}`) }) : t('orders.need.problemOnOnly', { code: need.basket.code })
  }

  // owr-s2-18 (S2-21; prototype office.js:49): "7 · Design" — the department's number, then its short name.
  const numbered = (dept: ReturnType<typeof departmentOfAnswer>) => numberedDeptOf(dept, (no, name) => t('orders.deptTile', { no, name }))
  const factory = (() => {
    if (board.status === 'loading' || (board.status === 'failed' && production.status === 'loading')) return <p className="fw-onow-quiet">{t('orders.reading')}</p>
    if (board.status === 'ready') {
      const by = basketsByDepartmentOf(board.value.columns)
      const tiles = board.value.columns.map((column) => {
        const here = by.get(column.department.number) ?? []
        return {
          dept: numbered(departmentOfAnswer(column.department, locale)),
          count: here.length,
          // owr-s2-18 (S2-21; office.js:49 `|| '<span class="small muted">—</span>'`): an empty tile says "—".
          pictures: here.length ? (
            <>
              {here.slice(0, 4).map((basket) => basketPicture(basket.bundleId, 'log'))}
            </>
          ) : (
            <span className="fw-onow-dash" aria-hidden>
              —
            </span>
          ),
        }
      })
      return tiles.length ? <DeptStrip kind="baskets" tiles={tiles} /> : <OfficeEmpty>{t('orders.factoryNone')}</OfficeEmpty>
    }
    if (production.status !== 'ready') return <p className="fw-onow-quiet">{t('orders.factoryFailed')}</p>
    const strip = piecesByDepartmentOf(production.value.rows)
    if (!strip) return <OfficeEmpty>{t('orders.factoryNone')}</OfficeEmpty>
    return (
      <>
        <DeptStrip kind="pieces" tiles={departments.filter((dept) => strip.has(dept.no)).map((dept) => ({ dept: numbered(dept), count: strip.get(dept.no) ?? 0 }))} />
        {production.value.partial && <p className="fw-onow-quiet">{t('orders.factoryPartial')}</p>}
      </>
    )
  })()

  // "then: Print and start the work": what comes when the row's point is solved, as a link; for several orders the first three by their number.
  // Who cannot solve it does not read of the print: one order is the card's own door, of several the numbers are.
  const afterOf = (held: readonly Need[], first: Point): ReactNode => {
    const solves = first.of !== 'lack' || first.lack.maySolve
    if (!solves && held.length === 1) return null
    return (
      <span className="fw-onow-then">
        {solves ? t('orders.then', { act: held.length === 1 ? '' : needTitle(held[0]!) }).trim() : null}{' '}
        {held.slice(0, NAMED).map((need) => (
          <Link key={needKeyOf(need)} href={needHrefOf(prefix, need)}>
            {held.length === 1 ? needTitle(need) : (need.row?.number ?? sheet('part.noNumber'))}
          </Link>
        ))}
        {held.length > NAMED ? ` + ${held.length - NAMED}` : null}
      </span>
    )
  }
  // One point of "Needs you" as its card; `more`: "+ 3 more on this order", in the order's first card.
  const cardOf = (point: Point, more?: ReactNode): ReactNode => {
    if (point.of === 'invoice') return <ToInvoiceCard key={point.key} row={point.invoice} prefix={prefix} more={more} />
    if (point.of === 'price') return <PriceCard key={point.key} row={point.price} onOpen={setPricing} more={more} />
    if (point.of === 'lack') {
      // One order waits for it: the row is that order's, so it has its picture.
      const [order] = point.order ? point.lack.orders : []
      return <PrintNeedCard key={point.key} row={point.lack} prefix={prefix} more={more} picture={order ? <RecordPicture source="order" recordId={order.id} number={order.number} size="phone" read={pictures} /> : undefined} />
    }
    if (point.of === 'need') {
      const { need } = point
      return (
        <RowCard key={point.key} tone={point.urgent ? 'red' : NEED_TONE[need.kind]} picture={needPicture(need)} href={needHrefOf(prefix, need)} plain title={needTitle(need)} sub={[needSubOf(need, sheet('part.noNumber')), point.urgent ? home('today.severity.HIGH') : null].filter(Boolean).join(' · ') || undefined}>
          {more}
        </RowCard>
      )
    }
    const item = queueItem(point.item, prefix)
    return (
      <RowCard key={point.key} tone={rowToneOf(item.severity)} href={item.href} plain title={sentenceText(item, home, locale)} sub={`${item.record.label} · ${home(`today.severity.${item.severity}`)}`}>
        <Link className="nds-btn sm" href={item.href}>
          {t(`orders.press.${pressOf(point.item)}`)}
        </Link>
        {more}
      </RowCard>
    )
  }

  const rowOf = (row: OrderRow) => <OneOrder key={row.key} row={row} card={cardOf} after={afterOf} price={(waiting) => <PriceButton row={waiting} onOpen={setPricing} beside />} />

  const firstNeeds = useFirstReads(!settled)
  // A new factory has no basket: its first step stands before the empty numbers.
  const anew = empty && steps.length > 0
  const factoryNow = orders && !anew ? (
    <div key="factory" className="fw-onow-all">
      <OfficeCard
        icon={Factory}
        tone="orange"
        title={t('orders.factoryNow')}
        sub={board.status === 'failed' ? t('orders.factoryPieces') : t('orders.factorySub')}
        end={
          board.status === 'ready' ? (
            <Link className="nds-btn sm" href={`${prefix}/production/baskets`}>
              <Kanban size={14} aria-hidden />
              <span>{t('orders.openBoard')}</span>
            </Link>
          ) : null
        }
      >
        {factory}
      </OfficeCard>
    </div>
  ) : null
  // Who does the orders' next acts reads these only, each with its right (S2-21); everyone else the rows that need the person (today's queue).
  const needsYou = (
    <OfficeCard key="needs" icon={Hand} tone="yellow" quiet={waiting === 0 && unread === 0} title={t('orders.needs')} count={settled ? waiting : null}>
      {!settled ? (
        // On a phone the factory stands under this card: it comes with it (`fw-stand-still`), and four rows keep what comes after that out of sight.
        <div className="fw-onow-comes" role="status" aria-busy="true" aria-label={t('orders.reading')}>
          {firstNeeds ? <FirstRead /> : null}
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} height={112} />
          ))}
        </div>
      ) : waiting === 0 && unread > 0 && !notAllRead ? (
        <RowCards>
          <RowCard tone="yellow" href={`${prefix}/home/notifications`} plain title={t('orders.bell', { count: unread })}>
            <Link className="nds-btn sm" href={`${prefix}/home/notifications`}>
              {t('orders.bellOpen')}
            </Link>
          </RowCard>
        </RowCards>
      ) : waiting === 0 ? (
        <OfficeEmpty>{notAllRead ? t('orders.needsFailed') : t(others.length + later.length > 0 ? 'orders.needsNoneNow' : 'orders.needsNone')}</OfficeEmpty>
      ) : (
        <RowCards>
          {steps.map((step) => (
            <FirstStepCard key={step.kind} step={step} prefix={prefix} />
          ))}
          {mailStopped && <RowCard tone="red" href={mailStopped.href} plain title={t(mailStopped.silent ? 'orders.mailSilent' : 'orders.mailStopped')} sub={t(mailStopped.silent ? 'orders.mailSilentDo' : 'orders.mailStoppedDo')}><Link className="nds-btn sm" href={mailStopped.href}>{t('orders.press.MAIL')}</Link></RowCard>}
          {rowsNow.slice(0, hurt).map(rowOf)}
          {customers.count ? <CustomersWaitCard waiting={customers} prefix={prefix} /> : null}
          {rowsNow.slice(hurt).map(rowOf)}
        </RowCards>
      )}
      {ready ? <Behind words={[t('orders.waitsOthers', { count: others.length }), ...(redBehind > 0 ? [t('orders.moreUrgent', { count: redBehind })] : [])].join(', ')} rows={others.map(rowOf)} /> : null}
      {ready ? <Behind words={t('orders.whenYouCan', { count: later.length })} rows={later.map(rowOf)} /> : null}
      {mine.status === 'ready' && (mine.value.more || mine.value.alerts > 0) ? (
        <p className="fw-onow-quiet">
          {mine.value.more ? <Link href={`${prefix}/home/today?tile=APPROVAL`}>{t('orders.moreMine')}</Link> : null}
          {mine.value.more && mine.value.alerts > 0 ? ' · ' : null}
          {mine.value.alerts > 0 ? <Link href={`${prefix}/home/today?tile=ALERT`}>{t('orders.alerts', { count: mine.value.alerts })}{mine.value.urgent > 0 ? <strong className="fw-onow-red">, {t('orders.moreUrgent', { count: mine.value.urgent })}</strong> : null}</Link> : null}
        </p>
      ) : null}
      {queued && queue.status === 'ready' && queue.value.cursor ? (
        <div className="fw-onow-more">
          <Button size="sm" heldReason={queue.value.more ? t('orders.reading') : null} onClick={onMore}>
            {t('orders.showMore')}
          </Button>
        </div>
      ) : null}
    </OfficeCard>
  )
  const lastChanges = orders ? (
    <OfficeCard key="last" icon={History} tone="blue" title={t('orders.lastChanges')}>
      <LastChanges read={changes} departments={named} noNumber={sheet('part.noNumber')} />
    </OfficeCard>
  ) : null

  return (
    <section className="fw-onow" aria-label={t('orders.label')}>
      {anew ? needsYou : null}
      {orders &&
        (first.status === 'failed' ? (
          <p className="fw-onow-quiet">{t('orders.tilesFailed')}</p>
        ) : (
          // The tiles are doors from the first moment, each in its place; the numbers come when the orders are read.
          <OfficeTiles
            label={t('orders.tiles')}
            tiles={todayTilesOf(first.status === 'ready' ? first.value.tiles : NOT_COUNTED, prefix, session.permissions.includes('workorders.view'), first.status === 'ready' ? first.value.rows : []).map((tile) => ({ key: tile.id, count: tile.count, counting: first.status === 'loading', label: sheet(`office.tile.${tile.id}`), icon: TILE_LOOK[tile.id].icon, tone: TILE_LOOK[tile.id].tone, href: tile.href, title: t('orders.tileDoor', { tile: sheet(`office.tile.${tile.id}`) }) }))}
          />
        ))}

      {/* The parts stand in the page in the order the eye reads them, so the Tab key and a reader's voice meet the same: on a phone what waits for
          the reader comes right after the numbers. */}
      <div className={orders ? 'fw-onow-parts fw-stand-still' : 'fw-onow-one'}>{anew ? lastChanges : narrow ? [needsYou, factoryNow, lastChanges] : [factoryNow, needsYou, lastChanges]}</div>
      <PriceWindow of={pricing} onClose={() => setPricing(null)} onDone={prices.reload} />
    </section>
  )
}
