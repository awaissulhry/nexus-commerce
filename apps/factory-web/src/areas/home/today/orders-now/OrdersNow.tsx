'use client'

import { useEffect, useMemo, useState } from 'react'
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
import { Button } from '@nexus/ui/primitives'
import { fetchToday } from '../api'
import { TODAY_INCLUDE, type TodayItem } from '../model'
import { queueItem } from '../links'
import { sentenceText } from '../words'
import { TILE_LOOK } from '../../../sales/orders/list/office-sheet/tile-look'
import { LAST_CHANGES, NEED_TONE, TODAY_NS, basketProblemsOf, basketsByDepartmentOf, doesOrderActs, mailCardOf, needHrefOf, needKeyOf, needsOf, needsOfReader, needSubOf, numberedDeptOf, piecesByDepartmentOf, problemKindOf, readsBoard, readsTodayQueue, rowToneOf, todayTilesOf, type Need } from './model'
import { LastChanges, type LastChangesRead } from './LastChanges'
import { PriceCards, usePriceCards } from '../price-cards/PriceCards'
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
 * owr-s2-18 (look round 2, S2-21; prototype office.js:46-51): "Needs you" of a person who does the orders' next acts is these ONLY, and
 * only the ones they have the right for (no text rows of the queue below them); today's queue is read and drawn for everyone else. "The factory now": each tile names
 * its department's number ("7 · Design", office.js:49) and an empty tile says "—". The tiles are the board's columns — the six and every
 * department on a running basket's route (S5's boardColumns = the prototype's usedStages): Design and Molding show when a basket goes
 * through them, with the board's own count.
 */
export function OrdersNow() {
  return (
    <WithMessages namespaces={[TODAY_NS, 'home', 'orders-sheet', 'order-life', 'department']}>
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
  const [queue, setQueue] = useState<Read<{ items: readonly TodayItem[]; cursor: string | null; more: boolean }>>({ status: 'loading' })
  // owr-s2-5 (O5 b): the 7 newest log lines across the orders the reader sees.
  const [changes, setChanges] = useState<LastChangesRead>({ status: 'loading' })
  const home = useT('home')
  const mail = useMailNow()
  const orders = session.permissions.includes('orders.view')
  const boardRight = readsBoard(session.permissions) // L1 (look row 0): the Baskets board's own right
  // owr-s2-18 (S2-21): the queue only for who does none of the orders' acts; everyone else gets the orders' next acts, each with its right.
  const acts = orders && doesOrderActs(session.permissions)
  const queued = readsTodayQueue(acts)

  useEffect(() => {
    if (!queued) return
    const control = new AbortController()
    fetchToday(api, { include: TODAY_INCLUDE }, control.signal)
      .then((answer) => !control.signal.aborted && setQueue({ status: 'ready', value: { items: answer.items, cursor: answer.nextCursor, more: false } }))
      .catch(() => !control.signal.aborted && setQueue({ status: 'failed' }))
    return () => control.abort()
  }, [api, queued])
  const onMore = () => {
    if (queue.status !== 'ready' || !queue.value.cursor || queue.value.more) return
    const { items, cursor } = queue.value
    setQueue({ status: 'ready', value: { items, cursor, more: true } })
    fetchToday(api, { include: TODAY_INCLUDE, cursor })
      .then((page) => setQueue({ status: 'ready', value: { items: [...items, ...page.items], cursor: page.nextCursor, more: false } }))
      .catch(() => setQueue({ status: 'ready', value: { items, cursor, more: false } }))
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
  const rows = first.status === 'ready' ? first.value.rows : null
  // owr-s2-5 (O5 a): with the board, every basket with an open problem (the board's columns and Ready to ship).
  const baskets = useMemo(() => (board.status === 'ready' ? basketProblemsOf([...board.value.columns, { baskets: board.value.readyToShip }]) : null), [board])
  const needs = rows ? needsOfReader(needsOf(rows, baskets), session.permissions) : []
  // The factory's mailbox lets no mail out: first of all, for who can repair it (the queue of everyone else has its own row of it).
  const mailStopped = mailCardOf(mail, acts)
  const waiting = needs.length + prices.rows.length + (mailStopped ? 1 : 0)
  const rowsNeeding = queued && queue.status === 'ready' ? queue.value.items.map((item) => queueItem(item, prefix)) : []
  // Ready: who does the orders' acts when the sheet and the board answered (a problem is a basket's); everyone else when the queue did.
  const ready = acts ? first.status !== 'loading' && board.status !== 'loading' : queue.status !== 'loading'
  const needsFailed = acts ? first.status === 'failed' : queue.status === 'failed'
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

  return (
    <section className="fw-onow" aria-label={t('orders.label')}>
      {orders &&
        (first.status === 'failed' ? (
          <p className="fw-onow-quiet">{t('orders.tilesFailed')}</p>
        ) : first.status === 'ready' ? (
          <OfficeTiles
            label={t('orders.tiles')}
            tiles={todayTilesOf(first.value.tiles, prefix, session.permissions.includes('workorders.view') /* owr-s5-f1011 (row 44): Problems → the Baskets board */).map((tile) => ({ key: tile.id, count: tile.count, label: sheet(`office.tile.${tile.id}`), icon: TILE_LOOK[tile.id].icon, tone: TILE_LOOK[tile.id].tone, href: tile.href, title: t('orders.tileDoor', { tile: sheet(`office.tile.${tile.id}`) }) }))}
          />
        ) : (
          <p className="fw-onow-quiet">{t('orders.reading')}</p>
        ))}

      {orders && (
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
      )}

      <div className={orders ? 'fw-onow-grid2' : 'fw-onow-one'}>
        {/* owr-s2-18 (S2-21; office.js:46-51): "Needs you" of who does the orders' next acts = these only (the prototype's), each with
            its right; everyone else keeps the rows that need the person (today's queue, owb-of-lm11), its only content. */}
        <OfficeCard icon={Hand} tone="yellow" quiet={waiting + rowsNeeding.length === 0} title={t('orders.needs')} count={ready ? waiting + rowsNeeding.length : null}>
          {!ready ? (
            <p className="fw-onow-quiet">{t('orders.reading')}</p>
          ) : waiting + rowsNeeding.length === 0 ? (
            <OfficeEmpty>{needsFailed ? t('orders.needsFailed') : t('orders.needsNone')}</OfficeEmpty>
          ) : (
            <RowCards>
              <PriceCards cards={prices} />
              {mailStopped && <RowCard tone="red" href={mailStopped.href} plain title={t(mailStopped.silent ? 'orders.mailSilent' : 'orders.mailStopped')} sub={t(mailStopped.silent ? 'orders.mailSilentDo' : 'orders.mailStoppedDo')} />}
              {needs.map((need) => (
                <RowCard key={needKeyOf(need)} tone={NEED_TONE[need.kind]} picture={needPicture(need)} href={needHrefOf(prefix, need)} plain title={needTitle(need)} sub={needSubOf(need, sheet('part.noNumber')) || undefined} />
              ))}
              {rowsNeeding.map((item) => (
                <RowCard key={item.key} tone={rowToneOf(item.severity)} href={item.href} plain title={sentenceText(item, home, locale)} sub={`${item.record.label} · ${home(`today.severity.${item.severity}`)}`} />
              ))}
            </RowCards>
          )}
          {queued && queue.status === 'ready' && queue.value.cursor ? (
            <div className="fw-onow-more">
              <Button size="sm" heldReason={queue.value.more ? t('orders.reading') : null} onClick={onMore}>
                {t('orders.showMore')}
              </Button>
            </div>
          ) : null}
        </OfficeCard>

        {orders && (
          <OfficeCard icon={History} tone="blue" title={t('orders.lastChanges')}>
            <LastChanges read={changes} departments={named} noNumber={sheet('part.noNumber')} />
          </OfficeCard>
        )}
      </div>
    </section>
  )
}
