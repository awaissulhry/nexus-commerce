'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight, ListChecks, Palette, Plus, Ruler, Shirt } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, Select } from '@nexus/ui/primitives'
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules'
import { useT } from '../../../../lib/i18n/provider'
import { PartReading, Quiet, Section } from '../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { ColourLibraryRow } from '../../colours/model'
import { PageHead } from '../../library/parts'
import type { GroupView } from '../../options/api'
import type { ProductType } from '../../settings/api'
import type { ScaleRow } from '../../sizes/api'
import { PpeFields, settlePpe } from '../../styles/forms'
import { classOf, FIRST, heldOf, hexOf, ppeOf, SETUP_NS, type Form } from '../model'
import '../../library/library.css'
import '../set-up.css'

export type Read<Value> = { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly value: Value }

export interface SetUpModel {
  readonly prefix: string
  readonly can: { readonly sizes: boolean; readonly colours: boolean; readonly choices: boolean; readonly kinds: boolean }
  readonly sizes: Read<readonly ScaleRow[]>
  readonly colours: Read<{ readonly rows: readonly ColourLibraryRow[]; readonly unused: number | null; readonly sets: number | null }>
  readonly choices: Read<readonly GroupView[]>
  readonly kinds: Read<readonly ProductType[]>
  /** The ready routes a kind may take as its usual way. */
  readonly routes: readonly { readonly id: string; readonly name: string }[]
  readonly form: Form | null
  /** Who uses the thing that is open; null: not read, or nothing to say. */
  readonly users: { readonly names: readonly { readonly id: string; readonly name: string }[]; readonly count: number } | null
  readonly busy: boolean
  readonly problem: string | null
}

export interface SetUpActions {
  readonly onOpen: (form: Form | null) => void
  readonly onOpenList: (scale: ScaleRow) => void
  readonly onOpenChoice: (group: GroupView) => void
  readonly onOpenSize: (scale: ScaleRow, code: string) => void
  readonly onAddSize: (scale: ScaleRow, code: string) => Promise<boolean>
  readonly onAddAnswer: (group: GroupView, name: string) => Promise<boolean>
  readonly onSave: () => void
  readonly onTakeOff: () => void
  readonly onRetry: () => void
}

/** Four cards, no tabs. Draws one model and asks nothing itself. */
export function SetUpView({ model, actions }: { model: SetUpModel; actions: SetUpActions }) {
  const t = useT(SETUP_NS)
  return (
    <div className="fw-pt">
      <PageHead intro={t('intro')} />
      <div className="fw-su">
        <SizesCard model={model} actions={actions} />
        <ColoursCard model={model} actions={actions} />
        <ChoicesCard model={model} actions={actions} />
        <KindsCard model={model} actions={actions} />
      </div>
      {model.form && <SetUpWindow form={model.form} model={model} actions={actions} />}
    </div>
  )
}

/** Reading, failed, or the card's own body. */
function Body<Value>({ read, onRetry, children }: { read: Read<Value>; onRetry: () => void; children: (value: Value) => ReactNode }) {
  const t = useT(SETUP_NS)
  if (read.status === 'loading') return <PartReading rows={3} height={34} />
  if (read.status === 'error')
    return (
      <Banner
        tone="danger"
        title={t('failedRead')}
        action={
          <Button size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        }
      />
    )
  return <>{children(read.value)}</>
}

const AddButton = ({ words, onPress }: { words: string; onPress: () => void }) => (
  <Button size="sm" onClick={onPress}>
    <Plus size={14} aria-hidden /> {words}
  </Button>
)

/** A plus that becomes a field: typed, Enter, it is in. */
function AddHere({ label, name, maxLength, onAdd }: { label: string; name: string; maxLength: number; onAdd: (typed: string) => Promise<boolean> }) {
  const t = useT(SETUP_NS)
  const [typed, setTyped] = useState<string | null>(null)
  if (typed === null)
    return (
      <button type="button" className="fw-su-plus" aria-label={label} title={label} onClick={() => setTyped('')}>
        <Plus size={14} aria-hidden />
      </button>
    )
  const send = () => void (typed.trim() !== '' && onAdd(typed.trim()).then((done) => done && setTyped('')))
  return (
    <span className="fw-su-here">
      <Input
        size="sm"
        autoFocus
        maxLength={maxLength}
        value={typed}
        aria-label={name}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') send()
          if (event.key === 'Escape') setTyped(null)
        }}
      />
      <Button size="sm" heldReason={typed.trim() === '' ? t('held.name') : null} onClick={send}>
        {t('add')}
      </Button>
    </span>
  )
}

function SizesCard({ model, actions }: { model: SetUpModel; actions: SetUpActions }) {
  const t = useT(SETUP_NS)
  const may = model.can.sizes
  return (
    <Section id="su-sizes" icon={<Ruler />} tone="blue" title={t('sizes.title')} count={model.sizes.status === 'ready' ? model.sizes.value.length : null} buttons={may ? [<AddButton key="new" words={t('sizes.new')} onPress={() => actions.onOpen({ kind: 'LIST', scale: null, name: '', sizes: '' })} />] : []}>
      <Body read={model.sizes} onRetry={actions.onRetry}>
        {(rows) =>
          rows.length === 0 ? (
            <Quiet>{t('sizes.none')}</Quiet>
          ) : (
            <ul className="fw-su-rows">
              {rows.map((scale) => (
                <li key={scale.id}>
                  <button type="button" className="fw-su-name" onClick={() => actions.onOpenList(scale)}>
                    <b>{scale.name}</b>
                    <small>{t('products', { count: scale.styleCount })}</small>
                  </button>
                  <span className="fw-su-chips">
                    {scale.codes.map((code) =>
                      may ? (
                        <button key={code} type="button" className="fw-su-chip" aria-label={t('sizes.open', { size: code, name: scale.name })} onClick={() => actions.onOpenSize(scale, code)}>
                          {code}
                        </button>
                      ) : (
                        <span key={code} className="fw-su-chip">
                          {code}
                        </span>
                      ),
                    )}
                    {may && <AddHere label={t('sizes.addTo', { name: scale.name })} name={t('sizes.size')} maxLength={10} onAdd={(typed) => actions.onAddSize(scale, typed.toUpperCase())} />}
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Body>
      <Doors
        doors={[{ href: `${model.prefix}/products/sizes`, words: t('sizes.points') }]}
      />
    </Section>
  )
}

function ColoursCard({ model, actions }: { model: SetUpModel; actions: SetUpActions }) {
  const t = useT(SETUP_NS)
  const [all, setAll] = useState(false)
  const read = model.colours
  const value = read.status === 'ready' ? read.value : null
  const base = `${model.prefix}/products/colours`
  return (
    <Section id="su-colours" icon={<Palette />} tone="pink" title={t('colours.title')} count={value?.rows.length ?? null} buttons={model.can.colours ? [<AddButton key="new" words={t('colours.new')} onPress={() => actions.onOpen({ kind: 'COLOUR', colour: null, name: '', hex: '' })} />] : []}>
      <Body read={read} onRetry={actions.onRetry}>
        {({ rows }) =>
          rows.length === 0 ? (
            <Quiet>{t('colours.none')}</Quiet>
          ) : (
            <div className="fw-su-colours">
              {rows.slice(0, all ? rows.length : FIRST.colours).map((colour) => (
                <button key={colour.id} type="button" className="fw-su-colour" onClick={() => actions.onOpen({ kind: 'COLOUR', colour, name: colour.name, hex: colour.hex ?? '' })}>
                  <Swatch hex={colour.hex} />
                  {colour.name}
                </button>
              ))}
              {!all && rows.length > FIRST.colours && (
                <button type="button" className="fw-su-colour is-more" onClick={() => setAll(true)}>
                  {t('more', { count: rows.length - FIRST.colours })}
                </button>
              )}
            </div>
          )
        }
      </Body>
      <Doors
        doors={[
          { href: `${base}?sets=active`, words: value?.sets ? t('colours.sets', { count: value.sets }) : t('colours.setsNone') },
          ...(value?.unused ? [{ href: `${base}?view=unused`, words: t('colours.unused', { count: value.unused }) }] : []),
        ]}
      />
    </Section>
  )
}

function Swatch({ hex }: { hex: string | null }) {
  return <span className="fw-su-swatch" data-none={hex === null || undefined} style={hex ? { background: hex } : undefined} aria-hidden />
}

function ChoicesCard({ model, actions }: { model: SetUpModel; actions: SetUpActions }) {
  const t = useT(SETUP_NS)
  const [all, setAll] = useState(false)
  const may = model.can.choices
  return (
    <Section id="su-choices" icon={<ListChecks />} tone="violet" title={t('choices.title')} count={model.choices.status === 'ready' ? model.choices.value.length : null} buttons={may ? [<AddButton key="new" words={t('choices.new')} onPress={() => actions.onOpen({ kind: 'CHOICE', group: null, name: '', answers: '', typed: false })} />] : []}>
      <Body read={model.choices} onRetry={actions.onRetry}>
        {(groups) =>
          groups.length === 0 ? (
            <Quiet>{t('choices.none')}</Quiet>
          ) : (
            <>
              <ul className="fw-su-rows">
                {groups.slice(0, all ? groups.length : FIRST.choices).map((group) => (
                  <li key={group.id}>
                    <button type="button" className="fw-su-name" onClick={() => actions.onOpenChoice(group)}>
                      <b>{group.name}</b>
                      <small>{t('products', { count: group.styles.length })}</small>
                    </button>
                    <span className="fw-su-chips">
                      {group.kind === 'FREE_TEXT' ? (
                        <span className="fw-su-chip is-round">{t('choices.typed')}</span>
                      ) : (
                        <>
                          {group.values
                            .filter((value) => value.status === 'ACTIVE')
                            .map((value) =>
                              may ? (
                                <button key={value.id} type="button" className="fw-su-chip is-round" aria-label={t('choices.open', { answer: value.name, name: group.name })} onClick={() => actions.onOpen({ kind: 'ANSWER', group, value, name: value.name })}>
                                  {value.name}
                                </button>
                              ) : (
                                <span key={value.id} className="fw-su-chip is-round">
                                  {value.name}
                                </span>
                              ),
                            )}
                          {may && <AddHere label={t('choices.addTo', { name: group.name })} name={t('choices.answer')} maxLength={60} onAdd={(typed) => actions.onAddAnswer(group, typed)} />}
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {!all && groups.length > FIRST.choices && (
                <button type="button" className="fw-su-all" onClick={() => setAll(true)}>
                  {t('more', { count: groups.length - FIRST.choices })}
                </button>
              )}
            </>
          )
        }
      </Body>
      <Doors doors={[{ href: `${model.prefix}/products/options`, words: t('choices.rules') }]} />
    </Section>
  )
}

function KindsCard({ model, actions }: { model: SetUpModel; actions: SetUpActions }) {
  const t = useT(SETUP_NS)
  const [all, setAll] = useState(false)
  return (
    <Section id="su-kinds" icon={<Shirt />} tone="orange" title={t('kinds.title')} count={model.kinds.status === 'ready' ? model.kinds.value.length : null} buttons={model.can.kinds ? [<AddButton key="new" words={t('kinds.new')} onPress={() => actions.onOpen({ kind: 'KIND', type: null, name: '', base: 'SUIT', scaleId: null, routeId: null, ppe: ppeOf(null) })} />] : []}>
      <Body read={model.kinds} onRetry={actions.onRetry}>
        {(kinds) =>
          kinds.length === 0 ? (
            <Quiet>{t('kinds.none')}</Quiet>
          ) : (
            <>
              <ul className="fw-su-kinds">
                {kinds.slice(0, all ? kinds.length : FIRST.kinds).map((type) => {
                  const level = classOf(type)
                  const words = [type.refs.sizeScale?.name ?? t('kind.noSizes'), level ? t(level.key, level.params) : null, type.route?.inUse ? t('kind.way', { name: type.route.inUse.name }) : t('kind.normalWay')].filter(Boolean).join(' · ')
                  const face = (
                    <span>
                      <b>{type.name}</b>
                      <small>{words}</small>
                    </span>
                  )
                  return (
                    <li key={type.id}>
                      {model.can.kinds ? (
                        <button type="button" onClick={() => actions.onOpen({ kind: 'KIND', type, name: type.name, base: type.productType, scaleId: type.own.defaultSizeScaleId, routeId: type.route?.own?.id ?? null, ppe: ppeOf(type) })}>
                          {face}
                        </button>
                      ) : (
                        <div>{face}</div>
                      )}
                      <Link href={`${model.prefix}/products/styles?type=${encodeURIComponent(type.id)}`}>
                        {t('products', { count: type.styles })} <ChevronRight size={14} aria-hidden />
                      </Link>
                    </li>
                  )
                })}
              </ul>
              {!all && kinds.length > FIRST.kinds && (
                <button type="button" className="fw-su-all" onClick={() => setAll(true)}>
                  {t('more', { count: kinds.length - FIRST.kinds })}
                </button>
              )}
            </>
          )
        }
      </Body>
      <Doors doors={[{ href: `${model.prefix}/products/settings`, words: t('kinds.rules') }]} />
    </Section>
  )
}

function Doors({ doors }: { doors: readonly { readonly href: string; readonly words: string }[] }) {
  return (
    <p className="fw-su-doors">
      {doors.map((door) => (
        <Link key={door.href} href={door.href}>
          {door.words}
        </Link>
      ))}
    </p>
  )
}

const ICONS = { SIZE: Ruler, LIST: Ruler, COLOUR: Palette, CHOICE: ListChecks, ANSWER: ListChecks, KIND: Shirt } as const
const TONES = { SIZE: 'blue', LIST: 'blue', COLOUR: 'pink', CHOICE: 'violet', ANSWER: 'violet', KIND: 'orange' } as const

/** The one small window: what stands open, its few fields, who uses it, Save, and "Take it off". */
function SetUpWindow({ form, model, actions }: { form: Form; model: SetUpModel; actions: SetUpActions }) {
  const t = useT(SETUP_NS)
  const tp = useT('products')
  const isNew = (form.kind === 'LIST' && !form.scale) || (form.kind === 'COLOUR' && !form.colour) || (form.kind === 'CHOICE' && !form.group) || (form.kind === 'KIND' && !form.type)
  const may = { SIZE: model.can.sizes, LIST: model.can.sizes, COLOUR: model.can.colours, CHOICE: model.can.choices, ANSWER: model.can.choices, KIND: model.can.kinds }[form.kind]
  const held = heldOf(form)
  const title = form.kind === 'SIZE' ? t('window.size', { size: form.size.code }) : isNew ? t(`window.new.${form.kind}`) : form.kind === 'LIST' ? form.scale!.name : form.kind === 'COLOUR' ? form.colour!.name : form.kind === 'CHOICE' ? form.group!.name : form.kind === 'ANSWER' ? form.value.name : (form as Extract<Form, { kind: 'KIND' }>).type!.name
  const change = (next: Partial<Form>) => actions.onOpen({ ...form, ...next } as Form)
  const scales = model.sizes.status === 'ready' ? model.sizes.value : []
  const inUse = form.kind === 'COLOUR' && form.colour ? (form.colour.use.colourways ?? 0) + (form.colour.use.materialColours ?? 0) : null
  return (
    <WindowShell
      open
      onClose={() => actions.onOpen(null)}
      icon={ICONS[form.kind]}
      tone={TONES[form.kind]}
      width={520}
      title={title}
      subtitle={form.kind === 'SIZE' ? form.scale.name : form.kind === 'ANSWER' ? form.group.name : undefined}
      closeHeld={model.busy ? t('busy') : null}
      act={may ? { words: isNew ? t('window.add') : t('window.save'), onAct: actions.onSave, busy: model.busy, held: held ? t(held) : null } : null}
      more={
        may && !isNew ? (
          <Button variant="quiet" heldReason={model.busy ? t('busy') : null} onClick={actions.onTakeOff}>
            {t('window.takeOff')}
          </Button>
        ) : undefined
      }
    >
      {model.problem && <Banner tone="danger" title={model.problem} />}
      {form.kind === 'SIZE' ? (
        <Field label={t('window.label')} hint={t('window.labelHint')}>
          <Input maxLength={40} value={form.label} placeholder={form.size.code} onChange={(event) => change({ label: event.target.value })} />
        </Field>
      ) : (
        <Field label={t('window.name')}>
          <Input autoFocus maxLength={120} readOnly={!may} value={form.name} onChange={(event) => change({ name: event.target.value })} />
        </Field>
      )}
      {form.kind === 'LIST' && !form.scale && (
        <Field label={t('window.sizes')} hint={t('window.sizesHint')}>
          <Input maxLength={400} value={form.sizes} placeholder="46, 48, 50, 52" onChange={(event) => change({ sizes: event.target.value })} />
        </Field>
      )}
      {form.kind === 'COLOUR' && (
        <Field label={t('window.colour')} hint={t('window.colourHint')}>
          <span className="fw-su-pick">
            <input type="color" disabled={!may} aria-label={t('window.pick')} value={hexOf(form.hex) ?? '#808080'} onChange={(event) => change({ hex: event.target.value.toUpperCase() })} />
            <Input maxLength={7} readOnly={!may} value={form.hex} placeholder="#1A1A1A" onChange={(event) => change({ hex: event.target.value })} />
          </span>
        </Field>
      )}
      {form.kind === 'CHOICE' && !form.group && (
        <>
          <Checkbox checked={form.typed} onChange={(event) => change({ typed: event.target.checked })} label={t('window.typed')} />
          {!form.typed && (
            <Field label={t('window.answers')} hint={t('window.answersHint')}>
              <Input maxLength={600} value={form.answers} placeholder={t('window.answersExample')} onChange={(event) => change({ answers: event.target.value })} />
            </Field>
          )}
        </>
      )}
      {form.kind === 'KIND' && (
        <>
          {!form.type && (
            <Field label={t('window.base')}>
              <span className="fw-su-chips" role="group" aria-label={t('window.base')}>
                {PRODUCT_TYPES.map((base) => (
                  <FilterChip key={base} pressed={form.base === base} onClick={() => change({ base, ppe: settlePpe(form.ppe, base) })}>
                    {tp(`productType.${base}`)}
                  </FilterChip>
                ))}
              </span>
            </Field>
          )}
          <Field label={t('window.usualSizes')}>
            <Select value={form.scaleId ?? ''} onChange={(event) => change({ scaleId: event.target.value || null })}>
              <option value="">{t('kind.noSizes')}</option>
              {scales.map((scale) => (
                <option key={scale.id} value={scale.id}>
                  {scale.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('window.usualWay')} hint={t('window.usualWayHint')}>
            <Select value={form.routeId ?? ''} onChange={(event) => change({ routeId: event.target.value || null })}>
              <option value="">{t('window.normalWay')}</option>
              {model.routes.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </Select>
          </Field>
          <PpeFields value={form.ppe} productType={form.base} onChange={(ppe) => change({ ppe })} />
          <Quiet>{t('window.kindOnly')}</Quiet>
        </>
      )}
      {inUse !== null && <Quiet>{inUse > 0 ? t('window.usedCount', { count: inUse }) : t('window.usedNone')}</Quiet>}
      {model.users && (
        <div className="fw-su-users">
          <b>{model.users.count > 0 ? t('window.used', { count: model.users.count }) : t('window.usedNone')}</b>
          {model.users.names.map((one) => (
            <Link key={one.id} href={`${model.prefix}/products/styles/${encodeURIComponent(one.id)}`}>
              {one.name}
            </Link>
          ))}
          {model.users.count > model.users.names.length && <span>{t('more', { count: model.users.count - model.users.names.length })}</span>}
        </div>
      )}
      {form.kind === 'CHOICE' && form.group && (
        <p className="fw-su-doors">
          <Link href={`${model.prefix}/products/options/${encodeURIComponent(form.group.id)}`}>{t('window.allOf')}</Link>
        </p>
      )}
    </WindowShell>
  )
}
