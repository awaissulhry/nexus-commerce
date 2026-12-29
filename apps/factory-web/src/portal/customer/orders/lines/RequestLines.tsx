'use client'

import { useCallback, useRef, useState, type ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { WithMessages } from '../../../../record-panels/i18n'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { DraftLinesGrid, type DraftGridHost } from '../../../../lib/lines-grid/draft/DraftLinesGrid'
import type { DraftLinesActions, DraftLinesModel, SaveGridRows } from '../../../../lib/lines-grid/draft/model'
import { useDraftFiles } from '../../../../lib/lines-grid/draft/use-draft-files'
import type { OrderDraftPort } from '../../../../lib/order-draft/api-port'
import { customLinesOf, draftMailName, filesAddHeld, filesClosedWords, lineHoldsOf, savedWhenOf, shipToOptions, todayIn, uploadsOpenOf } from '../../../../lib/order-draft/model'
import type { DraftRecord, RowVerdict } from '../../../../lib/order-draft/schema'
import { putDraftFile, sendDraftFiles } from '../../../../lib/order-draft/send-files'
import type { UploadRow } from '../../../../lib/order-draft/view/files'
import { useDraftWords } from '../../../../lib/order-draft/words'
import { ownColumnsOfRecord } from '../../../../lib/order-lines/model'
import { COMPOSE_NS } from '../../../../lib/request-compose/model'
import { useModelStyles } from '../../catalogue/use-model-styles'
import { requestPreviewsRoute } from '../../neworder/api'
import { draftSendHeld, priceText } from '../../neworder/model'
import { usePriceAsk } from '../../prices/agreed/use-price-ask'
import { portalFileRoutes } from '../api'
import { uploadFailureOf } from '../ask-model'
import { usePageWords } from '../page-words'
import { closedOf } from '../request-record'
import './portal-lines.css'

/** What the request's page gives its Lines tab. */
export interface RequestLinesHost {
  readonly api: ApiClient
  readonly port: OrderDraftPort
  readonly record: DraftRecord
  /** This person keeps drafts (portal.orderDrafts.edit). */
  readonly mayDraft: boolean
  /** This person may ask the factory (portal.salesOrders.ask). */
  readonly mayAsk: boolean
  /** Why nothing may be written now (a preview, offline), in words; null: it may. */
  readonly stopped: string | null
  /** The draft as a write answered it. */
  readonly onRecord: (record: DraftRecord) => void
  /** The draft, read again. */
  readonly onRead: () => Promise<void>
  /** What the page says at its top. */
  readonly onSaid: (tone: 'success' | 'danger', words: string) => void
  /** The New order window on this draft: the sizes by person and the columns of one's own open there. */
  readonly openWindow: () => void
  /** The page's door to the grid (what is typed gets its answer before the order is sent or left). */
  readonly onDoor: DraftGridHost['onDoor']
}

/**
 * Session 2 PR 4 — the customer's Lines tab of an order that is not confirmed yet, on THE grid. A Draft changes here as in the New order
 * window: the same cells, rights and words, every write at the draft's newest version, one after the other. A Sent order is only read (it
 * is taken back to change it), its files can be looked at. Without the price right there is no word of a price.
 */
export function RequestLines(host: RequestLinesHost): ReactElement {
  return (
    <WithMessages namespaces={[COMPOSE_NS]}>
      <Lines {...host} />
    </WithMessages>
  )
}

function Lines(host: RequestLinesHost): ReactElement {
  const { api, port, record, mayDraft, mayAsk, stopped, onRecord, onRead, onSaid, openWindow, onDoor } = host
  const request = record.request
  const t = usePageWords()
  const tc = useT(COMPOSE_NS)
  const dw = useDraftWords()
  const locale = useLocale()
  const draft = request.status === 'DRAFT'
  const writes = draft && mayDraft && stopped === null

  // ---- writing: one at a time, at the version the one before was answered with ------------------------------------------------------------
  const newest = useRef(record)
  if (record.request.id !== newest.current.request.id || record.request.version >= newest.current.request.version) newest.current = record
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const write = (call: (id: string, version: number, key: string) => Promise<DraftRecord>): Promise<DraftRecord | null> => {
    if (!writes) return Promise.resolve(null)
    const run = queue.current.then(async () => {
      const { id, version } = newest.current.request
      try {
        const next = await call(id, version, newIdempotencyKey())
        newest.current = next
        onRecord(next)
        return next
      } catch (error) {
        onSaid('danger', t('lines.saveFailed'))
        // The draft changed meanwhile (a colleague, the factory), or it was sent: what it holds now is read.
        if (isApiError(error) && error.status === 409) await onRead()
        return null
      }
    })
    queue.current = run
    return run
  }
  const saveRows: SaveGridRows = async (rows, lineLayout) => {
    let verdicts: readonly RowVerdict[] | null = null
    const next = await write(async (id, version, key) => {
      const { rows: answered, ...after } = await port.saveRows(id, { version, rows: [...rows], ...(lineLayout !== undefined ? { lineLayout } : {}) }, key)
      verdicts = answered
      return after
    })
    return next ? verdicts : null
  }
  const actions: DraftLinesActions | undefined = writes
    ? {
        onSizes: openWindow,
        onColumns: openWindow,
        ...(port.copyLine ? { onCopy: (rowId: string) => void write((id, version, key) => port.copyLine!(id, rowId, version, key)) } : {}),
        onTakeOut: (rowId) => void write((id, version, key) => port.removeLine(id, rowId, version, key)),
        ...(port.putBackLine ? { onPutBack: (lineId: string) => void write((id, version, key) => port.putBackLine!(id, lineId, version, key)) } : {}),
      }
    : undefined

  // ---- files ----------------------------------------------------------------------------------------------------------------------------------
  const failure = useCallback((error: unknown) => uploadFailureOf(error, { network: tc('files.failed.network'), store: tc('files.failed.store'), refused: tc('files.failed.refused'), closed: tc('files.failed.closed') }), [tc])
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const addFiles = async (lineId: string, sheets: boolean, files: readonly File[]) => {
    if (!writes) return
    await sendDraftFiles({ port, request: newest.current.request, part: sheets ? 'SHEET' : 'REFERENCE', lineId, files, onRows: setUploads, words: { full: dw.t('draftPage.files.full'), problem: tc, failure } })
    await onRead()
  }
  const each = useDraftFiles({
    api,
    route: requestPreviewsRoute(request.id),
    request,
    held: !writes,
    routes: portalFileRoutes(api),
    onTakeOut: (file) => void write((id, _version, key) => port.removeFile(id, file.id, file.version, key)),
    again: onRead,
    failure,
  })
  const cap = filesAddHeld(request, { preview: false, offline: false, busy: false })

  // ---- the products of the grid; New… makes the customer's own design, its picture a file of this draft --------------------------------------
  const { styles, newProduct } = useModelStyles({
    api,
    locale,
    ...(uploadsOpenOf(request) ? { upload: (picture: File) => putDraftFile(port, request.id, picture, { part: 'REFERENCE' }).then((file) => (void onRead(), file.id)) } : { filesClosed: true }),
    onSaid: (words) => onSaid('success', words),
  })

  // ---- the rows ---------------------------------------------------------------------------------------------------------------------------------
  const model: DraftLinesModel = {
    mode: draft ? 'draft' : 'sent',
    columns: ownColumnsOfRecord(request.ownColumns),
    styles,
    prices: record.seesPrices
      ? { currency: request.currency, edit: writes, byLine: Object.fromEntries([...request.lines, ...customLinesOf(request)].map((line) => [line.id, { list: line.priceNow ?? null, own: line.brandUnitPrice ?? null }] as const)) }
      : null,
    removed: draft ? (request.removedLines ?? []) : [],
    writeHeld: draft ? (stopped ?? (mayDraft ? null : t('lines.draftHeld'))) : null,
    door: 'portal',
  }
  const priceAsk = usePriceAsk(api, draft && stopped === null && mayAsk && record.seesPrices)
  const holding = writes && draftSendHeld(request, { preview: false, offline: false, busy: false })?.key === 'held.problems'
  const closed = closedOf(request.status)
  const strip = closed ? t(`request.closed.${closed}.lines`) : !draft ? t(request.designStarted ? 'request.lines.started' : 'request.lines.sent') : mayDraft ? null : t('lines.draftHeld')

  return (
    <div className="fw-pord-lines">
      {strip ? <Banner tone="neutral">{strip}</Banner> : null}
      <div className="fw-pord-linessheet">
        <DraftLinesGrid
          model={model}
          {...(actions ? { actions } : {})}
          grid={{
            request,
            saveRows,
            addresses: shipToOptions(record.addresses ?? [], null),
            customer: null,
            onDoor,
            holds: holding ? lineHoldsOf(request, { t: dw.t, price: (value) => priceText(value, request.currency, locale), locale }) : [],
            ...(draft ? { saved: savedWhenOf(request, dw.t, { time: dw.time, day: dw.day, today: todayIn() }) } : {}),
            files: {
              onAdd: (lineId, sheets, files) => void addFiles(lineId, sheets, files),
              each,
              uploads,
              addHeld: !uploadsOpenOf(request) ? filesClosedWords(draftMailName(request, dw.t), dw.t) : cap ? dw.t(cap) : null,
            },
            ...(writes ? { newProduct } : {}),
            priceAsk,
          }}
        />
      </div>
    </div>
  )
}
