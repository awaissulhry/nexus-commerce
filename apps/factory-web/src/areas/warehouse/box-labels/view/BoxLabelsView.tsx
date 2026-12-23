'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ImagePlus, Plus, Printer } from 'lucide-react'
import { Banner, Card, EmptyState, Field } from '@nexus/ui/components'
import { Button, Input, SegmentedControl, Skeleton, Spinner } from '@nexus/ui/primitives'
import { saysField } from '@nexus/factory-domain/shipping/cartons/marks'
import { MARK_LOGOS_MAX, MARK_ROW_NAME_MAX, MARK_ROW_TEXT_MAX, type MarkTemplateRow } from '@nexus/factory-domain/shipping/packaging/rules'
import { Listbox, Modal, OrderedList } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { DEPTH_NS, type Words } from '../../shipments/queue/shared/depth'
import {
  addable,
  addField,
  addOwn,
  choiceOf,
  chosenOf,
  CODE_PART,
  customerName,
  isNew,
  languagesFor,
  logoPart,
  mayRemove,
  moveRows,
  nameNotPrinted,
  ownLabels,
  ownRowsLeft,
  pictureOf,
  printHeld,
  PRINTS_NOTHING,
  putBack,
  removeHeld,
  removeLogo,
  rename,
  rowProblems,
  rowsOn,
  saveHeld,
  setBig,
  setCode,
  setLanguage,
  setPerShipment,
  setText,
  takeOff,
  usualName,
  type BoxLabelsActions,
  type BoxLabelsModel,
} from '../model'
import { useKeptFocus } from '../use-kept-focus'
import { LabelPicture, NS, useLabelWords } from './LabelPicture'
import '../box-labels.css'

/**
 * Shipping › Box labels (the Owner, 2026-12-22: design 2): the big live label on the left, "On the label" and "Add to the label" on the
 * right (under it in a narrow window). A part pressed on the label opens its row in the list, and the reverse. Nothing is required: a
 * label with no row and no logo saves. Without shipping.packaging.manage it is all read only.
 */
const ALL = 'all'
const headId = (part: string): string => `fw-bxl-head-${part.replace(':', '-')}`
const fieldId = (row: string, field: 'name' | 'text'): string => `fw-bxl-field-${row}-${field}`
const ADD_ID = 'fw-bxl-add'
const ON_ID = 'fw-bxl-on'
const SAVE_ID = 'fw-bxl-save'
const PRINT_ID = 'fw-bxl-print'

export function BoxLabelsView({ model, actions }: { model: BoxLabelsModel; actions?: BoxLabelsActions }) {
  const t = useT(NS)
  const read = useT(DEPTH_NS)
  if (!model.can.view) return <EmptyState title={t('noView.title')} description={t('noView.body')} />
  if (model.templates.state === 'error') {
    return (
      <Banner tone="danger" title={t('readFailed')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('again')}</Button>}>
        {read(model.templates.problem.key, model.templates.problem.params)}
      </Banner>
    )
  }
  if (model.templates.state === 'loading') {
    return (
      <Card padded aria-busy="true" aria-label={t('reading')}>
        <Skeleton height={420} />
      </Card>
    )
  }
  return <Editor model={model} {...(actions ? { actions } : {})} />
}

function Editor({ model, actions }: { model: BoxLabelsModel; actions?: BoxLabelsActions }) {
  const t = useT(NS)
  const say = (value: Words | null | undefined): string | null => (value ? t(value.key, value.params) : null)
  const print = useLabelWords(model.form.language)
  const { form, can } = model
  const chosen = chosenOf(form, model.chosen)
  const customer = customerName(model)
  const sample = print('label.sample')
  const picture = useMemo(() => pictureOf(form, customer, sample), [form, customer, sample])
  const problems = model.tried ? rowProblems(form) : {}
  const [fits, setFits] = useState(true)
  const onFits = useCallback((value: boolean) => setFits(value), [])

  // Where the focus goes once the press is drawn: the row a part of the label opened, or what is left when a row went.
  const next = useRef<string | null>(null)
  useEffect(() => {
    if (!next.current) return
    const element = document.getElementById(next.current)
    next.current = null
    element?.focus()
  })
  // A press refused for a row: once the question about unsaved changes (if it was there) is gone, its field has the focus, in view.
  const seen = useRef(model.refused)
  const asking = model.leaving !== null
  useEffect(() => {
    if (asking || !model.refused || seen.current === model.refused) return
    seen.current = model.refused
    const field = document.getElementById(fieldId(model.refused.id, model.refused.field))
    field?.scrollIntoView({ block: 'center' })
    field?.focus({ preventScroll: true })
  }, [model.refused, asking])
  // An own label switched off: its button went with it, so the focus goes to what is on the label now shown.
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current && !model.removing && model.partyId === null) document.getElementById(ON_ID)?.focus()
    asked.current = model.removing
  }, [model.removing, model.partyId])
  const kept = useKeptFocus()
  const change = (value: typeof form) => actions?.onForm?.(value)
  const choose = (part: string | null) => actions?.onChoose?.(part)
  const fromLabel = (part: string) => {
    next.current = headId(part)
    if (part === chosen) document.getElementById(headId(part))?.focus()
    else choose(part)
  }
  const gone = (value: typeof form) => {
    next.current = ADD_ID
    choose(null)
    change(value)
  }

  const nameOfField = (row: MarkTemplateRow): string => {
    if (row.kind === 'FIELD') return row.name?.trim() || t(`field.${row.field}`)
    if (row.perShipment) return row.name.trim() ? t('row.typed', { name: row.name.trim() }) : t('row.typedNoName')
    const text = row.text?.trim()
    if (!text) return row.name.trim() || t('row.newOwn')
    return t('row.quoted', { text: row.name.trim() ? `${row.name.trim()}: ${text}` : text })
  }
  const logoName = (at: number): string => {
    const logo = form.logos[at]
    if (!logo) return ''
    return t('logo.row', { name: logo.fileId === model.ourLogo?.fileId ? t('logo.ours') : logo.name.replace(/\.(png|jpe?g)$/i, '') })
  }

  const rows = rowsOn(form)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const off = addable(form)
  const uploadHeld = !can.upload ? t('held.noUpload') : model.busy === 'logo' ? t('held.logo') : null
  const adding = chosen === logoPart(form.logos.length)

  const onKeys = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && chosen !== null && !event.defaultPrevented) {
      next.current = adding ? ADD_ID : headId(chosen)
      choose(null)
    }
  }

  const logoEditor = (at: number) => (
    <LogoEditor
      isNew={at >= form.logos.length}
      uploadHeld={uploadHeld}
      busy={model.busy === 'logo'}
      oursHeld={!model.ourLogo ? t('logo.noOurs') : form.logos.some((logo) => logo.fileId === model.ourLogo?.fileId) ? t('logo.oursOn') : null}
      onFile={(file) => actions?.onLogoFile?.(at, file)}
      onOurs={() => actions?.onOurLogo?.(at)}
      onTakeOff={() => (at >= form.logos.length ? gone(form) : gone(removeLogo(form, at)))}
    />
  )

  return (
    <div className="fw-bxl-page" {...kept}>
      <Bar model={model} {...(actions ? { actions } : {})} />
      {model.problem && (
        <Banner tone="danger" title={say(model.problem)} action={model.stale ? <Button size="sm" onClick={() => actions?.onLoadAgain?.()}>{t('loadAgain')}</Button> : undefined} />
      )}
      {!can.manage && <Banner tone="info" title={t('held.readOnly')} />}
      {can.manage && isNew(model) && <Banner tone="info" title={customer ? t('newFor', { name: customer }) : t('newForAll')} />}
      <div className="fw-bxl-cols">
        <div className="fw-bxl-stage">
          <LabelPicture
            form={form}
            picture={picture}
            pictures={model.pictures}
            signIn={model.signIn}
            chosen={chosen}
            label={t('live')}
            partLabel={(text) => t('partOf', { text })}
            logoLabel={logoName}
            codeLabel={t('code.row')}
            onChoose={fromLabel}
            onFits={onFits}
          />
          <p className="fw-bxl-note">{t('liveNote')}</p>
          {/* What every stranger on the way reads: the product's name only where somebody chose it. */}
          <p className="fw-bxl-note">{t(saysField(form.rows, 'STYLE') ? 'stranger.reads' : 'stranger.not')}</p>
          {!fits && <Banner tone="warning" title={t('tooMuch')} />}
        </div>
        <div className="fw-bxl-panel" onKeyDown={onKeys}>
          <section>
            <h2 id={ON_ID} tabIndex={-1}>
              {t('on.title')}
            </h2>
            <div className="fw-bxl-list">
              {form.logos.map((logo, at) => (
                <div key={logo.fileId} className="fw-bxl-fixed">
                  <RowHead part={logoPart(at)} name={logoName(at)} open={chosen === logoPart(at)} onChoose={choose} />
                  {chosen === logoPart(at) && can.manage && logoEditor(at)}
                </div>
              ))}
              {adding && can.manage && (
                <div className="fw-bxl-fixed">
                  <RowHead part={logoPart(form.logos.length)} name={form.logos.length === 0 ? t('logo.first') : t('logo.second')} open onChoose={choose} />
                  {logoEditor(form.logos.length)}
                </div>
              )}
              {rows.length > 0 && (
                <OrderedList
                  label={t('on.title')}
                  items={rows.map((row) => row.id)}
                  onChange={(ids) => change(moveRows(form, ids))}
                  itemLabel={(id) => (byId.has(id) ? nameOfField(byId.get(id)!) : id)}
                  disabled={!can.manage}
                  keyboardGrip
                  liveDrag
                  renderItem={(id) => {
                    const row = byId.get(id)
                    if (!row) return null
                    return (
                      <>
                        <RowHead part={id} name={nameOfField(row)} mark={row.big ? t('row.big') : null} open={chosen === id} onChoose={choose} />
                        {chosen === id && can.manage && (
                          <RowEditor row={row} nameNotPrinted={nameNotPrinted(form, row)} language={form.language} {...(problems[id] ? { problem: problems[id] } : {})} onForm={(edit) => change(edit(form))} onTakeOff={() => gone(takeOff(form, id))} />
                        )}
                      </>
                    )
                  }}
                />
              )}
              {form.showCode && (
                <div className="fw-bxl-fixed">
                  <RowHead part={CODE_PART} name={t('code.row')} open={chosen === CODE_PART} onChoose={choose} />
                  {chosen === CODE_PART && can.manage && (
                    <div className="fw-bxl-edit">
                      <p className="fw-bxl-hint">{t('code.warning')}</p>
                      <div className="fw-bxl-buttons">
                        <Button size="sm" onClick={() => gone(setCode(form, false))}>
                          {t('row.takeOff')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {rows.length === 0 && <p className="fw-bxl-hint">{t('on.none')}</p>}
            </div>
          </section>
          {!form.showCode && <Banner tone="warning" title={t('code.off')} />}
          {can.manage && (
            <section>
              <h2 id={ADD_ID} tabIndex={-1}>
                {t('add.title')}
              </h2>
              <div className="fw-bxl-buttons">
                <Add
                  label={t('add.own')}
                  heldReason={ownRowsLeft(form) <= 0 ? t('add.ownFull') : null}
                  onClick={() => {
                    const id = globalThis.crypto.randomUUID()
                    next.current = headId(id)
                    change(addOwn(form, id))
                    choose(id)
                  }}
                />
                {form.logos.length < MARK_LOGOS_MAX && !adding && (
                  <Add
                    label={form.logos.length === 0 ? t('logo.first') : t('logo.second')}
                    onClick={() => {
                      next.current = headId(logoPart(form.logos.length))
                      choose(logoPart(form.logos.length))
                    }}
                  />
                )}
                {!form.showCode && (
                  <Add
                    label={t('code.row')}
                    onClick={() => {
                      next.current = headId(CODE_PART)
                      change(setCode(form, true))
                      choose(CODE_PART)
                    }}
                  />
                )}
                {off.fields.map((field) => (
                  <Add
                    key={field}
                    label={t(`field.${field}`)}
                    onClick={() => {
                      const value = addField(form, field)
                      const id = rowsOn(value).at(-1)!.id
                      next.current = headId(id)
                      change(value)
                      choose(id)
                    }}
                  />
                ))}
                {off.own.map((row) => (
                  <Add
                    key={row.id}
                    label={nameOfField(row)}
                    heldReason={ownRowsLeft(form) <= 0 ? t('add.ownFull') : null}
                    onClick={() => {
                      next.current = headId(row.id)
                      change(putBack(form, row.id))
                      choose(row.id)
                    }}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
      {model.removing && mayRemove(model) && (
        <Modal
          open
          onClose={() => actions?.onRemoving?.(false)}
          title={t('remove.title')}
          size="sm"
          footer={
            <>
              <Button variant="quiet" heldReason={say(removeHeld(model))} onClick={() => actions?.onRemoving?.(false)}>
                {t('remove.keep')}
              </Button>
              <Button variant="primary" heldReason={say(removeHeld(model))} onClick={() => actions?.onRemove?.()}>
                {model.busy === 'remove' && <Spinner size={14} />} {t('remove.go')}
              </Button>
            </>
          }
        >
          <p>{t('remove.body', { name: customer ?? t('remove.them') })}</p>
          {model.dirty && <p>{t('remove.unsaved')}</p>}
        </Modal>
      )}
      <Chooser model={model} {...(actions ? { actions } : {})} />
      {model.leaving && (
        <Modal
          open
          onClose={() => actions?.onLeaveStay?.()}
          title={t('leave.title')}
          size="sm"
          footer={
            <>
              <Button variant="quiet" onClick={() => actions?.onLeaveStay?.()}>
                {t('leave.stay')}
              </Button>
              <Button onClick={() => actions?.onLeaveDiscard?.()}>{t('leave.discard')}</Button>
              <Button variant="primary" heldReason={say(saveHeld(model))} onClick={() => actions?.onLeaveSave?.()}>
                {t('save')}
              </Button>
            </>
          }
        >
          <p>{t('leave.body')}</p>
        </Modal>
      )}
    </div>
  )
}

// ---- whose label, its language, Print a test label, Save --------------------------------------------------------------------------

function Bar({ model, actions }: { model: BoxLabelsModel; actions?: BoxLabelsActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const say = (value: Words | null): string | null => (value ? t(value.key, value.params) : null)
  const languages = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'language' })
    return languagesFor(model.form.language).map((code) => {
      const name = names.of(code) ?? code
      return { value: code, label: name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) }
    })
  }, [locale, model.form.language])
  const templates = model.templates.state === 'ready' ? model.templates.value : []
  const own = ownLabels(templates).map((template) => ({ value: template.partyId!, label: template.party?.legalName ?? template.partyId!, trailing: t('who.own') }))
  const fresh = model.partyId !== null && !own.some((option) => option.value === model.partyId) ? [{ value: model.partyId, label: customerName(model) ?? model.partyId, trailing: t('who.new') }] : []
  return (
    <div className="fw-bxl-bar">
      <Listbox
        ariaLabel={t('who.label')}
        width={240}
        value={model.partyId ?? ALL}
        options={[{ value: ALL, label: t('who.all') }, ...own, ...fresh]}
        onChange={(value) => actions?.onOpenLabel?.(value === ALL ? null : value)}
        actionsLabel={t('who.more')}
        actions={
          model.can.manage
            ? [{ id: 'new', label: t('who.for'), icon: <Plus size={14} aria-hidden />, onSelect: () => actions?.onChooser?.({ partyId: null }), ...(model.can.customers ? {} : { heldReason: t('who.noCustomers') }) }]
            : []
        }
      />
      <Listbox ariaLabel={t('language')} width={130} disabled={!model.can.manage} value={model.form.language} options={languages} onChange={(value) => actions?.onForm?.(setLanguage(model.form, value))} />
      <div className="fw-bxl-bar-end">
        {mayRemove(model) && (
          <Button variant="quiet" wrap heldReason={say(removeHeld(model))} onClick={() => actions?.onRemoving?.(true)}>
            {t('remove.go')}
          </Button>
        )}
        <Button id={PRINT_ID} heldReason={say(printHeld(model))} onClick={() => actions?.onPrint?.()}>
          {model.busy === 'print' ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t('print')}
        </Button>
        <Button id={SAVE_ID} variant="primary" heldReason={say(saveHeld(model))} aria-keyshortcuts="Meta+S Control+S" onClick={() => actions?.onSave?.()}>
          {model.busy === 'save' && <Spinner size={14} />} {t('save')}
        </Button>
      </div>
    </div>
  )
}

/** "Label for a customer…": the customers and brands without a label of their own. */
function Chooser({ model, actions }: { model: BoxLabelsModel; actions?: BoxLabelsActions }) {
  const t = useT(NS)
  const read = useT(DEPTH_NS)
  const choice = choiceOf(model)
  if (!model.chooser) return null
  const picked = model.chooser.partyId
  return (
    <Modal
      open
      onClose={() => actions?.onChooser?.(null)}
      title={t('chooser.title')}
      size="sm"
      footer={
        <>
          <Button variant="quiet" onClick={() => actions?.onChooser?.(null)}>
            {t('chooser.cancel')}
          </Button>
          {choice.state === 'choose' && (
            <Button variant="primary" heldReason={picked ? null : t('chooser.pickFirst')} onClick={() => picked && actions?.onOpenLabel?.(picked)}>
              {t('chooser.go')}
            </Button>
          )}
        </>
      }
    >
      {choice.state === 'loading' && (
        <p role="status">
          <Spinner size={14} /> {t('chooser.loading')}
        </p>
      )}
      {choice.state === 'error' && (
        <Banner tone="danger" title={t('chooser.failed')} action={<Button size="sm" onClick={() => actions?.onReadCustomers?.()}>{t('again')}</Button>}>
          {read(choice.problem.key, choice.problem.params)}
        </Banner>
      )}
      {(choice.state === 'none' || choice.state === 'nobody') && <p>{t(`chooser.${choice.state}`)}</p>}
      {choice.state === 'choose' && (
      <Field label={t('chooser.customer')} hint={t('chooser.hint')}>
        <Listbox options={choice.customers.map((customer) => ({ value: customer.id, label: customer.legalName, searchText: customer.code }))} value={picked ?? ''} placeholder={t('chooser.pick')} onChange={(partyId) => actions?.onChooser?.({ partyId })} />
      </Field>
      )}
    </Modal>
  )
}

// ---- one row -------------------------------------------------------------------------------------------------------------------------

function RowHead({ part, name, mark = null, open, onChoose }: { part: string; name: string; mark?: string | null; open: boolean; onChoose: (part: string | null) => void }) {
  return (
    <Button id={headId(part)} variant="quiet" size="sm" block wrap aria-expanded={open} onClick={() => onChoose(open ? null : part)}>
      <span className="fw-bxl-row" data-open={open || undefined}>
        <span>{name}</span>
        {mark && <em>{mark}</em>}
      </span>
    </Button>
  )
}

const Add = ({ label, heldReason = null, onClick }: { label: string; heldReason?: string | null; onClick: () => void }) => (
  <Button size="sm" wrap heldReason={heldReason} onClick={onClick}>
    <Plus size={13} aria-hidden /> {label}
  </Button>
)

type Edit = (form: BoxLabelsModel['form']) => BoxLabelsModel['form']

function RowEditor({ row, nameNotPrinted: unprinted, language, problem, onForm, onTakeOff }: { row: MarkTemplateRow; nameNotPrinted: boolean; language: string; problem?: { readonly name?: Words; readonly text?: Words }; onForm: (edit: Edit) => void; onTakeOff: () => void }) {
  const t = useT(NS)
  const print = useLabelWords(language)
  const say = (value: Words | undefined): string | undefined => (value ? t(value.key, value.params) : undefined)
  const usual = row.kind === 'FIELD' ? (row.field === 'SHIP_TO' && row.big ? print('label.deliverTo') : usualName(row.field, language)) : null
  return (
    <div className="fw-bxl-edit">
      {row.kind === 'OWN' && (
        <SegmentedControl
          size="sm"
          wrap
          ariaLabel={t('own.kind')}
          value={row.perShipment ? 'typed' : 'same'}
          options={[
            { value: 'same', label: t('own.same') },
            { value: 'typed', label: t('own.typed') },
          ]}
          onChange={(value) => onForm((form) => setPerShipment(form, row.id, value === 'typed'))}
        />
      )}
      <Field label={row.kind === 'OWN' && !row.perShipment ? t('own.nameOptional') : t('row.name')} error={say(problem?.name)} hint={unprinted ? t('row.nameNotPrinted') : undefined}>
        <Input
          id={fieldId(row.id, 'name')}
          size="sm"
          maxLength={MARK_ROW_NAME_MAX}
          value={row.kind === 'FIELD' ? (row.name ?? usual ?? '') : row.name}
          placeholder={row.kind === 'OWN' ? t(row.perShipment ? 'own.namePlaceholderTyped' : 'own.namePlaceholder') : (usual ?? undefined)}
          onChange={(event) => onForm((form) => rename(form, row.id, event.target.value, usual))}
        />
      </Field>
      {row.kind === 'OWN' && !row.perShipment && (
        <Field label={t('own.text')} error={say(problem?.text)}>
          <Input id={fieldId(row.id, 'text')} size="sm" maxLength={MARK_ROW_TEXT_MAX} value={row.text ?? ''} placeholder={t('own.textPlaceholder')} onChange={(event) => onForm((form) => setText(form, row.id, event.target.value))} />
        </Field>
      )}
      {row.kind === 'OWN' && row.perShipment && <p className="fw-bxl-hint">{t('own.typedHint')}</p>}
      {row.kind === 'FIELD' && PRINTS_NOTHING.includes(row.field) && <p className="fw-bxl-hint">{t('row.nothingYet')}</p>}
      <div className="fw-bxl-buttons">
        <Button size="sm" onClick={() => onForm((form) => setBig(form, row.id, !row.big))}>
          {row.big ? t('row.makeSmall') : t('row.makeBig')}
        </Button>
        <Button size="sm" onClick={onTakeOff}>
          {t('row.takeOff')}
        </Button>
      </div>
    </div>
  )
}

function LogoEditor({ isNew: fresh, uploadHeld, oursHeld, busy, onFile, onOurs, onTakeOff }: { isNew: boolean; uploadHeld: string | null; oursHeld: string | null; busy: boolean; onFile: (file: File) => void; onOurs: () => void; onTakeOff: () => void }) {
  const t = useT(NS)
  const input = useRef<HTMLInputElement>(null)
  const hint = useId()
  return (
    <div className="fw-bxl-edit">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onFile(file)
          event.target.value = ''
        }}
      />
      <div className="fw-bxl-buttons">
        <Button size="sm" heldReason={uploadHeld} aria-describedby={hint} onClick={() => input.current?.click()}>
          {busy ? <Spinner size={13} /> : <ImagePlus size={13} aria-hidden />} {fresh ? t('logo.add') : t('logo.change')}
        </Button>
        <Button size="sm" heldReason={busy ? uploadHeld : oursHeld} onClick={onOurs}>
          {t('logo.ours')}
        </Button>
        <Button size="sm" onClick={onTakeOff}>
          {fresh ? t('logo.cancel') : t('logo.remove')}
        </Button>
      </div>
      <p id={hint} className="fw-bxl-hint">
        {t('logo.hint')}
      </p>
    </div>
  )
}
