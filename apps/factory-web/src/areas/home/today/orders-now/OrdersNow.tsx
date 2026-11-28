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
import { OrderChangeLog } from '../../../../lib/change-log/OrderChangeLog'
import { orderLogPath, readOrderLog, type ReadOrderLog } from '../../../../lib/change-log/api'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { pictureReader } from '../../../../lib/record-picture/api'
import { OfficeCard, OfficeEmpty, OfficeTiles, RowCard, RowCards } from '../../../../lib/orders-sheet/view/OfficeCards'
import { readBoard, type Board } from '../../../production/baskets/api'
import { readSheet, type SheetRowRead, type SheetTiles } from '../../../sales/orders/list/office-sheet/api'
import { Button } from '@nexus/ui/primitives'
import { fetchToday } from '../api'
import { TODAY_INCLUDE, type TodayItem } from '../model'
import { queueItem } from '../links'
import { sentenceText } from '../words'
import { TILE_LOOK } from '../../../sales/orders/list/office-sheet/tile-look'
import { NEED_TONE, TODAY_NS, basketsByDepartmentOf, lastChangedOf, mergedChangesOf, needsOf, piecesByDepartmentOf, rowHrefOf, rowToneOf, todayTilesOf } from './model'
import './orders-now.css'

type Read<T> = { readonly status: 'loading' } | { readonly status: 'ready'; readonly value: T } | { readonly status: 'failed' }

/**
 * owb-of4 step 2, re-faced in owb-of-lm1 (LOOK MATCH: prototype office.js officeToday, exactly) — Today of a person who reads every
 * order: the six counter tiles (the Orders sheet's, each a door to its filter) → "The factory now · Every basket, by department." with
 * "Open the baskets board" (S5's board read, one tile per department with the baskets' pictures; a reader without the board counts the
 * pieces of the orders in production, from the sheet) → "Needs you" (the orders' next acts: Confirm the order · Print and start the
 * work · a problem · Choose how to ship · the label) beside "Last changes" (the logs of the orders changed last, merged, newest first).
 * Nothing else: the prototype's Today. Reads: the sheet (first 100, newest change first), the board, five order logs.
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
  const home = useT('home')
  const orders = session.permissions.includes('orders.view')

  useEffect(() => {
    const control = new AbortController()
    fetchToday(api, { include: TODAY_INCLUDE }, control.signal)
      .then((answer) => !control.signal.aborted && setQueue({ status: 'ready', value: { items: answer.items, cursor: answer.nextCursor, more: false } }))
      .catch(() => !control.signal.aborted && setQueue({ status: 'failed' }))
    return () => control.abort()
  }, [api])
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
    readBoard(api, {}, control.signal)
      .then((answer) => !control.signal.aborted && setBoard({ status: 'ready', value: answer }))
      .catch(() => {
        if (control.signal.aborted) return
        setBoard({ status: 'failed' })
        // No board for this reader: the pieces of the orders in production, by department (the sheet's own read).
        readSheet(api, { life: 'production', q: '', partyId: null, cursor: null, limit: 100 }, control.signal)
          .then((answer) => !control.signal.aborted && setProduction({ status: 'ready', value: { rows: answer.rows, partial: answer.nextCursor !== null } }))
          .catch(() => !control.signal.aborted && setProduction({ status: 'failed' }))
      })
    return () => control.abort()
  }, [api, orders])

  const departments = useMemo(() => fixedDepartments(say), [say])
  const pictures = useMemo(() => pictureReader(api), [api])
  const rows = first.status === 'ready' ? first.value.rows : null
  // "Last changes": one port over the logs of the five orders changed last (merged, newest first, seven rows).
  const changed = useMemo(() => (rows ? lastChangedOf(rows) : null), [rows])
  const changes = useMemo<ReadOrderLog | null>(
    () =>
      changed
        ? async (_cursor, signal) => {
            const pages = await Promise.all(changed.map((row) => readOrderLog(api, orderLogPath('office', row.kind === 'ORDER' ? 'order' : 'request', row.id), null, signal, 7).then((page) => page.rows).catch(() => [])))
            return { rows: mergedChangesOf(pages), nextCursor: null }
          }
        : null,
    [api, changed],
  )
  const needs = rows ? needsOf(rows) : []
  const rowsNeeding = queue.status === 'ready' ? queue.value.items.map((item) => queueItem(item, prefix)) : []
  // Ready when the queue answered (or failed) and, for a reader of every order, the sheet too.
  const ready = queue.status !== 'loading' && (!orders || first.status !== 'loading')
  const picture = (row: Pick<SheetRowRead, 'kind' | 'id' | 'number'>, size: 'board' | 'phone' = 'board') => (
    <RecordPicture source={row.kind === 'ORDER' ? 'order' : 'portalOrder'} recordId={row.id} number={row.number ?? sheet('part.noNumber')} size={size} read={pictures} />
  )

  const factory = (() => {
    if (board.status === 'loading' || (board.status === 'failed' && production.status === 'loading')) return <p className="fw-onow-quiet">{t('orders.reading')}</p>
    if (board.status === 'ready') {
      const by = basketsByDepartmentOf(board.value.columns)
      const tiles = board.value.columns.map((column) => {
        const here = by.get(column.department.number) ?? []
        return {
          dept: departmentOfAnswer(column.department, locale),
          count: here.length,
          pictures: here.length ? (
            <>
              {here.slice(0, 4).map((basket) => (
                <RecordPicture key={basket.bundleId} source="order" recordId={basket.salesOrderId ?? basket.bundleId} number="" size="log" read={basket.salesOrderId ? pictures : null} />
              ))}
            </>
          ) : undefined,
        }
      })
      return tiles.length ? <DeptStrip kind="baskets" tiles={tiles} /> : <OfficeEmpty>{t('orders.factoryNone')}</OfficeEmpty>
    }
    if (production.status !== 'ready') return <p className="fw-onow-quiet">{t('orders.factoryFailed')}</p>
    const strip = piecesByDepartmentOf(production.value.rows)
    if (!strip) return <OfficeEmpty>{t('orders.factoryNone')}</OfficeEmpty>
    return (
      <>
        <DeptStrip kind="pieces" tiles={departments.filter((dept) => strip.has(dept.no)).map((dept) => ({ dept, count: strip.get(dept.no) ?? 0 }))} />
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
            tiles={todayTilesOf(first.value.tiles, prefix).map((tile) => ({ key: tile.id, count: tile.count, label: sheet(`office.tile.${tile.id}`), icon: TILE_LOOK[tile.id].icon, tone: TILE_LOOK[tile.id].tone, href: tile.href, title: t('orders.tileDoor', { tile: sheet(`office.tile.${tile.id}`) }) }))}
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
        {/* owb-of-lm11 (lead 88): "Needs you" holds the orders' next acts AND every row that needs the person (today's queue). */}
        <OfficeCard icon={Hand} tone="yellow" quiet={needs.length + rowsNeeding.length === 0} title={t('orders.needs')} count={ready ? needs.length + rowsNeeding.length : null}>
          {!ready ? (
            <p className="fw-onow-quiet">{t('orders.reading')}</p>
          ) : needs.length + rowsNeeding.length === 0 ? (
            <OfficeEmpty>{queue.status === 'failed' ? t('orders.needsFailed') : t('orders.needsNone')}</OfficeEmpty>
          ) : (
            <RowCards>
              {needs.map((need) => (
                <RowCard
                  key={`${need.kind}:${need.row.kind}:${need.row.id}`}
                  tone={NEED_TONE[need.kind]}
                  picture={picture(need.row, 'phone')}
                  href={rowHrefOf(prefix, need.row)}
                  plain
                  title={need.kind === 'problem' ? t('orders.need.problem', { count: need.problems ?? 1 }) : t(`orders.need.${need.kind}`)}
                  sub={`${need.row.number ?? sheet('part.noNumber')} · ${need.row.party.name}`}
                />
              ))}
              {rowsNeeding.map((item) => (
                <RowCard key={item.key} tone={rowToneOf(item.severity)} href={item.href} plain title={sentenceText(item, home, locale)} sub={`${item.record.label} · ${home(`today.severity.${item.severity}`)}`} />
              ))}
            </RowCards>
          )}
          {queue.status === 'ready' && queue.value.cursor ? (
            <div className="fw-onow-more">
              <Button size="sm" heldReason={queue.value.more ? t('orders.reading') : null} onClick={onMore}>
                {t('orders.showMore')}
              </Button>
            </div>
          ) : null}
          {orders && first.status === 'failed' ? <p className="fw-onow-quiet">{t('orders.changesFailed')}</p> : null}
        </OfficeCard>

        {orders && (
          <OfficeCard icon={History} tone="blue" title={t('orders.lastChanges')}>
            {first.status === 'failed' ? (
              <p className="fw-onow-quiet">{t('orders.changesFailed')}</p>
            ) : changes ? (
              <OrderChangeLog read={changes} departmentsApi={api} />
            ) : (
              <p className="fw-onow-quiet">{t('orders.reading')}</p>
            )}
          </OfficeCard>
        )}
      </div>
    </section>
  )
}
