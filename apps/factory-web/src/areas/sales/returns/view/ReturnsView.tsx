'use client'

import { useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { Clock, Copy, Inbox, SearchCheck, TriangleAlert, Truck, X } from 'lucide-react'
import { Banner, Disclosure } from '@nexus/ui/components'
import { SelectionLabel } from '@nexus/ui/grid'
import { Button, FilterChip } from '@nexus/ui/primitives'
import { RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { isRowWish, rowWishWords } from '@nexus/factory-domain/sales/portal-returns/rules'
import { RETURN_STATUSES } from '@nexus/factory-domain/sales/returns/rules'
import type { Translate } from '../../../../lib/i18n/messages'
import { useLocale } from '../../../../lib/i18n/provider'
import type { OfficeTile } from '../../../../lib/orders-sheet'
import { ReturnsGridView, type SheetCase } from '../../../../lib/returns-grid'
import { say as inLanguage } from '../../../../lib/returns-grid/model'
import { ListFilterBar, useNoRows } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../../list-frame/filters/model'
import { NoAccess } from '../../../quality/_shared/parts'
import { caseItemsOf, returnsBar, tilesOf, viewKeyOf, type TileKey } from '../sheet'
import type { Notice, ReturnsListActions, ReturnsListModel } from '../view-model'
import { CloseReturnModal } from './CloseReturnModal'
import { NewRepairModal } from './NewRepairModal'
import { isPageKey, ReturnsMessages, say, useWords } from './parts'
import { ActNotice, onlyDone } from '../../../../lib/undo/notice-place'
import { NAMES_WORK } from '../stays'

/**
 * SCR-111 Returns & repairs (Sales › After-sales), on THE RETURNS SHEET since s4 (N28): above it the offline line, the receipt, ONE
 * notice at a time (the rest behind "n more notices") and the returns policy; then the sheet's own head, the five tiles (each opens its
 * tab, its view or its states in the filter bar), the filter bar (N33) with a view's chip beside it, its tabs, its rows with both
 * amounts, and the repairs as read-only lines. The page's own acts sit in a case's ⋯. Fetches nothing: ReturnsPage.tsx reads and writes.
 */
export function ReturnsView({ model, actions }: { model: ReturnsListModel; actions?: ReturnsListActions }) {
  return (
    <ReturnsMessages>
      <ReturnsList model={model} actions={actions} />
    </ReturnsMessages>
  )
}

/** Without sales.returns.view: which right it needs and who gives it. Nothing is read. */
export function ReturnsShut() {
  return (
    <ReturnsMessages>
      <Shut />
    </ReturnsMessages>
  )
}
function Shut() {
  const t = useWords()
  return <NoAccess title={t('noAccess.title')} body={t('noAccess.body')} />
}

const TILE_LOOK: Readonly<Record<TileKey, Pick<OfficeTile, 'icon' | 'tone'>>> = {
  asked: { icon: Inbox, tone: 'blue' },
  waiting: { icon: Truck, tone: 'yellow' },
  toInspect: { icon: SearchCheck, tone: 'orange' },
  notEqual: { icon: TriangleAlert, tone: 'yellow' },
  arrivedLate: { icon: Clock, tone: 'slate' },
}

/** A key typed into a cell that takes typing is the cell's, never the page's. */
const inTypingCell = (event: KeyboardEvent): boolean => event.defaultPrevented || !!(event.target as HTMLElement | null)?.closest?.('.fw-prs-cell-ed')

function ReturnsList({ model, actions }: { model: ReturnsListModel; actions?: ReturnsListActions }) {
  const t = useWords()
  const locale = useLocale()
  const { can, address, sheet } = model

  // c: New return; n: New repair — never while typing, in a menu or a window.
  const windowOpen = model.newReturn.isOpen || model.newRepair !== null || model.close !== null
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (windowOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (!isPageKey(event) || inTypingCell(event) || (event.key !== 'c' && event.key !== 'n')) return
      event.preventDefault()
      if (event.key === 'c') latest.current?.onNewReturn?.()
      else latest.current?.onNewRepair?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [windowOpen])

  const caseItems = useCallback((item: SheetCase) => caseItemsOf(item, can, t, { onClose: (picked) => latest.current?.onClose?.(picked), onCopy: (text) => latest.current?.onCopy?.(text) }), [can, t])

  const tiles = tilesOf(model.counts, sheet.read, address, can.price).map(({ key, count, pressed, to }): OfficeTile => {
    const late = key === 'arrivedLate'
    return { key, count, pressed, ...TILE_LOOK[key], label: t(late ? 'depth:late.tile' : `tile.${key}`), title: count === null ? t('tile.unknown') : t(late ? 'depth:late.tileHint' : `tileHint.${key}`), onClick: () => actions?.onAddress?.(to) }
  })

  const chip = (key: string, label: string, onRemove: () => void) => (
    <FilterChip key={key} pressed onClick={onRemove} aria-label={t('list.removeFilter', { name: label })}>
      {label} <X size={12} aria-hidden />
    </FilterChip>
  )
  // N33 (the Owner, 2026-12-17: "Wherever there is a grid … a collapsible filter bar"): the bar over the one sheet. B-TH-201's one customer
  // is its Customer now; a view the server names stays a chip beside it.
  const bar = listFilter(RETURNS_FILTERS, {
    drawn: true,
    term: returnsBar.term(address),
    onTerm: (term) => actions?.onBar?.(term),
    words: {
      status: (state) => t((RETURN_STATUSES as readonly string[]).includes(state) ? `status.${state}` : `stagePill.${state}`),
      kind: (kind) => t(`kind.${kind}`),
      wish: (wish) => inLanguage(rowWishWords(isRowWish(wish) ? wish : null), locale),
      decision: (decision) => t(decision === 'NONE' ? 'bar.undecided' : `disposition.${decision}`),
      source: (channel) => t(`bar.source.${channel}`),
    },
    labels: { wish: t('csv.wish'), owner: t('csv.owner'), due: t('bar.due') },
  })
  const { refused, instead } = useNoRows(bar, sheet.read?.cases.length)
  const view = address.view ? chip('view', t(viewKeyOf(address.view)), () => actions?.onAddress?.({ view: null })) : null

  return (
    <div className="fw-q">
      {model.offline && (
        <Banner tone="warning" title={t('offline.title')}>
          {t('offline.body')}
        </Banner>
      )}
      {model.receipt && (
        <ActNotice words={say(t, model.receipt.words) ?? ''} done={onlyDone(model.receipt) && !NAMES_WORK.has(model.receipt.words.key)} onSaid={actions?.onDismissReceipt}>
          <Banner
            tone={model.receipt.tone}
            title={say(t, model.receipt.words)}
            action={
              <Button size="sm" variant="quiet" onClick={() => actions?.onDismissReceipt?.()}>
                {t('quality:common.dismiss')}
              </Button>
            }
          />
        </ActNotice>
      )}
      <div className="fw-rr-over">
        <Notices notices={model.notices} t={t} onDismiss={(id) => actions?.onDismissNotice?.(id)} />
        {can.settingsView ? (
          <Link className="fw-q-link fw-rr-policy" href={`${model.prefix}/sales/settings#returns`} title={t('list.policyHint')}>
            {t('list.policy')}
          </Link>
        ) : (
          <Button size="sm" variant="quiet" className="fw-rr-policy" heldReason={t('held.right.settingsView')}>
            {t('list.policy')}
          </Button>
        )}
      </div>

      <ReturnsGridView
        door="office"
        read={sheet.read}
        loading={sheet.loading}
        reloading={sheet.reloading}
        error={sheet.problem === null || refused ? null : t(sheet.problem)}
        onRetry={() => actions?.onRetry?.()}
        tab={address.tab}
        onTab={(tab) => actions?.onAddress?.({ tab })}
        q={model.q}
        onQ={(q) => actions?.onQ?.(q)}
        acts={sheet.acts}
        flashKeys={sheet.flashKeys}
        tiles={tiles}
        onNew={() => actions?.onNewReturn?.()}
        onNewRepair={() => actions?.onNewRepair?.()}
        newRepairHeld={can.repairsManage ? (model.offline ? t('held.offline') : null) : t('held.right.repairsManage')}
        onExport={(cases) => actions?.onExport?.(cases)}
        tickedActs={(cases) => (
          <Button size="sm" aria-label={t('list.bulkCopy', { count: cases.length })} onClick={() => actions?.onCopy?.(cases.map((item) => item.number).join(', '))}>
            <Copy size={13} aria-hidden /> <SelectionLabel>{t('list.bulkCopy', { count: cases.length })}</SelectionLabel>
          </Button>
        )}
        caseItems={caseItems}
        hidden={model.hidden}
        onCustomise={(column, shown) => actions?.onCustomise?.(column, shown)}
        onPictureFailed={() => actions?.onPictureFailed?.()}
        filterSlot={
          <>
            <ListFilterBar filter={bar} />
            {view && (
              <span className="fw-q-chips" role="group" aria-label={t('list.activeFilters')}>
                {view}
              </span>
            )}
          </>
        }
        noRows={instead}
        offline={sheet.offline}
      />

      {model.newReturn.element}
      {model.newRepair && <NewRepairModal model={model.newRepair} prefix={model.prefix} actions={actions} />}
      {model.close && <CloseReturnModal model={model.close} actions={actions} />}
    </div>
  )
}

/** ONE notice at a time, the most serious first; the rest behind "n more notices". */
function Notices({ notices, t, onDismiss }: { notices: readonly Notice[]; t: Translate; onDismiss: (id: string) => void }) {
  const [first, ...rest] = notices
  if (!first) return null
  const link = (notice: Notice) =>
    notice.href && notice.linkWords ? (
      <Link className="fw-q-link" href={notice.href}>
        {say(t, notice.linkWords)}
      </Link>
    ) : undefined
  return (
    <section aria-label={t('notices.label')} className="fw-q-stack fw-rr-notices">
      <Banner
        tone={first.tone}
        title={say(t, first.words)}
        action={
          <span className="fw-q-actions">
            {link(first)}
            <Button size="sm" variant="quiet" onClick={() => onDismiss(first.id)}>
              {t('quality:common.dismiss')}
            </Button>
          </span>
        }
      />
      {rest.length > 0 && (
        <Disclosure summary={t('notices.more', { count: rest.length })}>
          <div className="fw-q-stack">
            {rest.map((notice) => (
              <Banner key={notice.id} tone={notice.tone} title={say(t, notice.words)} action={link(notice)} />
            ))}
          </div>
        </Disclosure>
      )}
    </section>
  )
}
