'use client'

import { useId, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Check, Info, MoreHorizontal, Plus, RotateCcw, Route, X } from 'lucide-react'
import { Banner, Combobox, Disclosure, Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Select, Tag, ToolbarButton } from '@nexus/ui/primitives'
import { OrderedList, Textarea } from '../../../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import type { RouteTemplate } from '../api'
import { NAME_MAX, REASON_MAX, TEMPLATE_NAME_MAX, type BuilderMode, type CopyOption, type PaletteRow, type StepRow } from '../model'
import { minutesWords, type Words } from '../../route/model'
import type { RouteParty } from '../../route/api'
import { DeptFlag } from './DeptFlag'
import '../builder.css'

/**
 * owb-pd6 step 6.2 (S4; design plan § 5w; prototype prod.js routeBuilder) — THE route builder, ONE centred window (a sheet on a phone,
 * the foot fixed: lib/window-shell): left the factory's departments (drag one into the route, or press its +; a small count says how
 * often it is in the route), right the route (free order: drag a step, its ↑ / ↓, or Alt+↑ / Alt+↓ on its row — the focus stays on the
 * moved row; minutes per step; take a step out; a department may be there twice), under them "Start from a copy", the route's name and
 * who it is for (a new route), why this order is different (one line), "Save as ready-made…". The rules show live (two steps or more,
 * the last step is Packing — they hold Save with words; no quality check is a note). Measured: every step row one height, every
 * department row one height, the step buttons end on one line. Phone: one column, the route first. Key hints in ONE ⓘ.
 * Draws its model; fetches nothing (../RouteBuilderWindow.tsx). Words: `products-route`.
 * owr-s4-6b (C3; owr-b-7's OrderedList `renderTrailing`): a step row reads "⋯ · flag n · name · [min] min · ↑ ↓ ×" — the × that takes
 * the step out stands AFTER ↑ ↓, in the DS list's trailing slot (prototype prod.js rbDel). Manage's ↑ ↓ key line joins the ONE ⓘ.
 * owr-s4-11 (look SP-10, prototype prod.js:312-330 routeBuilder): a department row starts with the design's "⋯" (its drag mark), every
 * department not on the floor says "new", "Save the route" carries its check, and "Save as ready-made" is solid — a press that cannot
 * save says why under it (the design's sayBad), only a running save holds it. The step row's own grip and arrows are the DS list's
 * (packages/ui OrderedList).
 * owr-s4-14c (look round 2 SP-10, prototype prod.js:316-321 routeBuilder): no ⓘ after "n minutes for one piece" (the design draws the
 * total alone; the two hint lines under the heads say how to add and move); "Start from a copy" is ONE field the room's width (the
 * design's select, prod.js:321) — the DS Combobox: the ready-made routes and the routes of products, the product search typed INTO it
 * (the typing still asks the server, a quarter second after the last key); on a phone a step keeps its name whole and its ↑ ↓ × go to a
 * second line (builder.css).
 */

/** A department dragged from the list carries its id under this type (a drop on the route adds it there). */
export const DEPARTMENT_DRAG = 'application/x-fw-department'

export interface BuilderViewModel {
  readonly mode: BuilderMode
  /** The product (or the order line) and which route. */
  readonly subtitle: string
  readonly palette: readonly PaletteRow[]
  readonly steps: readonly StepRow[]
  readonly total: string | null
  readonly errors: readonly Words[]
  readonly notes: readonly Words[]
  readonly copy: { readonly state: 'reading' | 'ready' | 'failed'; readonly templates: readonly CopyOption[]; readonly products: readonly CopyOption[]; readonly query: string }
  /** A model or customer route (new or edited): its name and who it is for; null: another mode. */
  readonly route: {
    readonly name: string
    readonly forWhom: 'MODEL' | 'CUSTOMER'
    readonly partyId: string | null
    /** The product is made for one customer: only that one may be named. */
    readonly fixedParty: RouteParty | null
    readonly customers: { readonly state: 'idle' | 'reading' | 'ready' | 'failed'; readonly list: readonly RouteParty[] }
  } | null
  /** One order line's exception: why; null: another mode. */
  readonly line: { readonly reason: string } | null
  /** "Save as ready-made…" and the ready-made routes (not for one order line). */
  readonly template: {
    readonly name: string
    readonly open: readonly RouteTemplate[]
    readonly closed: readonly RouteTemplate[]
    readonly busy: boolean
    readonly problem: Words | null
    /** The name of the ready-made route just saved. */
    readonly done: string | null
  } | null
  readonly save: { readonly held: Words | null; readonly busy: boolean; readonly problem: Words | null }
}

export interface BuilderViewActions {
  readonly onAdd: (departmentId: string) => void
  readonly onDrop: (departmentId: string, at: number | 'end') => void
  readonly onReorder: (keys: string[]) => void
  readonly onMove: (from: number, to: number) => void
  readonly onRemove: (index: number) => void
  readonly onMinutes: (index: number, text: string) => void
  readonly onCopy: (value: string) => void
  readonly onQuery: (text: string) => void
  readonly onName: (text: string) => void
  readonly onForWhom: (forWhom: 'MODEL' | 'CUSTOMER') => void
  readonly onParty: (partyId: string | null) => void
  readonly onReason: (text: string) => void
  readonly onTemplateName: (text: string) => void
  readonly onSaveTemplate: () => void
  readonly onTemplateOpen: (templateId: string, open: boolean) => void
  readonly onSave: () => void
  readonly onClose: () => void
}

export interface RouteBuilderProps {
  readonly model: BuilderViewModel
  readonly actions: BuilderViewActions
  /** The departments list's head: the Manage switch (step 6.3), drawn by the window only for the production manager. */
  readonly manageSwitch?: ReactNode
  /** The departments list in Manage (step 6.3); absent: the list to add from. */
  readonly manageList?: ReactNode
}

export function RouteBuilder({ model, actions, manageSwitch, manageList }: RouteBuilderProps) {
  const t = useT('products-route')
  const say = (words: Words) => t(words.key, words.params)
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      // owr-s4-17 (BASE owr-b-18): the design's width — prototype js/prod.js:324 `rbmodal` = 980 px (css/v2.css:993), not the DS xl 920
      width={980}
      icon={Route}
      tone="orange"
      title={t(`builder.title.${model.mode}`)}
      subtitle={model.subtitle}
      act={{ words: t(`builder.save.${model.mode}`), onAct: actions.onSave, held: model.save.held ? say(model.save.held) : null, busy: model.save.busy, icon: <Check size={14} /> }}
      // owr-s4-14c (S3 look W2-6b; prototype prod.js:330): a structure's route goes back to its structure — the foot says "Back"
      leave={model.mode === 'structure' ? t('builder.back') : undefined}
    >
      <RouteBuilderBody model={model} actions={actions} manageSwitch={manageSwitch} manageList={manageList} />
    </WindowShell>
  )
}

/** The window's body (the shell draws its name and its foot): drawn alone by the tests, which have no browser for the dialog. */
export function RouteBuilderBody({ model, actions, manageSwitch, manageList }: RouteBuilderProps) {
  const t = useT('products-route')
  const locale = useLocale()
  const say = (words: Words) => t(words.key, words.params)
  const keys = model.steps.map((step) => step.key)
  const copyId = useId()
  const templateId = useId()

  const dropAt = (event: DragEvent<HTMLElement>, at: number | 'end') => {
    const id = event.dataTransfer.getData(DEPARTMENT_DRAG)
    if (!id) return
    event.preventDefault()
    event.stopPropagation()
    actions.onDrop(id, at)
  }
  const overRoute = (event: DragEvent<HTMLElement>) => {
    if (Array.from(event.dataTransfer.types).includes(DEPARTMENT_DRAG)) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  }
  /** A drop on the route: before the first row whose middle is below the pointer, else at the end. */
  const dropOnRoute = (event: DragEvent<HTMLElement>) => {
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-nds-reorder-item]'))
    const index = rows.findIndex((row) => {
      const box = row.getBoundingClientRect()
      return event.clientY < box.top + box.height / 2
    })
    dropAt(event, index < 0 ? 'end' : index)
  }
  /** Alt+↑ / Alt+↓ anywhere on a step's row moves it (its field, its buttons); the focus stays where it is. */
  const moveByKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const key = (event.target as HTMLElement).closest('[data-nds-reorder-item]')?.querySelector('[data-rb-key]')?.getAttribute('data-rb-key')
    const from = model.steps.findIndex((step) => step.key === key)
    if (from < 0) return
    event.preventDefault()
    actions.onMove(from, from + (event.key === 'ArrowUp' ? -1 : 1))
  }

  const stepName = (step: StepRow) => (step.dept ? step.dept.shortName : t('routes.noDepartment'))
  // owr-s4-14c (SP-10; prototype prod.js:321 the select's two groups): the ready-made routes first, then the routes of products; a
  // Combobox has no group heads, so each choice says its group.
  const copyChoices = [
    ...model.copy.templates.map((option) => ({ value: option.value, label: t('builder.copy.inGroup', { group: t('builder.copy.templates'), option: t('builder.copy.option', { name: option.name, count: option.steps }) }) })),
    ...model.copy.products.map((option) => ({ value: option.value, label: t('builder.copy.inGroup', { group: t('builder.copy.products'), option: t('builder.copy.option', { name: option.name, count: option.steps }) }) })),
  ]

  return (
    <div className="fw-rb">
      {/* ---- left: the departments ---- */}
      <section className="fw-rb-col fw-rb-depts" aria-labelledby="fw-rb-depts-h">
        <div className="fw-rb-head">
          <h3 className="fw-rb-h" id="fw-rb-depts-h">
            {t('builder.departments')}
          </h3>
          <span className="fw-rb-count">{model.palette.length}</span>
          <span className="fw-rb-grow" />
          {manageSwitch}
        </div>
        {manageList ?? (
          <>
            <p className="fw-rb-hint">{t('builder.departmentsHint')}</p>
            {model.palette.length === 0 ? (
              <p className="fw-rb-hint">{t('builder.noDepartments')}</p>
            ) : (
              <ul className="fw-rb-list" aria-label={t('builder.departments')}>
                {model.palette.map((row) => (
                  <li
                    key={row.id}
                    className="fw-rb-dept"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData(DEPARTMENT_DRAG, row.id)
                      event.dataTransfer.setData('text/plain', row.dept.shortName)
                      event.dataTransfer.effectAllowed = 'copy'
                    }}
                  >
                    <MoreHorizontal size={14} className="fw-rb-grip" aria-hidden />
                    <DeptFlag dept={row.dept} />
                    <span className="fw-rb-name">{row.dept.shortName}</span>
                    {row.fresh && <Tag tone="neutral">{t('builder.new')}</Tag>}
                    <span className="fw-rb-grow" />
                    {row.count > 0 && <span className="fw-rb-times">{t('builder.times', { count: row.count })}</span>}
                    <ToolbarButton icon={<Plus size={16} />} label={t('builder.addOf', { name: row.dept.shortName })} onClick={() => actions.onAdd(row.id)} />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {/* ---- right: the route ---- */}
      <section className="fw-rb-col fw-rb-route" aria-labelledby="fw-rb-route-h">
        <div className="fw-rb-head">
          <h3 className="fw-rb-h" id="fw-rb-route-h">
            {t('builder.route')}
          </h3>
          <span className="fw-rb-count">{model.steps.length}</span>
          <span className="fw-rb-grow" />
          {/* owr-s4-14c (SP-10; prototype prod.js:326): the total alone — no ⓘ after it; a structure's route (S3 look W2-6b): "the minutes come
              from each product" (a structure has no minutes of its own) */}
          <span className="fw-rb-total">{model.mode === 'structure' ? t('builder.minutesFromProduct') : model.total === null ? t('routes.noMinutes') : t('builder.total', { minutes: minutesWords(model.total, locale) })}</span>
        </div>
        <p className="fw-rb-hint">{t('builder.routeHint')}</p>
        <div className="fw-rb-drop" onDragOver={overRoute} onDrop={dropOnRoute} onKeyDown={moveByKeys}>
          {model.steps.length > 0 && (
            <OrderedList
              label={t('builder.route')}
              items={keys}
              onChange={actions.onReorder}
              liveDrag
              itemLabel={(key) => {
                const step = model.steps.find((entry) => entry.key === key)
                return step ? t('builder.stepOf', { no: step.no, name: stepName(step) }) : key
              }}
              renderItem={(key) => {
                const index = model.steps.findIndex((entry) => entry.key === key)
                const step = model.steps[index]
                if (!step) return null
                return (
                  <span className="fw-rb-step" data-rb-key={step.key}>
                    <DeptFlag dept={step.dept} no={step.no} />
                    <b className={step.dept ? 'fw-rb-name' : 'fw-rb-name fw-rb-old'}>{stepName(step)}</b>
                    <span className="fw-rb-grow" />
                    {/* owr-s4-15b (S3 look W2-6b re-shoot; prototype css/v2.css:1334 `.rb-plan .rb-min{display:none}` "a structure has steps,
                        no minutes: the minutes are the product's"): a structure's route has NO minutes field on a step; every other mode keeps it. */}
                    {model.mode === 'structure' ? null : (
                      <Input
                        size="sm"
                        fieldClassName="fw-rb-min"
                        inputMode="decimal"
                        value={step.minutes}
                        aria-label={t('builder.minutesOf', { no: step.no, name: stepName(step) })}
                        aria-invalid={step.minutesBad || undefined}
                        onChange={(event) => actions.onMinutes(index, event.target.value)}
                        suffix={t('builder.min')}
                        affix="outside"
                      />
                    )}
                  </span>
                )
              }}
              renderTrailing={(key, index) => {
                const step = model.steps[index]
                return step && step.key === key ? <ToolbarButton icon={<X size={16} />} label={t('builder.removeOf', { no: step.no, name: stepName(step) })} onClick={() => actions.onRemove(index)} /> : null
              }}
            />
          )}
          <div className="fw-rb-end" onDragOver={overRoute} onDrop={(event) => dropAt(event, 'end')}>
            {model.steps.length > 0 ? t('builder.dropEnd') : t('builder.empty')}
          </div>
        </div>
        <div className="fw-rb-notes" aria-live="polite">
          {model.save.problem && <Banner tone="danger" title={say(model.save.problem)} />}
          {model.errors.length > 0 && (
            <Banner tone="warning" title={t('builder.errorsTitle', { count: model.errors.length })}>
              <ul className="fw-rb-issues">
                {model.errors.map((words, index) => (
                  <li key={`${words.key}:${index}`}>{say(words)}</li>
                ))}
              </ul>
            </Banner>
          )}
          {model.notes.map((words) => (
            <p key={words.key} className="fw-rb-note">
              <Info size={14} aria-hidden /> {say(words)}
            </p>
          ))}
        </div>
      </section>

      {/* ---- under them: a copy, the route's name or the line's reason, ready-made routes ---- */}
      <div className="fw-rb-more">
        {/* owr-s4-14c (SP-10; prototype prod.js:321): ONE field the room's width — the product search is typed INTO it. The DS Combobox
            filters what is read; the typing also reaches the server (onInput bubbles from its input), so a product past the first 50 is
            found too. A pick copies the route and empties the search. */}
        <Field label={<span id={copyId}>{t('builder.copy.label')}</span>} hint={model.copy.state === 'failed' ? t('builder.copy.failed') : model.copy.state === 'reading' ? t('builder.copy.reading') : undefined}>
          <span className="fw-rb-copyone" onInput={(event) => actions.onQuery((event.target as HTMLInputElement).value ?? '')}>
            <Combobox
              className="fw-rb-combo"
              labelledBy={copyId}
              value=""
              placeholder={t('builder.copy.choose')}
              labels={{ noMatches: t('builder.copy.none') }}
              options={copyChoices}
              onChange={(value) => {
                if (!value) return
                actions.onCopy(value)
                actions.onQuery('')
              }}
            />
          </span>
        </Field>

        {model.route && (
          <>
            <Field label={t('builder.name')} required>
              <Input value={model.route.name} maxLength={NAME_MAX} placeholder={t('builder.namePlaceholder')} onChange={(event) => actions.onName(event.target.value)} />
            </Field>
            <div className="fw-rb-for" role="group" aria-label={t('builder.forWhom')}>
              <span className="fw-rb-label">{t('builder.forWhom')}</span>
              <span className="fw-rb-chips">
                <FilterChip size="md" pressed={model.route.forWhom === 'MODEL'} onClick={() => actions.onForWhom('MODEL')}>
                  {t('builder.forModel')}
                </FilterChip>
                <FilterChip size="md" pressed={model.route.forWhom === 'CUSTOMER'} onClick={() => actions.onForWhom('CUSTOMER')}>
                  {model.route.fixedParty ? t('builder.forOnly', { customer: `${model.route.fixedParty.code} · ${model.route.fixedParty.name}` }) : t('builder.forCustomer')}
                </FilterChip>
              </span>
              {model.route.forWhom === 'CUSTOMER' && !model.route.fixedParty && (
                <Field label={t('builder.customer')} hint={model.route.customers.state === 'failed' ? t('builder.customersFailed') : model.route.customers.state === 'reading' ? t('builder.customersReading') : undefined}>
                  <Select value={model.route.partyId ?? ''} onChange={(event) => actions.onParty(event.target.value || null)}>
                    <option value="">{t('builder.customerPick')}</option>
                    {model.route.customers.list.map((party) => (
                      <option key={party.id} value={party.id}>
                        {party.code} · {party.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </div>
          </>
        )}

        {model.line && (
          <Field label={t('builder.reason')} required hint={t('builder.reasonHint')}>
            <Textarea value={model.line.reason} rows={2} maxLength={REASON_MAX} placeholder={t('builder.reasonPlaceholder')} onChange={(event) => actions.onReason(event.target.value)} />
          </Field>
        )}

        {model.template && (
          <div className="fw-rb-tpl">
            <Field label={t('builder.template.label')} htmlFor={templateId}>
              <span className="fw-rb-copy">
                <Input id={templateId} value={model.template.name} maxLength={TEMPLATE_NAME_MAX} placeholder={t('builder.template.placeholder')} onChange={(event) => actions.onTemplateName(event.target.value)} />
                <Button size="sm" heldReason={model.template.busy ? t('held.busy') : null} onClick={actions.onSaveTemplate}>
                  <Plus size={13} aria-hidden /> {t('builder.template.save')}
                </Button>
              </span>
            </Field>
            {model.template.done && <p className="fw-rb-note">{t('builder.template.done', { name: model.template.done })}</p>}
            {model.template.problem && <Banner tone="danger" title={say(model.template.problem)} />}
            {model.template.open.length + model.template.closed.length > 0 && (
              <Disclosure summary={t('builder.template.list', { count: model.template.open.length })}>
                <ul className="fw-rb-tpls">
                  {model.template.open.map((entry) => (
                    <li key={entry.id} className="fw-rb-tplrow">
                      <span className="fw-rb-tplname">{entry.name}</span>
                      <span className="fw-rb-times">{t('builder.copy.steps', { count: entry.steps.length })}</span>
                      <span className="fw-rb-grow" />
                      <ToolbarButton icon={<X size={16} />} label={t('builder.template.takeOut', { name: entry.name })} disabled={model.template?.busy} onClick={() => actions.onTemplateOpen(entry.id, false)} />
                    </li>
                  ))}
                </ul>
                {model.template.closed.length > 0 && (
                  <>
                    <p className="fw-rb-label">{t('builder.template.closed')}</p>
                    <ul className="fw-rb-tpls">
                      {model.template.closed.map((entry) => (
                        <li key={entry.id} className="fw-rb-tplrow">
                          <span className="fw-rb-tplname">{entry.name}</span>
                          <span className="fw-rb-times">{t('builder.copy.steps', { count: entry.steps.length })}</span>
                          <span className="fw-rb-grow" />
                          <Button size="sm" variant="quiet" heldReason={model.template?.busy ? t('held.busy') : null} onClick={() => actions.onTemplateOpen(entry.id, true)}>
                            <RotateCcw size={13} aria-hidden /> {t('builder.template.openAgain')}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Disclosure>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
