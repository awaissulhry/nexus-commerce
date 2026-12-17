'use client'

import { useId, useRef } from 'react'
import { Check, Download, Eye, FileText, History, Plus, Tag as TagIcon, Trash2 } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Pill, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../window-shell/view/WindowShell'
import { useLocale, useT } from '../../../i18n/provider'
import { ddmmOf, dayWords } from '../day'
import { ACT_REASON, ADD_NAME_MAX, detailWhyHeld, type DetailStep, type FileActsState, type FileActWindow, type FileDetails, type OrderFile } from '../model'
import { sharedWithCustomer, type FloorHeld } from '../model'
import './files-tab.css'

const FILES_VIEW_NS = 'record-thread-files-view'

/** The window's doors (the container's: use-file-acts through use-order-files). */
export interface FileDetailsActions {
  readonly onActChange?: (next: FileActWindow) => void
  readonly onActDetail?: (step: DetailStep, picked?: File) => void
  readonly onActClose?: () => void
  /** Preview (the ONE viewer) · Download, through the order's own route. */
  readonly onOrderOpen?: (fileId: string, mode: 'preview' | 'download', opener?: HTMLElement | null) => void
  /** "Versions…": the page's ONE depth (it lists and restores the earlier versions). */
  readonly onOrderAct?: (act: 'versions', fileId: string) => void
}

/**
 * owr-s2-13 (M-59, walk 59; prototype files.js `fileModal('fdoc')`) — "Versions and details…": ONE window per file of the order's own
 * (the order's and its lines'), the design's face over the SAME commands as before (use-file-acts: a new version, who can see it, the
 * price mark, the delete of the whole document): the file tile · its name · "<group> · version <n> · <who> · <day>" · Versions (the one
 * in force "Version n · now"; the earlier ones counted, "Versions…" lists and restores them) · A new version: its name + Add the version
 * (the file is chosen, then it goes) · Who can see it (chips: Office only · the customer; held for who may not share: "Only the owner
 * changes who can see a file."; a floor reach is said) · Prices: "This file has prices" (only with the price grain) and what it does ·
 * Delete this file: why? + Delete the file (who may delete; held with its words) · the foot: Preview · Download · Close. Each act goes at
 * once; a refusal is said here. The design's window: 520 × 602 (the frame is the factory window's). Draws its model; fetches nothing.
 */
export function FileDetailsWindow({ window, file, state, details, group, party, seesPrices = true, floor: floorChoice = null, actions }: { window: Extract<FileActWindow, { kind: 'details' }>; file: OrderFile | null; state: FileActsState; details: FileDetails; group: string; party: { readonly name: string } | null; seesPrices?: boolean; /** owr-s2-37a step 6 (M-59): the Floor choice (absent: only said when the file is on the floor); `held` why it waits. */ floor?: { readonly held: FloorHeld | null } | null; actions?: FileDetailsActions }) {
  const t = useT(FILES_VIEW_NS)
  const p = useT('record-files')
  const locale = useLocale()
  const pickRef = useRef<HTMLInputElement>(null)
  const whoId = useId()
  const pricesId = useId()
  const busy = state.busy
  const close = () => actions?.onActClose?.()
  const set = (next: Partial<Pick<Extract<FileActWindow, { kind: 'details' }>, 'name' | 'reason'>>) => actions?.onActChange?.({ ...window, ...next })
  if (!file) {
    // After a new version the window follows the file to it: the order's read brings it in a moment.
    return (
      <WindowShell open onClose={close} icon={FileText} tone="blue" title={t('details.title')} size="md" width={520 /* owr-s2-30 (M-59) */}>
        <div className="fw-of-det" role="status" aria-label={t('loading')}>
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      </WindowShell>
    )
  }
  const shared = sharedWithCustomer(file)
  const floor = (file.audiences ?? []).includes('FLOOR')
  const who = file.addedBy?.name ?? (file.addedBy?.kind === 'FLOOR' ? t('card.addedByFloor') : null)
  // owr-s2-30 (look round 5 M-59; prototype files.js:64 `… · ${fmtT(d.t)}`): the day as the design writes it, "24/11 10:00".
  const subtitle = [group, t('details.version', { n: file.versionNo }), who, ddmmOf(file.at, locale, undefined, true)].filter(Boolean).join(' · ')
  const earlier = Math.max(0, (file.versions ?? 1) - 1)
  const versionHeld = busy ? t('acts.held.busy') : details.version?.held ? t(details.version.held) : null
  const whyHeld = detailWhyHeld(window.reason)
  const removeHeld = busy ? t('acts.held.busy') : details.remove?.held ? t(details.remove.held, details.remove.params?.date ? { date: dayWords(details.remove.params.date, locale) } : details.remove.params) : whyHeld ? t(whyHeld) : null
  const pricedHeld = details.priced?.held ? t(details.priced.held) : null
  const more = (
    <>
      <Button size="sm" onClick={(event) => {
        const opener = event.currentTarget
        close()
        actions?.onOrderOpen?.(file.id, 'preview', opener)
      }}>
        <Eye size={14} aria-hidden /> {t('details.preview')}
      </Button>
      <Button size="sm" onClick={() => actions?.onOrderOpen?.(file.id, 'download')}>
        <Download size={14} aria-hidden /> {t('card.download')}
      </Button>
    </>
  )
  return (
    // owr-s2-30 (look round 5 M-59; prototype files.js:64-71 `.paymodal` 520, `.mfoot` Preview · Download · Close at the right): 520 wide on
    // owr-b-18's `width`, Preview and Download right before Close (`before`, no longer at the foot's left).
    <WindowShell open onClose={close} icon={FileText} tone="blue" title={file.name} subtitle={subtitle} size="md" width={520} before={more} closeHeld={busy ? t('acts.held.busy') : null}>
      <div className="fw-of-det">
        {state.problem ? (
          <p className="fw-of-act-problem" role="alert">
            {t(state.problem.key, state.problem.params)}
          </p>
        ) : null}

        <section className="fw-of-add-f" aria-label={t('details.versions')}>
          <h3 className="nds-field-lbl">{t('details.versions')}</h3>
          <div className="fw-of-det-box">
            <div className="fw-of-det-row">
              <span className="fw-of-det-tile" aria-hidden>
                <FileText size={16} />
              </span>
              <b className="fw-of-det-name">{file.name}</b>
              <Pill tone="success">{t('details.now', { n: file.versionNo })}</Pill>
            </div>
            {/* owr-s2-16 (owr-s2-9c `earlier`; prototype files.js:65): each earlier version as a row — its name, "Version n · dd/mm". */}
            {(file.earlier ?? []).map((version) => (
              <div key={version.versionNo} className="fw-of-det-row">
                <span className="fw-of-det-tile" aria-hidden>
                  <FileText size={16} />
                </span>
                <span className="fw-of-det-name">{version.name}</span>
                <Pill tone="neutral">{t('details.earlierRow', { n: version.versionNo, day: ddmmOf(version.at, locale) /* owr-s2-30 (M-59): "24/11" */ })}</Pill>
              </div>
            ))}
            {earlier > 0 ? (
              <div className="fw-of-det-row">
                <span className="fw-of-det-tile" aria-hidden>
                  <History size={16} />
                </span>
                <span className="fw-of-det-name fw-rtv-muted">{(file.earlier ?? []).length > 0 ? t('details.restoreHint') : t('version.earlier', { count: earlier })}</span>
                {details.versions ? (
                  <Button size="sm" variant="quiet" onClick={() => {
                    // The page's ONE depth lists and restores them: one window at a time (a restore makes a new version).
                    close()
                    actions?.onOrderAct?.('versions', file.id)
                  }}>
                    {t('acts.menu.versions')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {details.version ? (
          <div className="fw-of-det-hold">
            <Field label={t('details.newName')}>
              {/* owr-s2-39a step 3 (look round 7 M-59; P/files.js fdoc: the first field `fvname`, focused on open, P/app.js:70). */}
              <Input value={window.name} maxLength={ADD_NAME_MAX} placeholder={file.name} disabled={busy} onChange={(event) => set({ name: event.target.value })} data-autofocus="true" />
            </Field>
            <Button size="sm" heldReason={versionHeld} onClick={() => pickRef.current?.click()}>
              <Plus size={14} aria-hidden /> {t('details.addVersion')}
            </Button>
            <input
              ref={pickRef}
              type="file"
              className="nds-vh"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                const picked = event.target.files?.[0]
                event.target.value = ''
                if (picked) actions?.onActDetail?.('version', picked)
              }}
            />
          </div>
        ) : null}

        {/* s3-files (N31): "Replace…" / "Versions…" open this window on its versions and new version only — no who can see, prices or delete. */}
        {window.only === 'versions' ? null : (
        <div className="fw-of-add-f">
          <span className="nds-field-lbl" id={whoId}>
            {t('add.who')}
          </span>
          <div className="fw-of-add-chips" role="group" aria-labelledby={whoId}>
            <FilterChip size="md" pressed={!shared && !floor} disabled={!details.who || busy} onClick={() => actions?.onActDetail?.('office')}>
              {t('add.audience.OFFICE')}
            </FilterChip>
            {party ? (
              <FilterChip size="md" pressed={shared} disabled={!details.who || busy} onClick={() => actions?.onActDetail?.('share')}>
                {party.name}
              </FilterChip>
            ) : null}
            {/* owr-s2-37a step 6 (look round 6 M-59; prototype files.js:67 `[['office', …], ['customer', name], ['floor', 'Floor']]`): Floor is the
                third choice — the file goes to the floor of the order's live work orders; held in words for a priced file, a measurement sheet,
                or before the work orders (no site). */}
            {floorChoice ? (
              <FilterChip size="md" pressed={floor} disabled={!details.who || busy || (floorChoice.held !== null && !floor)} onClick={() => actions?.onActDetail?.('floor')}>
                {t('add.audience.FLOOR')}
              </FilterChip>
            ) : floor ? (
              <FilterChip size="md" pressed disabled>
                {t('add.audience.FLOOR')}
              </FilterChip>
            ) : null}
          </div>
          {!details.who ? <p className="fw-of-add-quiet">{t('details.ownerOnly')}</p> : floorChoice?.held && !floor ? <p className="fw-of-add-quiet">{floorChoice.held === 'priced' ? p('priced.floor') : t(`details.floor.${floorChoice.held}`)}</p> : floor && !floorChoice ? <p className="fw-of-add-quiet">{t('acts.who.floor')}</p> : null}
        </div>
        )}

        {seesPrices && details.priced && window.only !== 'versions' ? (
          <div className="fw-of-add-f">
            <span className="nds-field-lbl" id={pricesId}>
              {t('add.prices')}
            </span>
            <div className="fw-of-add-chips" role="group" aria-labelledby={pricesId}>
              <FilterChip size="md" pressed={!!file.priced} disabled={busy || pricedHeld !== null} aria-label={file.priced ? p('priced.unmarkFor', { name: file.name }) : p('priced.markFor', { name: file.name })} onClick={() => actions?.onActDetail?.(file.priced ? 'unpriced' : 'priced')}>
                <span className="fw-of-add-chip">
                  {file.priced ? <Check size={14} aria-hidden /> : <TagIcon size={14} aria-hidden />} {t('add.priced')}
                </span>
              </FilterChip>
            </div>
            <p className="fw-of-add-quiet">{pricedHeld ?? t('details.pricedWhy')}</p>
          </div>
        ) : null}

        {details.remove && window.only !== 'versions' ? (
          <div className="fw-of-det-hold">
            <Field label={t('details.deleteWhy')}>
              {/* owr-s2-39a step 3: without "A new version" (no right), "Delete this file: why?" is the first field (P/files.js `fwhy`). */}
              <Input value={window.reason} maxLength={ACT_REASON.max} placeholder={t('details.deletePh')} disabled={busy} onChange={(event) => set({ reason: event.target.value })} data-autofocus={details.version ? undefined : 'true'} />
            </Field>
            <Button size="sm" variant="danger" heldReason={removeHeld} onClick={() => actions?.onActDetail?.('delete')}>
              <Trash2 size={14} aria-hidden /> {t('details.delete')}
            </Button>
          </div>
        ) : null}
      </div>
    </WindowShell>
  )
}
