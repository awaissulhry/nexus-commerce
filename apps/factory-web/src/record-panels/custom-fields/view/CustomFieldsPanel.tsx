'use client'

import { Pencil, RefreshCw, Search, X, XCircle } from 'lucide-react'
import { Banner, Card, EmptyState, Field as DsField, KeyValue } from '@nexus/ui/components'
import { Button, Input, RadioCard, SegmentedControl, Skeleton, Tag } from '@nexus/ui/primitives'
import { DateField, EditModeBar, Listbox, MultiSelect } from '../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { Translate } from '../../../lib/i18n/messages' // F-OO-213
import { WithMessages } from '../../i18n'
import type { Field } from '../../../areas/admin/fields/api'
import { FIELDS_NS, labelIn, previewSections, sectionText } from '../../../areas/admin/fields/model'
import type { RecordValue } from '../api'
import { changedCount, DEFAULT_CURRENCY, valueWords, type Draft, type DraftValue, type RefDraft } from '../model'
import { foldedRead, type FoldedRead } from '../model' // F-OO-212
import '../custom-fields.css'

/** The ONE view model of a record's custom-fields section (use-custom-fields.ts maps the API to it). */
export interface CustomFieldsModel {
  /** The record's name as its page shows it (SO-0042). */
  recordLabel: string
  /** F-OO-212: who reads a field shown in the portal on this record type (a `cf.portal.*` key: "Customer sees it"); null or absent:
   *  the portal reads nothing of this record type, so no label carries the tag. */
  portalTag?: string | null
  state: 'loading' | 'ready' | 'error'
  /** A failed read, a `cf.fault.*` key. */
  fault: string | null
  fields: readonly Field[]
  values: readonly RecordValue[]
  canEdit: boolean
  editing: boolean
  draft: Draft
  /** What is wrong with a field's value, by code (`cf.check.*` / `cf.fault.*`). */
  problems: Readonly<Record<string, string>>
  saving: boolean
  saveFault: string | null
  /** Someone else changed the values while this person edits. */
  changedElsewhere: boolean
  // ---- F-OO-213 (B-OO-014; 11-design §8.2, §8.3): the record's own state for its values ----
  /** Why Edit is held for every reader: 'FINAL' — the record never changes again (a closed or cancelled order); 'ROLE' / null / absent:
   *  only the role holds it (`canEdit`). */
  editHeld?: 'FINAL' | 'ROLE' | null
  /** The record's own version moved since it was read (someone changed the order first): Save again / Discard mine; the draft kept. */
  recordChanged?: boolean
  /** The fields someone saved meanwhile (by code), named under "Someone saved these fields first". */
  changedFields?: readonly string[]
  // ---- end F-OO-213
  /** F-OO-211: read-only on this page (a reader who can change nothing there): the values, and no Edit at all. */
  readOnly?: boolean
  /** Who a person field may name. */
  people: readonly { id: string; name: string }[]
  /** The record's files a file field may name (null: the person may not read its files). */
  files: readonly { id: string; name: string }[] | null
  /** The link picker open on one field: what is typed and what global search found. */
  link: { code: string; query: string; options: { value: string; label: string }[]; loading: boolean; error: string | null } | null
}

export interface CustomFieldsActions {
  onEdit?: () => void
  onDiscard?: () => void
  onDraft?: (code: string, value: DraftValue) => void
  onSave?: () => void
  /** F-OO-213: after "Someone changed {record} first": read the record again and send the same changes at its new version. */
  onSaveAgain?: () => void
  onRetry?: () => void
  onReload?: () => void
  /** Open (a code and what is typed) or close (null) the link picker. */
  onLinkQuery?: (code: string | null, query: string) => void
  onLinkPick?: (code: string, ref: RefDraft) => void
}

/**
 * The custom-fields section of every record that takes them (B-W2b-431; design admin.fields "The record panels show a
 * custom-fields section", the fields added in Admin › Fields & lists): the fields the reader may see, by section, with
 * their values in the reader's language — a money field only with its grain, a personal one only with the right (the API
 * leaves the others out) — and, for a person who may change the record, Edit: one control per type, ⌘S saves every change
 * at once, each refusal said at its field. A value the list no longer offers stays, marked.
 * F-OO-212 (order overview 11-design §8.2; it reaches every record page: one shared part): read, only the filled fields are rows —
 * the empty ones fold into one line, "Not filled: Fair date (required)" ("None filled yet: …" when none is) — and a field shown in
 * the portal carries "Customer sees it" (the portal's reader of this record type) on its label, in edit mode too. Edit lists every field.
 * F-OO-213 (11-design §8.2): a closed or cancelled order holds Edit in words ("SO-0042 is closed or cancelled: its fields no longer
 * change."); someone changed the order first: "Someone changed SO-0042 first" with Save again and Discard mine (the draft kept); the
 * fields a colleague saved meanwhile are named under "Someone saved these fields first".
 */
export function CustomFieldsPanel({ model, actions }: { model: CustomFieldsModel; actions?: CustomFieldsActions }) {
  return (
    <WithMessages namespaces={[FIELDS_NS]}>
      <Card padded className="fw-cfield-card">
        <Panel model={model} actions={actions} />
      </Card>
    </WithMessages>
  )
}

function Panel({ model, actions }: { model: CustomFieldsModel; actions?: CustomFieldsActions }) {
  const t = useT(FIELDS_NS)
  const locale = useLocale()
  const recordLabel = model.recordLabel
  if (model.state === 'loading') {
    return (
      <section className="fw-cfield" aria-busy="true" aria-label={t('cf.title')}>
        <Skeleton height={20} width="40%" />
        <Skeleton height={64} />
        <span className="fw-cfield-muted">{t('cf.loading')}</span>
      </section>
    )
  }
  if (model.state === 'error') {
    return (
      <section className="fw-cfield" aria-label={t('cf.title')}>
        <EmptyState icon={<XCircle size={20} aria-hidden />} title={t('cf.errorTitle')} description={t(model.fault ?? 'cf.fault.read')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('error.retry')}</Button>} />
      </section>
    )
  }
  const sections = previewSections(model.fields)
  const byCode = new Map(model.values.map((value) => [value.code, value]))
  // F-OO-212: read, only the filled rows (a section with none left out); the empty fields in one folded line.
  const read = foldedRead(model.fields, model.values)
  const shown: FoldedRead['sections'] = model.editing ? sections : read.sections
  const portalTag = model.portalTag ?? null
  const count = model.editing ? changedCount(model.fields, model.values, model.draft) : 0
  const problems = Object.keys(model.problems).length

  return (
    <section className="fw-cfield" aria-label={t('cf.title')}>
      <div className="fw-cfield-head">
        <div>
          <h3 className="fw-cfield-title">{t('cf.title')}</h3>
          <p className="fw-cfield-muted">{t('cf.hint', { record: recordLabel })}</p>
        </div>
        {!model.editing && !model.readOnly /* F-OO-211 */ && (
          <Button size="sm" heldReason={editHeldWords(model, t)} onClick={() => actions?.onEdit?.()}>
            <Pencil size={13} aria-hidden /> {t('cf.edit')}
          </Button>
        )}
      </div>
      {/* F-OO-213: the order moved since it was read (its version): what was typed stays — Save again, or Discard mine. */}
      {model.recordChanged && (
        <Banner
          tone="warning"
          title={t('cf.recordChanged', { record: recordLabel })}
          action={
            <>
              <Button size="sm" variant="primary" heldReason={model.saving ? t('cf.saving') : null} onClick={() => actions?.onSaveAgain?.()}>
                {t('cf.saveAgain')}
              </Button>
              <Button size="sm" onClick={() => actions?.onDiscard?.()}>
                {t('cf.discardMine')}
              </Button>
            </>
          }
        >
          {t('cf.recordChangedBody')}
        </Banner>
      )}
      {model.changedElsewhere && (
        <Banner tone="info" title={t('cf.changedTitle')} action={<Button size="sm" onClick={() => actions?.onReload?.()}><RefreshCw size={13} aria-hidden /> {t('cf.reload')}</Button>}>
          {t('cf.changedBody')}
          {/* F-OO-213: which fields a colleague saved meanwhile (found by Save again). */}
          {(model.changedFields?.length ?? 0) > 0 && <span className="fw-cfield-changed">{t('cf.changedFields', { fields: changedLabels(model, locale) })}</span>}
        </Banner>
      )}
      {model.editing && (
        <EditModeBar
          message={t('cf.editing')}
          count={count}
          busy={model.saving}
          saveShortcut
          applyLabel={t('cf.save')}
          applyHeldReason={problems > 0 ? t('cf.fixFirst', { count: problems }) : count === 0 ? t('cf.nothingChanged') : null}
          onApply={() => actions?.onSave?.()}
          onDiscard={() => actions?.onDiscard?.()}
        />
      )}
      {model.saveFault && <Banner tone="danger" title={t(model.saveFault, { record: recordLabel } /* F-OO-213: cf.heldFinal names the record */)} />}
      {shown.map((section) => (
        <div key={section.section} className="fw-cfield-section">
          {(shown.length > 1 || section.section !== 'custom') && <h4 className="fw-cfield-section-title">{sectionText(section.section) ?? t('section.custom')}</h4>}
          {model.editing ? (
            <div className="fw-cfield-grid">
              {section.fields.map((field) => (
                <EditControl key={field.code} field={field} model={model} actions={actions} portalTag={portalTag} />
              ))}
            </div>
          ) : (
            <KeyValue
              columns={2}
              labelCase="sentence"
              items={section.fields.map((field) => {
                const words = valueWords(field, byCode.get(field.code), locale)
                const value =
                  words.text === null ? (
                    <span className="fw-cfield-muted">{t(words.hidden ? (field.type === 'LINK' ? 'cf.hiddenRecord' : 'cf.hiddenValue') : 'cf.notFilled')}</span>
                  ) : (
                    <span className="fw-cfield-value">
                      <span>{field.type === 'YES_NO' ? t(`cf.${words.text}`) : words.text}</span>
                      {words.inactive && <Tag tone="neutral">{t('cf.inactive')}</Tag>}
                    </span>
                  )
                return { label: <FieldLabel field={field} portalTag={portalTag} />, value }
              })}
            />
          )}
        </div>
      ))}
      {/* F-OO-212: the empty fields, folded into one line (a required one says so). */}
      {!model.editing && read.empty.length > 0 && <NotFilled empty={read.empty} none={read.sections.length === 0} />}
    </section>
  )
}

// ---- F-OO-213: why Edit waits — a closed or cancelled order first (nobody may: the record never changes again), then the role ----
function editHeldWords(model: CustomFieldsModel, t: Translate): string | null {
  if (model.editHeld === 'FINAL') return t('cf.heldFinal', { record: model.recordLabel })
  return model.canEdit ? null : t('cf.noEdit', { record: model.recordLabel })
}

/** The fields a colleague saved meanwhile, by their labels in the reader's language (a code the section no longer lists as itself). */
function changedLabels(model: CustomFieldsModel, locale: Parameters<typeof labelIn>[1]): string {
  return (model.changedFields ?? []).map((code) => {
    const field = model.fields.find((entry) => entry.code === code)
    return field ? labelIn(field, locale) : code
  }).join(', ')
}
// ---- end F-OO-213

// ---- F-OO-212: "Not filled: Fair date (required), Rush packaging" — or "None filled yet: …" when no field is filled ----
function NotFilled({ empty, none }: { empty: readonly Field[]; none: boolean }) {
  const t = useT(FIELDS_NS)
  const locale = useLocale()
  const fields = empty.map((field) => (field.required ? t('cf.requiredField', { field: labelIn(field, locale) }) : labelIn(field, locale))).join(', ')
  return <p className="fw-cfield-muted fw-cfield-folded">{none ? t('cf.noneFilled', { fields }) : t('cf.notFilledList', { count: empty.length, fields })}</p>
}
// ---- end F-OO-212

function FieldLabel({ field, portalTag = null }: { field: Field; /* F-OO-212 */ portalTag?: string | null }) {
  const t = useT(FIELDS_NS)
  const locale = useLocale()
  return (
    <span className="fw-cfield-label">
      <span>{labelIn(field, locale)}</span>
      {field.audience === 'MONEY' && field.grain && <Tag tone="info">{t(`grain.${field.grain}`)}</Tag>}
      {field.audience === 'PERSONAL' && <Tag tone="warning">{t('cf.personal')}</Tag>}
      {/* F-OO-212: a field the portal's reader sees ("Customer sees it"): said before anyone types internal words into it. */}
      {portalTag && field.shownInPortal && <Tag tone="info">{t(portalTag)}</Tag>}
    </span>
  )
}

function EditControl({ field, model, actions, portalTag = null }: { field: Field; model: CustomFieldsModel; actions?: CustomFieldsActions; /* F-OO-212 */ portalTag?: string | null }) {
  const t = useT(FIELDS_NS)
  const locale = useLocale()
  const draft = model.draft[field.code]
  const problem = model.problems[field.code]
  const set = (value: DraftValue) => actions?.onDraft?.(field.code, value)
  const label = labelIn(field, locale)
  const held = new Set(model.values.find((value) => value.code === field.code) ? [model.values.find((value) => value.code === field.code)!.value].flat().map(String) : [])
  const options = (field.picklist?.values ?? [])
    .filter((value) => value.active || held.has(value.code))
    .map((value) => ({ value: value.code, label: value.active ? labelIn(value, locale) : t('cf.inactiveOption', { value: labelIn(value, locale) }) }))
  const hint = field.type === 'NUMBER' && field.unit ? t('preview.unit', { unit: field.unit }) : field.type === 'SELECT' || field.type === 'MULTI_SELECT' ? (options.length < (field.picklist?.values.length ?? 0) ? t('cf.someOff') : undefined) : undefined

  let control
  switch (field.type) {
    case 'NUMBER':
      control = <Input inputMode="decimal" value={typeof draft === 'string' ? draft : ''} suffix={field.unit ?? undefined} onChange={(event) => set(event.target.value)} />
      break
    case 'MONEY': {
      const money = draft && typeof draft === 'object' && 'amount' in draft ? draft : { amount: '', currency: DEFAULT_CURRENCY }
      control = (
        <span className="fw-cfield-money">
          <Input inputMode="decimal" value={money.amount} aria-label={label} onChange={(event) => set({ ...money, amount: event.target.value })} />
          <Input value={money.currency} maxLength={3} aria-label={t('cf.currency')} className="fw-cf-currency" onChange={(event) => set({ ...money, currency: event.target.value.toUpperCase() })} />
        </span>
      )
      break
    }
    case 'DATE':
      control = <DateField value={typeof draft === 'string' ? draft : ''} clearable onChange={(value) => set(value)} />
      break
    case 'SELECT':
      control = <Listbox options={options} value={typeof draft === 'string' ? draft : ''} emptyLabel={t('cf.notFilled')} onChange={(value) => set(value)} ariaLabel={label} />
      break
    case 'MULTI_SELECT':
      control = <MultiSelect options={options} value={Array.isArray(draft) ? [...(draft as string[])] : []} placeholder={t('cf.notFilled')} onChange={(value) => set(value)} ariaLabel={label} />
      break
    case 'PERSON': {
      const ref = refOf(draft)
      const known = model.people.some((person) => person.id === ref.id)
      control = (
        <Listbox
          options={[...model.people.map((person) => ({ value: person.id, label: person.name })), ...(ref.id && !known ? [{ value: ref.id, label: ref.words ?? t('cf.hiddenValue') }] : [])]}
          value={ref.id ?? ''}
          emptyLabel={t('cf.notFilled')}
          searchable={model.people.length > 8}
          onChange={(value) => set({ id: value || null, words: model.people.find((person) => person.id === value)?.name ?? null })}
          ariaLabel={label}
        />
      )
      break
    }
    case 'FILE': {
      const ref = refOf(draft)
      control =
        model.files === null ? (
          <span className="fw-cfield-muted">{ref.words ?? t('cf.notFilled')} · {t('cf.noFiles')}</span>
        ) : (
          <Listbox
            options={[...model.files.map((file) => ({ value: file.id, label: file.name })), ...(ref.id && !model.files.some((file) => file.id === ref.id) ? [{ value: ref.id, label: ref.words ?? t('cf.hiddenValue') }] : [])]}
            value={ref.id ?? ''}
            emptyLabel={t('cf.notFilled')}
            onChange={(value) => set({ id: value || null, words: model.files?.find((file) => file.id === value)?.name ?? null })}
            ariaLabel={label}
          />
        )
      break
    }
    case 'LINK': {
      const ref = refOf(draft)
      const open = model.link?.code === field.code ? model.link : null
      control = (
        <span className="fw-cfield-link">
          <span className="fw-cfield-value">
            {ref.id ? <span>{ref.words ?? t('cf.hiddenRecord')}</span> : <span className="fw-cfield-muted">{t('cf.notFilled')}</span>}
            {!open && (
              <Button size="sm" onClick={() => actions?.onLinkQuery?.(field.code, '')}>
                <Search size={13} aria-hidden /> {t(ref.id ? 'cf.linkChange' : 'cf.linkPick')}
              </Button>
            )}
            {ref.id && !field.required && (
              <Button size="sm" variant="quiet" onClick={() => set({ id: null, words: null })}>
                <X size={13} aria-hidden /> {t('cf.clear')}
              </Button>
            )}
          </span>
          {open && (
            <span className="fw-cfield-picker">
              <Input
                type="search"
                size="sm"
                autoFocus
                leadingIcon={<Search size={13} aria-hidden />}
                aria-label={t('cf.linkSearch', { record: field.linkRecordType ? t(`recordType.${field.linkRecordType}`) : t('cf.record') })}
                placeholder={t('cf.linkPlaceholder')}
                value={open.query}
                onChange={(event) => actions?.onLinkQuery?.(field.code, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    actions?.onLinkQuery?.(null, '')
                  }
                }}
              />
              <span className="fw-cfield-muted" role="status" aria-live="polite">
                {open.query.trim().length < 2 ? t('cf.linkType') : open.loading ? t('cf.linkLoading') : open.error ? t(open.error) : open.options.length === 0 ? t('cf.linkNone') : t('cf.linkFound', { count: open.options.length })}
              </span>
              {!open.loading && open.options.length > 0 && (
                <span className="fw-cfield-results" role="radiogroup" aria-label={t('cf.linkResults')}>
                  {open.options.map((option) => (
                    <RadioCard
                      key={option.value}
                      variant="row"
                      name={`fw-cf-link-${field.code}`}
                      value={option.value}
                      checked={ref.id === option.value}
                      selected={ref.id === option.value}
                      onChange={() => actions?.onLinkPick?.(field.code, { id: option.value, words: option.label })}
                      title={option.label}
                    />
                  ))}
                </span>
              )}
              <span>
                <Button size="sm" variant="quiet" onClick={() => actions?.onLinkQuery?.(null, '')}>
                  {t('cf.linkCancel')}
                </Button>
              </span>
            </span>
          )}
        </span>
      )
      break
    }
    case 'YES_NO':
      control = (
        <SegmentedControl
          ariaLabel={label}
          size="sm"
          value={typeof draft === 'string' ? draft || 'none' : 'none'}
          options={[
            { value: 'yes', label: t('cf.yes') },
            { value: 'no', label: t('cf.no') },
            { value: 'none', label: t('cf.notFilled') },
          ]}
          onChange={(value) => set(value === 'none' ? '' : value)}
        />
      )
      break
    default:
      control = <Input value={typeof draft === 'string' ? draft : ''} maxLength={4000} onChange={(event) => set(event.target.value)} />
  }
  return (
    <DsField label={<FieldLabel field={field} portalTag={portalTag} />} required={field.required} hint={hint} error={problem ? t(problem, { field: label }) : undefined}>
      {control}
    </DsField>
  )
}

const refOf = (draft: DraftValue | undefined): RefDraft => (draft && typeof draft === 'object' && 'id' in draft ? draft : { id: null, words: null })
