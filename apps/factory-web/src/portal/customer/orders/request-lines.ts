'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import type { OrderDraftPort } from '../../../lib/order-draft/api-port'
import type { CustomLineFields, DraftRecord } from '../../../lib/order-draft/schema'
import { lineRowsOfDraft, modelFields, nextLineFields, ownColumnsOfRecord, ownColumnsPort, type LinePrices, type ModelStyle, type NewDesignKind, type OrderLinesActions, type OrderLinesModel } from '../../../lib/order-lines'
import type { Locale } from '../../../lib/i18n/locales'
import { fetchCatalogue } from '../catalogue/api'

/**
 * owb-f1d (lead F1 item 2; DONE-S1 "not done") — a Draft order's lines change IN PLACE on the request page's Lines tab: web A's ONE lines
 * table in mode `draft`, through the draft's port (`lib/order-draft/api-port.ts`, the portal's `portalDraftPort`) — the same commands, the
 * same bodies and the same row rules (`modelFields`, `nextLineFields`) as the New order window, which stays a door: the cells that open
 * a window there (Sizes, Add the material…, Columns) open that window on this draft. Every write carries the draft's version and an
 * Idempotency-Key, one at a time; a changed draft (409) is read again. Your price is typed in the window (the table shows it here).
 */

export interface RequestLinesInput {
  readonly api: ApiClient
  readonly port: OrderDraftPort
  readonly record: DraftRecord | null
  readonly locale: Locale
  /** A Draft this reader may change (portal.orderDrafts.edit); false: the table reads (with `held`). */
  readonly enabled: boolean
  /** Why nothing can be written (no right, a preview, offline), or null. */
  readonly held: string | null
  readonly onRecord: (record: DraftRecord) => void
  readonly onRead: () => Promise<void>
  /** A write that failed (not a 409): the page says it in its own words. */
  readonly onFailed: () => void
  /** The New order window on this draft (Sizes, Add the material…, Columns open there). */
  readonly openWindow: () => void
}

export function useRequestLines(input: RequestLinesInput): { readonly model: OrderLinesModel | null; readonly actions: OrderLinesActions | undefined } {
  const { api, port, record, locale, enabled, held, onRecord, onRead, onFailed, openWindow } = input
  const [styles, setStyles] = useState<ModelStyle[] | null>(null)
  const [pending, setPending] = useState(false)
  const [saving, setSaving] = useState<string[]>([])
  const [refusals, setRefusals] = useState<Record<string, string>>({})
  const recordRef = useRef<DraftRecord | null>(record)
  recordRef.current = record
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  // The Model cell's choices: the customer's catalogue, read once (as the window reads it).
  useEffect(() => {
    if (!enabled || styles !== null) return
    fetchCatalogue(api, {})
      .then((read) => setStyles(read.styles.map((style) => ({ id: style.id, code: style.code, name: style.name, ownLabel: style.ownLabel, colours: style.colours.map((colour) => ({ id: colour.id, name: colour.name })) }))))
      .catch(() => setStyles([]))
  }, [enabled, styles, api])

  /** ONE write at a time, on the draft's newest version. */
  const write = useCallback(
    (call: (id: string, version: number, key: string) => Promise<DraftRecord>): Promise<DraftRecord | null> => {
      if (!enabled || held) return Promise.resolve(null)
      const run = queue.current.then(async () => {
        const now = recordRef.current
        if (!now) return null
        try {
          const next = await call(now.request.id, now.request.version, newIdempotencyKey())
          recordRef.current = next
          onRecord(next)
          return next
        } catch (error) {
          if (isApiError(error) && error.status === 409) await onRead()
          else onFailed()
          return null
        }
      })
      queue.current = run.catch(() => undefined)
      return run
    },
    [enabled, held, onRecord, onRead, onFailed],
  )

  const writeRow = useCallback(
    async (rowId: string | null, fields: CustomLineFields): Promise<void> => {
      if (rowId === null) {
        const kind = fields.sizing === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : 'DESCRIBED'
        const next = await write((id, version, key) => port.addCustomLine(id, { version, line: { kind, ...fields } }, key))
        if (next) setPending(false)
        return
      }
      const catalogue = recordRef.current?.request.lines.some((line) => line.id === rowId) ?? false
      setSaving((ids) => [...ids, rowId])
      try {
        await write((id, version, key) =>
          catalogue
            ? port.changeLine(id, rowId, { version, ...(fields.colourwayId ? { colourwayId: fields.colourwayId } : {}), ...(fields.sizes ? { sizes: fields.sizes } : {}), ...(fields.sizing !== undefined ? { sizing: fields.sizing } : {}), ...(fields.choices !== undefined ? { choices: fields.choices } : {}) }, key)
            : port.changeCustomLine(id, rowId, { version, ...fields }, key),
        )
      } finally {
        setSaving((ids) => ids.filter((id) => id !== rowId))
      }
    },
    [write, port],
  )

  if (!record) return { model: null, actions: undefined }
  const request = record.request
  const kinds: NewDesignKind[] = (request.madeToMeasure?.garmentTypes ?? []).map((type) => ({ code: type.code, words: type.words[locale] }))
  const rows = lineRowsOfDraft(request, { styles: styles ?? [], kinds })
  const prices: LinePrices | null = record.seesPrices ? { currency: request.currency, edit: false, factory: true /* owb-po-lm2b: Factory price + Line total for a price holder */, byLine: Object.fromEntries(request.lines.map((line) => [line.id, { list: line.priceNow ?? null, own: line.brandUnitPrice ?? null }])) } : null
  const draft = request.status === 'DRAFT'
  const model: OrderLinesModel = {
    rows,
    mode: draft ? 'draft' : 'sent',
    columns: ownColumnsOfRecord(request.ownColumns),
    styles: styles ?? [],
    kinds,
    prices,
    pending,
    removed: draft ? (request.removedLines ?? []) : [],
    // A Draft this reader may not change (or not now) reads with the page's words; a Sent order reads with the table's own.
    writeHeld: draft ? held : null,
    saving,
    columnsDoor: draft && enabled,
    refusals,
    door: 'portal',
    layout: 'record', // owb-po-lm2b: the order page's column order on the request page too
    stack: 'least', // owr-s2-17: one card a line below the columns' least widths (never cut at the right)
  }
  if (!draft || !enabled) return { model, actions: undefined }
  const choicesOf = (rowId: string) => [...request.lines, ...(request.customLines ?? [])].find((line) => line.id === rowId)?.choices ?? []
  const ownPort = ownColumnsPort(api, 'portal')
  const actions: OrderLinesActions = {
    onModel: (rowId, choice) => void writeRow(rowId, modelFields(choice)),
    onMaterial: (rowId, value) => {
      const row = rows.find((entry) => entry.id === rowId)
      if (!row) return
      if (row.material.how === 'COLOURWAY') {
        if (value !== '') void writeRow(rowId, { colourwayId: value })
        return
      }
      void writeRow(rowId, { choices: choicesOf(rowId).map((choice) => (choice.topic === row.material.topic ? { ...choice, picked: value === '' ? null : value } : choice)) })
    },
    // The window's own doors: its sizes, its options and the record's columns (the New order window on this draft).
    onAddMaterial: () => openWindow(),
    onSizes: () => openWindow(),
    onColumns: () => openWindow(),
    onPieces: (rowId, count) => {
      setRefusals(({ [rowId]: _drop, ...rest }) => rest)
      void writeRow(rowId, { byPerson: false, quantity: count, sizes: [] })
    },
    onOwnValue: (rowId, columnId, value, version) => {
      if (held) return
      void (queue.current = queue.current.then(async () => {
        try {
          const saved = await ownPort.putValue({ line: { kind: 'REQUEST_LINE', id: rowId }, columnId, value, ...(version !== null ? { version } : {}) }, newIdempotencyKey())
          const now = recordRef.current
          if (!now) return
          const own = now.request.ownColumns ?? { used: [], values: {} }
          const next = { ...now, request: { ...now.request, ownColumns: { ...own, values: { ...own.values, [rowId]: { ...(own.values[rowId] ?? {}), [columnId]: saved } } } } }
          recordRef.current = next
          onRecord(next)
        } catch {
          onFailed()
        }
      }))
    },
    ...(port.copyLine ? { onCopy: (rowId: string) => void write((id, version, key) => port.copyLine!(id, rowId, version, key)) } : {}),
    onTakeOut: (rowId) => void write((id, version, key) => port.removeLine(id, rowId, version, key)),
    ...(port.putBackLine ? { onPutBack: (lineId: string) => void write((id, version, key) => port.putBackLine!(id, lineId, version, key)) } : {}),
    onAdd: () => {
      // A new line takes the model and the material of the line above; the first one asks "Choose the model…" (the window's rule).
      const fields = nextLineFields(rows[rows.length - 1])
      if (fields) void writeRow(null, fields)
      else setPending(true)
    },
    onDropPending: () => setPending(false),
    onRefused: (rowId, words) => setRefusals((now) => ({ ...now, [rowId]: words })),
  }
  return { model, actions }
}
