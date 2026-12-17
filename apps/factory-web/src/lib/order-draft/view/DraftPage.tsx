'use client'

import type { ReactNode } from 'react'
import { RefreshCw, WifiOff } from 'lucide-react'
import { holdsSend } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { Banner, Field } from '@nexus/ui/components'
import { SaveStatus, type SaveStatusState } from '@nexus/ui/components/SaveStatus/index'
import { Button, Input } from '@nexus/ui/primitives'
import { useDsWords } from '../../i18n/ds-parts'
import { draftBannerOf, draftFilesOf, draftMailName, filesAddHeld, problemWords, shipToOptions, uploadsOpenOf, type DraftView, type HeaderDraft, type HeaderField } from '../model'
import type { SavedBy } from '../schema'
import { DraftDoorProvider, useDraftWords } from '../words'
import type { FilesBoxActions, UploadRow } from './files'
import { OrderTop } from './OrderTop'
// The lines' model (lib/order-lines), drawn by THE lines grid (Session 2 PR 2).
import { lineRowsOfDraft, ownColumnsOfRecord, type LinePrices, type ModelStyle, type NewDesignKind } from '../../order-lines/model'
import type { OrderLinesActions, OrderLinesModel } from '../../order-lines/view/OrderLinesTable'
import { DraftLinesGrid, type DraftGridHost } from '../../lines-grid/draft/DraftLinesGrid'
import '../order-draft.css'

/**
 * The office's draft order: its Lines tab, and the start before its first save (Session 2 PR 2, design 2). ONE banner by weight, the
 * mail part on top (OrderTop: Customer · Subject · Wanted for · Their reference · Deliver to), under it THE lines grid, full width. At
 * the start and on a draft the customer wrote nothing to (`letter`), the message and the attachments stand there too; a customer's own
 * message is on Overview and its files on Files. Nothing is required: the first input makes the draft. The host draws its frame around
 * it, gives its commands through `actions` and its windows through `dialogs`; what is still open is a list on Overview.
 *
 * A SENT order (PR 4): the same page without the mail's fields, which read on its Overview ("The order as it was written", Order facts).
 */

export interface DraftPageModel {
  /** The draft without a single price (`draftViewOf`); null = the start, before its first save. */
  draft: DraftView | null
  /** Today in the site's zone: the earliest requested date. */
  today: string
  header: HeaderDraft
  /** Field → a key of the part's words. */
  headerErrors: Partial<Record<HeaderField, string>>
  save: SaveStatusState
  /** Why nothing can be written now (words), or null. */
  writeHeld: string | null
  /** A refusal in the host's words, or null. */
  problem: string | null
  /** The draft changed elsewhere while something was typed here. */
  stale: boolean
  /** Who changed it meanwhile, or null. */
  staleBy?: SavedBy | null
  notice: { lines: readonly string[]; undo: boolean } | null
  offlineSince: string | null
  /** The styles the Model cell offers (the customer's catalogue; `ownLabel` false = Your designs); null while not read. */
  styles: readonly ModelStyle[] | null
  /** owb-po3: "A new design: …" kinds (absent: the draft's made-to-measure garment types). */
  kinds?: readonly NewDesignKind[]
  /** owb-po3: money for the Your price column (a host with the price grain); absent or null: no column, no price key. */
  prices?: LinePrices | null
  /** The files going up now, or that did not go (their words). */
  uploads: readonly UploadRow[]
  /** The page's own keys, for the ONE information icon at the grid's foot. */
  keys: readonly { keys: string[]; words: string }[]
  /** The customer's name (read only here: a draft keeps its customer). */
  customer?: string | null
  /** A SENT order: this reader changes its lines (the confirmed order's right); each cell saves at once. Absent: a sent order only shows. */
  sentAdds?: boolean
  /** The message and the attachments stand under the fields (the start; a draft whose customer wrote no message of their own). */
  letter?: boolean
}

export interface DraftPageActions {
  onHeader?: (field: HeaderField, value: string) => void
  onHeaderLeave?: (field: HeaderField) => void
  onUndo?: () => void
  onDismissNotice?: () => void
  onReload?: () => void
  onRetrySave?: () => void
  /** The mail's Attachments (the draft's own files). */
  files?: FilesBoxActions
  /** The grid's ⋯ and windows (Copy row, Take out, Put it back, a line by person's window, Add a column…). */
  lines?: OrderLinesActions
}

export interface DraftPageSlots {
  /** Above the mail (the office's notice). */
  above?: ReactNode
  /** The customer's field, first on top: the start's picker (absent: the customer's name). */
  customer?: ReactNode
  /** The order's picture (the office's own tile). */
  picture?: ReactNode
  /** The start: "Continue a draft" under the lines. */
  continueSlot?: ReactNode
  /** od-w2.6: on a phone the host's Confirm sits in a sticky bar at the foot. */
  actionBar?: ReactNode
  dialogs?: ReactNode
}

export function DraftPage({ model, grid, actions, slots, onSendKey }: { model: DraftPageModel; /** The lines' grid: its write door and the draft (lib/lines-grid). */ grid: DraftGridHost; actions?: DraftPageActions; slots?: DraftPageSlots; onSendKey?: () => void }) {
  return (
    <DraftDoorProvider door="office">
      <DraftBody model={model} grid={grid} actions={actions} slots={slots} onSendKey={onSendKey} />
      {slots?.dialogs}
    </DraftDoorProvider>
  )
}

function DraftBody({ model, grid, actions, slots, onSendKey }: { model: DraftPageModel; grid: DraftGridHost; actions?: DraftPageActions; slots?: DraftPageSlots; onSendKey?: () => void }) {
  const words = useDraftWords()
  const { t } = words
  const ds = useDsWords()
  const request = model.draft?.request ?? null
  const sent = request !== null && request.status !== 'DRAFT'
  const banner = draftBannerOf({ offline: model.offlineSince !== null, stale: model.stale, refused: model.problem !== null, notice: model.notice !== null, problems: 0 })
  const files = request ? draftFilesOf(request) : null
  const capKey = request ? filesAddHeld(request, { preview: false, offline: false, busy: false }) : null
  const own = files ? [...files.logos, ...files.references, ...files.sheets].filter((file) => file.lineId === null) : []
  // od-fx12: only an INVALID value is said (the domain's holdsSend) — a missing one (NO_LINES: "Add at least one line.") never shows:
  // nothing is required (R1).
  const headerProblems = request ? request.problems.filter((problem) => problem.lineId === null && holdsSend(problem.code)) : []
  return (
    <div
      className="fw-od fw-od-draft"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSendKey) {
          event.preventDefault()
          onSendKey()
        }
      }}
    >
      {/* ONE banner, by weight. */}
      {banner === 'offline' && model.offlineSince ? <Banner tone="warning" icon={<WifiOff size={16} aria-hidden />} title={t('offline.title', { time: words.time(model.offlineSince) })} /> : null}
      {banner === 'stale' ? (
        <Banner
          tone="warning"
          title={t('draft.stale')}
          action={
            <Button size="sm" onClick={() => actions?.onReload?.()}>
              <RefreshCw size={14} aria-hidden /> {t('draft.reload')}
            </Button>
          }
        >
          {model.staleBy ? <p>{t('draftPage.changedBy', { name: model.staleBy.name ?? '' })}</p> : null}
        </Banner>
      ) : null}
      {banner === 'refused' && model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {banner === 'notice' && model.notice ? (
        <Banner
          tone="success"
          title={model.notice.lines[0]}
          action={
            <span className="fw-od-buttons">
              {model.notice.undo ? (
                <Button size="sm" variant="secondary" heldReason={model.writeHeld} onClick={() => actions?.onUndo?.()}>
                  {t('notice.undo')}
                </Button>
              ) : null}
              <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
                {t('notice.hide')}
              </Button>
            </span>
          }
        >
          {model.notice.lines.length > 1 ? (
            <ul className="fw-od-notes">
              {model.notice.lines.slice(1).map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          ) : null}
        </Banner>
      ) : null}
      {/* A field that was not saved says so, with Try again; what is saved the grid's bar says ("Autosave on"). */}
      {model.save.kind === 'failed' ? <SaveStatus state={model.save} formatTime={words.time} labels={ds.saveStatus} onRetry={actions?.onRetrySave} retryHeld={model.writeHeld} /> : null}
      {slots?.above}
      {sent ? null : <OrderTop
        model={{
          header: model.header,
          headerErrors: model.headerErrors,
          today: model.today,
          writeHeld: model.writeHeld,
          shipTo: shipToOptions(model.draft?.addresses ?? [], model.header.shipToAddressId || null),
          letter: model.letter
            ? {
                files: own,
                logos: files ? files.logos.map((file) => file.id) : [],
                uploading: model.uploads.filter((row) => !row.lineId),
                open: request ? uploadsOpenOf(request) : true,
                addHeld: model.writeHeld ?? (capKey ? t(capKey) : null),
                removeHeld: model.writeHeld,
                draftName: request ? draftMailName(request, t) : '',
              }
            : null,
        }}
        actions={{ onHeader: actions?.onHeader, onHeaderLeave: actions?.onHeaderLeave, onFiles: (_part, list) => actions?.files?.onFiles?.(list), onRemoveFile: actions?.files?.onRemove, onLogo: actions?.files?.onLogo }}
        picture={slots?.picture}
        customer={
          slots?.customer ?? (
            <Field label={t('start.customer')}>
              <Input value={model.customer ?? ''} readOnly />
            </Field>
          )
        }
      />}
      {headerProblems.length > 0 ? (
        <ul className="fw-od-notes">
          {headerProblems.map((problem, index) => (
            <li key={index} className="fw-od-note is-danger">
              {problemWords(problem, [], { t, price: () => null, locale: words.locale })}
            </li>
          ))}
        </ul>
      ) : null}
      <Lines model={model} grid={grid} request={request} actions={actions?.lines} />
      {request ? (slots?.actionBar ? <div className="fw-od-actionbar">{slots.actionBar}</div> : null) : slots?.continueSlot}
    </div>
  )
}

/** The order's lines on THE grid. */
function Lines({ model, grid, request, actions }: { model: DraftPageModel; grid: DraftGridHost; request: DraftView['request'] | null; actions?: OrderLinesActions }) {
  const { t, locale } = useDraftWords()
  const styles: readonly ModelStyle[] = model.styles ?? []
  const kinds: NewDesignKind[] = model.kinds ? [...model.kinds] : (request?.madeToMeasure?.garmentTypes ?? []).map((type) => ({ code: type.code, words: type.words[locale] }))
  const lines: OrderLinesModel = {
    rows: request ? lineRowsOfDraft(request, { styles, kinds, toMessage: true /* owr-s1-f4 */ }) : [],
    mode: !request || request.status === 'DRAFT' ? 'draft' : 'sent',
    columns: ownColumnsOfRecord(request?.ownColumns),
    styles,
    kinds,
    prices: model.prices ?? null,
    sentAdds: model.sentAdds === true,
    pending: false,
    removed: request?.removedLines ?? [],
    writeHeld: model.writeHeld,
    saving: [],
    columnsDoor: false,
    door: 'office',
  }
  return (
    <section className="fw-od-lines" id="od-products" tabIndex={-1} aria-label={t('window.lines')}>
      <DraftLinesGrid model={lines} {...(actions ? { actions } : {})} grid={{ ...grid, moreKeys: model.keys.map((entry) => ({ keys: entry.keys, does: entry.words })) }} />
    </section>
  )
}
