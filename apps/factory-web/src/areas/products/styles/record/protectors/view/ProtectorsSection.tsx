'use client'

import { useEffect, useRef, useState } from 'react'
import { ShieldCheck, TriangleAlert, WifiOff } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, Pill, Radio, Select } from '@nexus/ui/primitives'
import { PLACEMENT_LIMITS, POCKET_STANDARD, PROTECTOR_LEVELS, PROTECTOR_POCKETS, zonesOf, type ProtectorLevel, type ProtectorPocket } from '@nexus/factory-domain/product/protectors/rules'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import { PartReading, Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import type { StyleView } from '../../../api'
import { mayEditDraftParts } from '../../../model'
import type { StyleRecordViewModel } from '../../record-model'
import type { PlacementView, ProtectorPlacementView } from '../api'
import { choiceLabel, draftOf, draftProblems, findingWords, markKey, NO_PROTECTORS, protectorsHeld, shownValue, withProtector, type PlacementDraft, type ProtectorsActions, type ProtectorsModel } from '../protectors-model'
import { sized } from '../../../../../../lib/size'
import { Kbd } from '../../../../../../lib/keys/keys'
import '../protectors.css'

/**
 * SCR-287 — Style › Sizes & measurements › Protectors. owb-pd-lm16 (look match A5, prototype prod.js prodSizesTab "Protectors"): the
 * section kit's head (shield, count of zones, "2 of 3 zones have a protector.") and ONE row per pocket: its name (it opens the
 * placement: protector, standard, sizes, where it sits) and Level 2 │ Level 1 │ None. On
 * a draft a level chip changes the placement's level, places the pocket's first protector of the BOM at that level, or (None) takes
 * the placement out after one question; a frozen revision says the level as a flag (None too). owr-s4-6 (C7; prototype PROT_ZONES):
 * the zones are the KIND's (a suit five, a jacket three, trousers two; domain KIND_ZONES) and any other pocket that holds a placement —
 * nothing hidden, no row for a pocket the kind does not use. What the BOM and the certificates do not agree on is said above the rows,
 * never blocking. A product with no zone of its kind and none placed, or not protective clothing with none placed, shows no section.
 * owr-s4-14b (look SP-6; prototype prod.js:215 `<div class="reqrow"><span class="grow"><b>${z}</b></span>…`): a zone box is the zone's
 * name only (no "code · sizes" line — the name opens the placement with every field); no "+ Add placement" in the head — the design
 * places a protector with a zone's level chip (as here), the name's window changes every field (its pocket too) and `n` (in the ⓘ)
 * still opens a new placement, so nothing is lost; the level chips 32 px (prototype v2.css:696 + :934 `.pmove .pchip`).
 * It draws the view model and fetches nothing (use-protectors.ts loads it).
 */
export function ProtectorsSection({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: ProtectorsActions }) {
  const t = useT('products-prepacks')
  const tp = useT('products')
  const protectors = model.protectors ?? NO_PROTECTORS
  const part = protectors.part
  if (part.status === 'ready') return <Zones style={style} view={part.value} protectors={protectors} canManage={mayEditDraftParts(model.can) /* owb-pd4 (S4 settle 6): the designer places protectors on a DRAFT */} recordBusy={model.busy} actions={actions} />
  if (part.status === 'error') {
    return (
      <Banner
        tone="danger"
        title={t('protectors.failed')}
        action={
          <Button size="sm" onClick={() => actions?.onRetry?.()}>
            {tp('common.retry')}
          </Button>
        }
      >
        {tp(part.problem)}
      </Banner>
    )
  }
  // owb-pd-lm15/16: the section kit's head while it reads (or before a first revision), as every other part of the tab.
  if (part.status === 'idle' && style.revisions.length === 0) return null
  return (
    <Section id="pd-sizes-protectors" icon={<ShieldCheck />} tone="emerald" title={t('protectors.title')}>
      <PartReading rows={3} />
    </Section>
  )
}

function Zones({ style, view, protectors, canManage, recordBusy, actions }: { style: StyleView; view: ProtectorPlacementView; protectors: ProtectorsModel; canManage: boolean; recordBusy: boolean; actions?: ProtectorsActions }) {
  const t = useT('products-prepacks')
  const tp = useT('products')
  const held = protectorsHeld(view, canManage)
  const editable = held === null
  const busy = protectors.busy || recordBusy
  const addHeld = held ? t(held) : view.choices.length === 0 ? t('protectors.held.noChoice') : busy ? tp('held.busy') : null
  const latest = useRef(actions)
  latest.current = actions

  // `n` adds a placement (never while typing or with a dialog open).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || event.key !== 'n' || protectors.dialog) return
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return
      if (addHeld) return
      event.preventDefault()
      latest.current?.onDialog?.({ kind: 'placement', placementId: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const rows = [...view.placements].sort((a, b) => a.seq - b.seq)
  // owr-s4-6 (C7): the kind's zones in the design's order, then any other pocket with a placement.
  const shown = zonesOf(style.productType, rows.map((row) => row.pocket))
  const used = shown.filter((pocket) => rows.some((row) => row.pocket === pocket))
  const zones = shown.length
  // The prototype draws no Protectors for a product that is not protective clothing (no zone of its kind): none placed and nothing to
  // look at → no section. A finding (a protector of the BOM no pocket places) always shows it.
  if (rows.length === 0 && view.findings.length === 0 && (zones === 0 || style.ppeCategory === 'NOT_PPE')) return <ProtectorDialogs view={view} protectors={protectors} editable={editable} busy={busy} actions={actions} />
  const waiting = Object.values(protectors.marks).filter((entry) => entry.state === 'waiting').length
  const place = (pocket: ProtectorPocket, level: ProtectorLevel) => {
    if (addHeld) return
    const choice = view.choices.find((entry) => entry.inBom) ?? view.choices[0] ?? null
    void actions?.onSave?.(null, { ...withProtector({ pocket, protectorItemId: '', standard: POCKET_STANDARD[pocket], level, sizes: [], positionNote: '' }, choice), level })
  }
  const chipsLabel = (pocket: ProtectorPocket) => t('protectors.zone.levels', { pocket: t(`protectors.pocket.${pocket}`) })
  return (
    <Section
      id="pd-sizes-protectors"
      icon={<ShieldCheck />}
      tone="emerald"
      count={zones || null}
      title={t('protectors.title')}
      answer={zones > 0 ? t('protectors.zone.answer', { have: used.length, count: zones }) : t('protectors.zone.empty')}
      info={
        <>
          <p>{t('protectors.info')}</p>
          <p>{t('protectors.rule')}</p>
          <ul className="fw-ptc-keys">
            <li>
              <Kbd>n</Kbd> {t('protectors.keys.add')}
            </li>
          </ul>
        </>
      }
    >
      {held === 'protectors.held.noManage' || held === 'protectors.held.rule' ? <Quiet>{t(held === 'protectors.held.noManage' ? 'protectors.readOnly.noManage' : 'protectors.readOnly.rule')}</Quiet> : null}
      {held === 'protectors.held.archived' ? <Quiet>{t('protectors.held.archived')}</Quiet> : null}
      {protectors.notice && (
        <Banner
          tone={protectors.notice.tone}
          title={t(protectors.notice.key, protectors.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
              {tp('common.dismiss')}
            </Button>
          }
        />
      )}
      {protectors.offline || waiting > 0 ? (
        <Banner
          tone="warning"
          title={
            <span className="fw-st-inline">
              <WifiOff size={14} aria-hidden /> {t('protectors.offline', { count: waiting })}
            </span>
          }
        />
      ) : null}
      {/* What the BOM and the certificates do not agree on: said in words, never blocking (the prototype's quiet rows). */}
      {view.findings.length > 0 ? (
        <ul className="fw-ptc-findings" aria-label={t('protectors.findings.title', { count: view.findings.length })}>
          {view.findings.map((finding, index) => {
            const words = findingWords(finding)
            return (
              <li key={`${finding.code}-${index}`}>
                <TriangleAlert size={14} aria-hidden /> {t(words.key, { ...words.params, pocket: words.pocket ? t(`protectors.pocketWord.${words.pocket}`) : '' })}
              </li>
            )
          })}
        </ul>
      ) : null}
      <div className="fw-ptc-zones">
        {shown.flatMap((zone) => {
          const placed = rows.filter((row) => row.pocket === zone)
          if (placed.length === 0) {
            return [
              <div key={zone} className="fw-ptc-zone">
                <span className="fw-ptc-zone-name">
                  <b>{t(`protectors.zoneName.${zone}`)}</b>
                </span>
                {editable ? (
                  <span className="fw-pd-chips" role="group" aria-label={chipsLabel(zone)}>
                    {(['2', '1'] as const).map((next) => (
                      <FilterChip key={next} pressed={false} disabled={addHeld !== null} title={addHeld ?? undefined} onClick={() => place(zone, next)}>
                        {t('protectors.level', { level: next })}
                      </FilterChip>
                    ))}
                    <FilterChip pressed disabled={addHeld !== null} title={addHeld ?? undefined}>
                      {t('protectors.zone.none')}
                    </FilterChip>
                  </span>
                ) : (
                  // owr-s4-6 (C7): a frozen revision flags an empty zone "None" (the prototype's slate flag).
                  <Pill tone="neutral">{t('protectors.zone.none')}</Pill>
                )}
              </div>,
            ]
          }
          return placed.map((row) => {
            // owr-s4-6 (C7): the zone's name as the design says it ("Shoulders"); the dialog keeps the pocket's ("Shoulder").
            const pocket = t(`protectors.zoneName.${row.pocket}`)
            const level = String(shownValue(row, 'level', protectors.marks)) as ProtectorLevel
            const mark = protectors.marks[markKey(row.id, 'level')]
            return (
              <div key={row.id} className="fw-ptc-zone">
                <span className="fw-ptc-zone-name">
                  <button type="button" className="fw-ptc-open" onClick={() => actions?.onDialog?.({ kind: 'placement', placementId: row.id })} title={t('protectors.keys.open')}>
                    {pocket}
                  </button>
                  {mark?.state === 'refused' ? <small className="fw-ptc-refused-words">{t(mark.problem ?? 'protectors.problem.write')}</small> : null}
                </span>
                {editable ? (
                  <span className="fw-pd-chips" role="group" aria-label={chipsLabel(row.pocket)}>
                    {(['2', '1'] as const).map((next) => (
                      <FilterChip key={next} pressed={level === next} disabled={busy} onClick={() => (level === next ? undefined : actions?.onCell?.(row, 'level', next))}>
                        {t('protectors.level', { level: next })}
                      </FilterChip>
                    ))}
                    <FilterChip pressed={false} disabled={busy} onClick={() => actions?.onDialog?.({ kind: 'remove', ids: [row.id] })}>
                      {t('protectors.zone.none')}
                    </FilterChip>
                  </span>
                ) : (
                  <Pill tone={level === '2' ? 'success' : 'info'}>{t('protectors.level', { level })}</Pill>
                )}
              </div>
            )
          })
        })}
      </div>
      <ProtectorDialogs view={view} protectors={protectors} editable={editable} busy={busy} actions={actions} />
    </Section>
  )
}

function ProtectorDialogs({ view, protectors, editable, busy, actions }: { view: ProtectorPlacementView; protectors: ProtectorsModel; editable: boolean; busy: boolean; actions?: ProtectorsActions }) {
  const dialog = protectors.dialog
  if (!dialog) return null
  if (dialog.kind === 'placement') {
    const placement = dialog.placementId ? (view.placements.find((entry) => entry.id === dialog.placementId) ?? null) : null
    return <PlacementDialog key={dialog.placementId ?? 'new'} view={view} placement={placement} preset={protectors.draft} editable={editable} busy={busy} actions={actions} />
  }
  return <RemoveDialog view={view} ids={dialog.ids} busy={busy} actions={actions} />
}

/** Add a placement, or see and change every field of one; explicit Save. */
function PlacementDialog({ view, placement, preset, editable, busy, actions }: { view: ProtectorPlacementView; placement: PlacementView | null; preset?: PlacementDraft; editable: boolean; busy: boolean; actions?: ProtectorsActions }) {
  const t = useT('products-prepacks')
  const tp = useT('products')
  const [draft, setDraft] = useState<PlacementDraft>(() => preset ?? draftOf(placement, view))
  const [only, setOnly] = useState(draft.sizes.length > 0)
  const problems = draftProblems(draft, view, placement?.id ?? null, only)
  const first = Object.values(problems)[0]
  const held = !editable ? t(protectorsHeld(view, true) ?? 'protectors.held.noManage') : first ? t(first) : busy ? tp('held.busy') : null
  const close = () => actions?.onDialog?.(null)
  const go = () => {
    if (held) return
    void actions?.onSave?.(placement?.id ?? null, { ...draft, sizes: only ? draft.sizes : [] })
  }
  const choice = view.choices.find((entry) => entry.id === draft.protectorItemId)
  // Keep the edited placement's protector listed even when it is no longer offered (archived, blocked).
  const listed = placement && !view.choices.some((entry) => entry.id === placement.protector.id) ? [{ ...placement.protector, inBom: false }, ...view.choices] : view.choices
  return (
    <Modal
      open
      onClose={close}
      size="md"
      title={placement ? t('protectors.dialog.editTitle', { seq: placement.seq }) : t('protectors.dialog.addTitle', { revision: view.revision.revision })}
      footer={
        <>
          <Button onClick={close}>{tp('common.back')}</Button>
          {editable && (
            <Button variant="primary" heldReason={held} onClick={go} aria-keyshortcuts="Meta+Enter Control+Enter">
              {placement ? t('protectors.dialog.save') : t('protectors.dialog.add')}
            </Button>
          )}
        </>
      }
    >
      <div
        className="fw-st-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            go()
          }
        }}
      >
        <div className="fw-st-form-grid">
          <Field label={t('protectors.col.pocket')} required>
            <Select value={draft.pocket} autoFocus disabled={!editable} onChange={(event) => setDraft((current) => ({ ...current, pocket: event.target.value as ProtectorPocket }))}>
              {PROTECTOR_POCKETS.map((pocket) => (
                <option key={pocket} value={pocket}>
                  {t(`protectors.pocket.${pocket}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('protectors.col.protector')} required hint={choice?.inBom ? t('protectors.dialog.inBom') : choice ? t('protectors.dialog.notInBom') : undefined} error={problems.protectorItemId ? t(problems.protectorItemId) : undefined}>
            <Select value={draft.protectorItemId} disabled={!editable} onChange={(event) => setDraft((current) => withProtector(current, listed.find((entry) => entry.id === event.target.value) ?? null))}>
              {!choice && <option value="">{t('protectors.dialog.pick')}</option>}
              {listed.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {`${choiceLabel(entry)}${entry.inBom ? ` · ${t('protectors.inBom')}` : ''}`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('protectors.col.standard')} required hint={t('protectors.dialog.standardHint')} error={problems.standard ? t(problems.standard) : undefined}>
            <Input value={draft.standard} maxLength={PLACEMENT_LIMITS.standard} disabled={!editable} onChange={(event) => setDraft((current) => ({ ...current, standard: event.target.value }))} />
          </Field>
          <Field label={t('protectors.col.level')} required hint={t('protectors.dialog.levelHint')}>
            <Select value={draft.level} disabled={!editable} onChange={(event) => setDraft((current) => ({ ...current, level: event.target.value as ProtectorLevel }))}>
              {PROTECTOR_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t('protectors.level', { level })}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('protectors.col.sizes')} hint={t('protectors.sizes.hint')} error={problems.sizes ? t(problems.sizes) : undefined}>
          <SizesPicker range={view.style.sizes} sizes={draft.sizes} only={only} disabled={!editable} name={`placement-sizes-${placement?.id ?? 'new'}`} onOnly={(next) => setOnly(next)} onChange={(sizes) => setDraft((current) => ({ ...current, sizes }))} />
        </Field>
        <Field label={t('protectors.col.position')} hint={t('protectors.dialog.positionHint')} error={problems.positionNote ? t(problems.positionNote) : undefined}>
          <Input value={draft.positionNote} maxLength={PLACEMENT_LIMITS.positionNote} disabled={!editable} placeholder={t('protectors.position.placeholder')} onChange={(event) => setDraft((current) => ({ ...current, positionNote: event.target.value }))} />
        </Field>
      </div>
    </Modal>
  )
}

/** Every size (it follows the range), or only the sizes ticked. */
function SizesPicker({ range, sizes, only, disabled, name, onOnly, onChange }: { range: readonly string[]; sizes: readonly string[]; only: boolean; disabled?: boolean; name: string; onOnly: (only: boolean) => void; onChange: (sizes: string[]) => void }) {
  const t = useT('products-prepacks')
  return (
    <div className="fw-ptc-choices">
      <Radio name={name} label={t('protectors.sizes.every')} checked={!only} disabled={disabled} onChange={() => onOnly(false)} />
      <Radio name={name} label={t('protectors.sizes.only')} checked={only} disabled={disabled} onChange={() => onOnly(true)} />
      {only && (
        <div className="fw-ptc-sizes" role="group" aria-label={t('protectors.sizes.only')}>
          {range.map((size) => (
            <Checkbox key={size} label={sized(size)} disabled={disabled} checked={sizes.includes(size)} onChange={() => onChange(range.filter((code) => (code === size ? !sizes.includes(size) : sizes.includes(code))))} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Remove one placement or the selection (back only by adding them again: said). */
function RemoveDialog({ view, ids, busy, actions }: { view: ProtectorPlacementView; ids: string[]; busy: boolean; actions?: ProtectorsActions }) {
  const t = useT('products-prepacks')
  const tp = useT('products')
  const names = view.placements.filter((placement) => ids.includes(placement.id)).map((placement) => `${placement.seq} · ${t(`protectors.pocket.${placement.pocket}`)} · ${placement.protector.code}`)
  const close = () => actions?.onDialog?.(null)
  return (
    <Modal
      open
      onClose={close}
      size="sm"
      title={t('protectors.remove.title', { count: names.length })}
      footer={
        <>
          <Button onClick={close}>{tp('common.back')}</Button>
          <Button variant="danger" heldReason={busy ? tp('held.busy') : null} onClick={() => void actions?.onRemove?.(ids)}>
            {t('protectors.remove.confirm', { count: names.length })}
          </Button>
        </>
      }
    >
      <div className="fw-st-dialog">
        <ul className="fw-ptc-findings">
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
        <p className="fw-st-hint">{t('protectors.remove.body', { revision: view.revision.revision })}</p>
      </div>
    </Modal>
  )
}
