'use client'

import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bold, Check, Italic, Lock, Plus, Trash2, X } from 'lucide-react'
import { DESIGN_LIMITS, smallestSpan, smallestWidth, type Align, type PaperDesign, type ThingOf } from '@nexus/factory-domain/documents/look/design'
import { isOwnColumn, takesSums } from '@nexus/factory-domain/documents/look/papers'
import { Field, Menu } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, SegmentedControl, Select } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { NumberStepper } from '../../../../../../lib/number-field/NumberField'
import { adminHref } from '../../../../shared/model'
import { ColourDots } from '../../view/ColourDots'
import { addColumn, changeColumn, changeSheet, changeThing, columnLetter, fitsEveryPaper, lockHere, mayAddOwn, mayTakeColumn, mayTakeOff, moveColumn, nudgeThing, offeredColumns, otherLanguage, ownColumnKey, placeOf, putIn, sheetOf, shownWords, spanThing, takeColumn, takeOff, typedWords, valuesFor, widthColumn, type Place } from '../model'
import type { DesignerActions, DesignerModel } from '../state'
import { useThingWords } from './words'

/** The panel beside the paper: what is picked, with everything that can be done to it by hand and with the keys. */
export function SidePanel({ model, actions, mayChange, wordsRef }: { model: DesignerModel; actions?: DesignerActions; mayChange: boolean; wordsRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useT('admin-looks')
  const { selected } = model
  const place = selected?.kind === 'thing' ? placeOf(model.design, model.paper, selected.id) : null
  if (selected?.kind === 'sheet') return <SheetPanel model={model} actions={actions} column={selected.column} mayChange={mayChange} />
  if (place) return <ThingPanel model={model} actions={actions} place={place} mayChange={mayChange} wordsRef={wordsRef} />
  return (
    <div className="fw-lkd-help">
      <h2>{t('panel.start')}</h2>
      <p>{t('panel.press')}</p>
      <p>{t('panel.pull')}</p>
      <p>{t('panel.keys')}</p>
    </div>
  )
}

function PanelHead({ title, onTake, onClose, children }: { title: string; onTake?: (() => void) | null; onClose?: () => void; children?: ReactNode }) {
  const t = useT('admin-looks')
  return (
    <div className="fw-lkd-head">
      <h2>{title}</h2>
      {onTake && (
        <Button size="sm" onClick={onTake}>
          <Trash2 size={14} aria-hidden /> {t('panel.take')}
        </Button>
      )}
      {children}
      <Button size="sm" variant="quiet" aria-label={t('close')} onClick={onClose}>
        <X size={14} aria-hidden />
      </Button>
    </div>
  )
}

function LawNote({ children, link }: { children: ReactNode; link?: ReactNode }) {
  return (
    <div className="fw-lk-note">
      <Lock size={15} aria-hidden />
      <div>
        <span>{children}</span>
        {link}
      </div>
    </div>
  )
}

function Sides({ value, label, onChange }: { value: Align; label: string; onChange: (align: Align) => void }) {
  const t = useT('admin-looks')
  return (
    <div>
      <span className="fw-lk-label">{label}</span>
      <SegmentedControl
        wrap
        size="sm"
        ariaLabel={label}
        value={value}
        onChange={(next) => onChange(next as Align)}
        options={[
          { value: 'LEFT', label: t('side.LEFT'), icon: <AlignLeft size={13} aria-hidden /> },
          { value: 'CENTRE', label: t('side.CENTRE'), icon: <AlignCenter size={13} aria-hidden /> },
          { value: 'RIGHT', label: t('side.RIGHT'), icon: <AlignRight size={13} aria-hidden /> },
        ]}
      />
    </div>
  )
}

// ── a thing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where the words of what the law wants are changed: they are the company's, the customer's or the paper's own. */
const LOCKED_AT: Readonly<Record<string, string>> = { company: '/companies', legal: '/companies' }

function ThingPanel({ model, actions, place, mayChange, wordsRef }: { model: DesignerModel; actions?: DesignerActions; place: Place; mayChange: boolean; wordsRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useT('admin-looks')
  const words = useThingWords()
  const { design, paper } = model
  const { thing } = place.cell
  const lock = lockHere(place, paper)
  const set = (next: PaperDesign, step?: string) => actions?.onDesign?.(next, step)
  const nudge = (way: 'up' | 'down' | 'left' | 'right') => {
    const next = nudgeThing(design, paper, thing.id, way)
    set(next.design)
    actions?.onSelect?.({ kind: 'thing', id: next.id })
  }
  const companyId = model.read.status === 'ready' ? model.read.page.basics.companyId : ''
  const fill = thing.kind === 'space' && thing.height === 'FILL'
  return (
    <div className="fw-lkd-form">
      <PanelHead
        title={words.kind(thing.kind)}
        onTake={
          mayChange && mayTakeOff(place, paper)
            ? () => {
                set(takeOff(design, paper, thing.id))
                actions?.onSelect?.(null)
              }
            : null
        }
        onClose={() => actions?.onSelect?.(null)}
      />
      {lock && (
        <LawNote link={LOCKED_AT[thing.kind] && <Link href={adminHref(model.prefix, `${LOCKED_AT[thing.kind]}/${encodeURIComponent(companyId)}?tab=legal`)}>{t('lock.words')}</Link>}>
          <b>{t(lock === 'LAW' ? 'lock.law' : 'lock.paper')}</b> {t('lock.how')}
        </LawNote>
      )}
      {mayChange && (
        <>
          {thing.kind === 'text' && <TextFields model={model} actions={actions} place={place} thing={thing} wordsRef={wordsRef} />}
          {thing.kind === 'signature' && <SignatureFields model={model} actions={actions} thing={thing} />}
          {(thing.kind === 'logo' || thing.kind === 'picture') && (
            <Step label={t('panel.height')}>
              <NumberStepper size="sm" value={Math.round(thing.height)} min={DESIGN_LIMITS.pictureMm.min} max={DESIGN_LIMITS.pictureMm.max} suffix="mm" decrementLabel={t('panel.smaller')} incrementLabel={t('panel.bigger')} aria-label={t('panel.height')} onChange={(height) => set(changeThing<'logo'>(design, paper, thing.id, { height }), `height:${thing.id}`)} />
            </Step>
          )}
          {thing.kind === 'space' && (
            <>
              <Checkbox label={t('space.fillTick')} checked={fill} onChange={(event) => set(changeThing<'space'>(design, paper, thing.id, { height: event.target.checked ? 'FILL' : 10 }))} disabled={!fill && place.part !== 'after'} />
              {thing.height !== 'FILL' && (
                <Step label={t('panel.height')}>
                  <NumberStepper size="sm" value={Math.round(thing.height)} min={DESIGN_LIMITS.spaceMm.min} max={DESIGN_LIMITS.spaceMm.max} suffix="mm" decrementLabel={t('panel.smaller')} incrementLabel={t('panel.bigger')} aria-label={t('panel.height')} onChange={(height) => set(changeThing<'space'>(design, paper, thing.id, { height }), `height:${thing.id}`)} />
                </Step>
              )}
            </>
          )}
          {thing.kind === 'line' && (
            <>
              <Checkbox label={t('line.thick')} checked={thing.thick} onChange={(event) => set(changeThing<'line'>(design, paper, thing.id, { thick: event.target.checked }))} />
              <Checkbox label={t('line.mine')} checked={thing.mine} onChange={(event) => set(changeThing<'line'>(design, paper, thing.id, { mine: event.target.checked }))} />
            </>
          )}
          {thing.kind === 'facts' && (
            <Step label={t('facts.perRow')}>
              <NumberStepper size="sm" value={thing.perRow} min={2} max={4} decrementLabel={t('panel.smaller')} incrementLabel={t('panel.bigger')} aria-label={t('facts.perRow')} onChange={(perRow) => set(changeThing<'facts'>(design, paper, thing.id, { perRow }))} />
            </Step>
          )}
          {!fill && (
            <div className="fw-lkd-two">
              <Step label={t('panel.width')}>
                <NumberStepper size="sm" value={place.cell.span} min={smallestSpan(thing.kind)} max={12} suffix="/ 12" decrementLabel={t('panel.narrower')} incrementLabel={t('panel.wider')} aria-label={t('panel.width')} onChange={(span) => set(spanThing(design, paper, thing.id, span), `span:${thing.id}`)} />
              </Step>
              {!['text', 'signature', 'logo', 'picture', 'line', 'space'].includes(thing.kind) && (
                <Step label={t('panel.letters')}>
                  <NumberStepper size="sm" value={thing.scale ?? 100} step={5} min={DESIGN_LIMITS.scale.min} max={DESIGN_LIMITS.scale.max} suffix="%" decrementLabel={t('panel.smaller')} incrementLabel={t('panel.bigger')} aria-label={t('panel.letters')} onChange={(scale) => set(changeThing(design, paper, thing.id, { scale: scale === 100 ? undefined : scale } as never), `scale:${thing.id}`)} />
                </Step>
              )}
            </div>
          )}
          {!['line', 'space', 'signature', 'signatures', 'facts', 'parties', 'notices'].includes(thing.kind) && <Sides value={thing.align ?? 'LEFT'} label={t('panel.stands')} onChange={(align) => set(changeThing(design, paper, thing.id, { align: align === 'LEFT' ? undefined : align } as never))} />}
          {place.part !== 'after' && !lock && <StandsOn model={model} place={place} set={set} />}
          <div>
            <span className="fw-lk-label">{t('panel.move')}</span>
            <div className="fw-lkd-arrows">
              {(
                [
                  ['up', <ArrowUp key="up" size={14} aria-hidden />],
                  ['down', <ArrowDown key="down" size={14} aria-hidden />],
                  ['left', <ArrowLeft key="left" size={14} aria-hidden />],
                  ['right', <ArrowRight key="right" size={14} aria-hidden />],
                ] as const
              ).map(([way, icon]) => (
                <Button key={way} size="sm" onClick={() => nudge(way)}>
                  {icon} {t(`move.${way}`)}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Step({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span className="fw-lk-label">{label}</span>
      {children}
    </div>
  )
}

/** The top and the foot are every paper's: a thing of one's own stands on this paper alone, or on all. */
function StandsOn({ model, place, set }: { model: DesignerModel; place: Place; set: (next: PaperDesign) => void }) {
  const t = useT('admin-looks')
  const { design, paper } = model
  const { thing } = place.cell
  const one = thing.only !== undefined
  const fits = thing.kind !== 'text' || fitsEveryPaper(thing.words)
  return (
    <div>
      <span className="fw-lk-label">{t('on.label')}</span>
      <SegmentedControl
        wrap
        size="sm"
        ariaLabel={t('on.label')}
        value={one ? 'one' : 'all'}
        onChange={(next) => set(changeThing(design, paper, thing.id, { only: next === 'one' ? [paper] : undefined } as never))}
        options={[
          { value: 'one', label: t('on.one', { paper: t(`paper.${paper}`) }) },
          { value: 'all', label: t('on.all'), disabled: !fits, ...(fits ? {} : { title: t('on.held') }) },
        ]}
      />
      {one && !fits && <p className="fw-adm-hint">{t('on.held')}</p>}
    </div>
  )
}

/** The field of the words asked for on the way to "Use it" takes the focus, once. */
function useAskedFor<T extends HTMLElement>(write: DesignerModel['write'], id: string): RefObject<T | null> {
  const field = useRef<T>(null)
  const asked = write?.id === id
  useEffect(() => {
    if (asked) field.current?.focus()
  }, [asked])
  return field
}

function SignatureFields({ model, actions, thing }: { model: DesignerModel; actions?: DesignerActions; thing: ThingOf<'signature'> }) {
  const t = useT('admin-looks')
  const field = useAskedFor<HTMLInputElement>(model.write, thing.id)
  return (
    <div className="fw-lkd-two">
      {(['en', 'it'] as const).map((language) => (
        <Field key={language} label={t(`text.in.${language}`)}>
          <Input ref={model.write?.language === language ? field : undefined} value={thing.words[language]} maxLength={80} onChange={(event) => actions?.onDesign?.(changeThing<'signature'>(model.design, model.paper, thing.id, { words: { ...thing.words, [language]: event.target.value } }), `words:${thing.id}`)} onBlur={() => actions?.onSettle?.()} />
        </Field>
      ))}
    </div>
  )
}

function TextFields({ model, actions, place, thing, wordsRef }: { model: DesignerModel; actions?: DesignerActions; place: Place; thing: ThingOf<'text'>; wordsRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useT('admin-looks')
  const { value } = useThingWords()
  const { design, paper, language } = model
  const other = otherLanguage(language)
  const field = useAskedFor<HTMLTextAreaElement>(model.write, thing.id)
  const set = (patch: Partial<Omit<ThingOf<'text'>, 'id' | 'kind'>>, step?: string) => actions?.onDesign?.(changeThing<'text'>(design, paper, thing.id, patch), step)
  const { min, max } = DESIGN_LIMITS.size
  const put = (name: string) => {
    const area = wordsRef.current
    const text = shownWords(thing.words[language], value)
    const next = putIn(area?.value ?? text, `[${value(name)}]`, area ? { start: area.selectionStart, end: area.selectionEnd } : null)
    set({ words: { ...thing.words, [language]: typedWords(next.text, valuesFor(thing, place.part, paper), value) } })
    requestAnimationFrame(() => {
      area?.focus({ preventScroll: true })
      area?.setSelectionRange(next.caret, next.caret)
    })
  }
  return (
    <>
      <div className="fw-lkd-bar-row" role="toolbar" aria-label={t('text.bar')}>
        <Button size="sm" active={thing.bold} aria-pressed={thing.bold} aria-label={t('text.bold')} onClick={() => set({ bold: !thing.bold })}>
          <Bold size={14} aria-hidden />
        </Button>
        <Button size="sm" active={thing.italic} aria-pressed={thing.italic} aria-label={t('text.italic')} onClick={() => set({ italic: !thing.italic })}>
          <Italic size={14} aria-hidden />
        </Button>
        <Button size="sm" aria-label={t('text.smaller')} disabled={thing.size <= min} onClick={() => set({ size: Math.max(min, thing.size - 1) }, `size:${thing.id}`)}>
          A−
        </Button>
        <Button size="sm" aria-label={t('text.bigger')} disabled={thing.size >= max} onClick={() => set({ size: Math.min(max, thing.size + 1) }, `size:${thing.id}`)}>
          A+
        </Button>
        <Menu
          align="right"
          label={
            <>
              <Plus size={13} aria-hidden /> {t('text.put')}
            </>
          }
          triggerProps={{ className: 'nds-btn sm' }}
          items={valuesFor(thing, place.part, paper).map((name) => ({ id: name, label: value(name), onSelect: () => put(name) }))}
        />
      </div>
      <div>
        <span className="fw-lk-label">{t('text.ink')}</span>
        <Select size="sm" aria-label={t('text.ink')} value={thing.ink.startsWith('#') ? 'OWN' : thing.ink} onChange={(event) => set({ ink: event.target.value === 'OWN' ? '#111a26' : (event.target.value as 'TEXT' | 'MUTED' | 'MINE') })}>
          {(['TEXT', 'MUTED', 'MINE', 'OWN'] as const).map((ink) => (
            <option key={ink} value={ink}>
              {t(`text.inks.${ink}`)}
            </option>
          ))}
        </Select>
        {thing.ink.startsWith('#') && <ColourDots value={thing.ink} label={t('text.ink')} onPick={(colour) => set({ ink: colour })} />}
      </div>
      {/* Both languages stand here, the shown one first: it can be typed on the paper too. */}
      {[language, other].map((at) => (
        <Field key={at} label={t(`text.in.${at}`)} hint={thing.words[at].trim() === '' && thing.words[otherLanguage(at)].trim() !== '' ? t(`text.none.${at}`) : undefined}>
          <textarea ref={(model.write?.language ?? other) === at ? field : undefined} className="fw-lkd-other" rows={3} maxLength={DESIGN_LIMITS.words} value={shownWords(thing.words[at], value)} onChange={(event) => set({ words: { ...thing.words, [at]: typedWords(event.target.value, valuesFor(thing, place.part, paper), value) } }, `words:${at}:${thing.id}`)} onBlur={() => actions?.onSettle?.()} />
        </Field>
      ))}
      <p className="fw-adm-hint">{t('text.paperOnly')}</p>
    </>
  )
}

// ── the lines ────────────────────────────────────────────────────────────────────────────────────────────────────────

function SheetPanel({ model, actions, column: key, mayChange }: { model: DesignerModel; actions?: DesignerActions; column: string | null; mayChange: boolean }) {
  const t = useT('admin-looks')
  const words = useThingWords()
  const { design, paper, language } = model
  const sheet = sheetOf(design, paper)
  const at = sheet.columns.findIndex((column) => column.key === key)
  const column = sheet.columns[at] ?? null
  const set = (next: PaperDesign, step?: string) => actions?.onDesign?.(next, step)
  const select = (next: string | null) => actions?.onSelect?.({ kind: 'sheet', column: next })
  const own = column !== null && isOwnColumn(column.key)
  const locked = column !== null && !mayTakeColumn(paper, column.key)
  // Numbers stand on the right unless the look says otherwise (documents/compose.ts).
  const side: Align = column?.align ?? (column && ['quantity', 'unitPrice', 'discount', 'vat', 'amount'].includes(column.key) ? 'RIGHT' : 'LEFT')
  const missing = offeredColumns(paper).filter((offered) => !sheet.columns.some((other) => other.key === offered))
  return (
    <div className="fw-lkd-form">
      <PanelHead
        title={column ? t('column.title', { letter: columnLetter(at), name: words.column(column, paper, language) }) : t('sheet.title')}
        onTake={
          column && mayChange && !locked
            ? () => {
                set(takeColumn(design, paper, column.key))
                select(null)
              }
            : null
        }
        onClose={() => actions?.onSelect?.(null)}
      />
      {column && mayChange && (
        <>
          {!locked && (
            <div className="fw-lkd-two">
              {(['en', 'it'] as const).map((name) => (
                <Field key={name} label={t(`column.name.${name}`)}>
                  <Input value={column.label?.[name] ?? ''} placeholder={own ? undefined : t('column.asIs')} maxLength={DESIGN_LIMITS.label} onChange={(event) => set(changeColumn(design, paper, column.key, { label: labelOf(column.label, name, event.target.value, own) }), `label:${column.key}`)} onBlur={() => actions?.onSettle?.()} />
                </Field>
              ))}
            </div>
          )}
          {own && <p className="fw-adm-hint">{model.shown?.mayChange ? t('own.here') : t('own.where')}</p>}
          <div className="fw-lkd-two">
            <Step label={t('panel.width')}>
              <NumberStepper size="sm" value={Math.round(column.width / 10)} min={smallestWidth(model.paper, column.key) / 10} max={DESIGN_LIMITS.columnWidth.max / 10} suffix="%" decrementLabel={t('panel.narrower')} incrementLabel={t('panel.wider')} aria-label={t('panel.width')} onChange={(percent) => set(widthColumn(design, paper, column.key, percent * 10), `width:${column.key}`)} />
            </Step>
            <Sides value={side} label={t('column.stands')} onChange={(align) => set(changeColumn(design, paper, column.key, { align }))} />
          </div>
          <div className="fw-lkd-arrows two">
            <Button size="sm" disabled={at === 0} onClick={() => set(moveColumn(design, paper, column.key, at - 1))}>
              <ArrowLeft size={14} aria-hidden /> {t('move.left')}
            </Button>
            <Button size="sm" disabled={at === sheet.columns.length - 1} onClick={() => set(moveColumn(design, paper, column.key, at + 2))}>
              {t('move.right')} <ArrowRight size={14} aria-hidden />
            </Button>
          </div>
        </>
      )}
      <div>
        <span className="fw-lk-label">{t('sheet.columns', { paper: t(`paper.${paper}`) })}</span>
        <div className="fw-lkd-chips">
          {sheet.columns.map((entry) => {
            const stays = !mayTakeColumn(paper, entry.key)
            return (
              <FilterChip key={entry.key} pressed onClick={() => select(entry.key)} aria-label={t(stays ? 'sheet.columnLocked' : 'sheet.columnOn', { name: words.column(entry, paper, language) })}>
                {stays ? <Lock size={11} aria-hidden /> : <Check size={11} aria-hidden />} {words.column(entry, paper, language)}
              </FilterChip>
            )
          })}
          {mayChange &&
            missing.map((offered) => (
              <FilterChip
                key={offered}
                onClick={() => {
                  set(addColumn(design, paper, offered))
                  select(offered)
                }}
              >
                <Plus size={11} aria-hidden /> {words.column({ key: offered }, paper, language)}
              </FilterChip>
            ))}
          {mayChange && mayAddOwn(design, paper) && (
            <FilterChip
              onClick={() => {
                const next = ownColumnKey(design, paper)
                set(addColumn(design, paper, next, { it: '', en: '' }))
                select(next)
              }}
            >
              <Plus size={11} aria-hidden /> {t('column.own')}
            </FilterChip>
          )}
        </div>
      </div>
      <fieldset className="fw-lkd-rows" disabled={!mayChange}>
        <legend className="fw-lk-label">{t('sheet.rows')}</legend>
        <Checkbox label={t('sheet.stripes')} checked={sheet.stripes} onChange={(event) => set(changeSheet(design, paper, { stripes: event.target.checked }))} />
        <Checkbox label={t('sheet.count')} checked={sheet.count} onChange={(event) => set(changeSheet(design, paper, { count: event.target.checked }))} />
        {takesSums(paper) &&
          (['ORDER', 'DDT'] as const).map((sum) => (
            <Checkbox key={sum} label={t(`sheet.sum.${sum}`)} checked={sheet.sums.includes(sum)} onChange={(event) => set(changeSheet(design, paper, { sums: (['ORDER', 'DDT'] as const).filter((other) => (other === sum ? event.target.checked : sheet.sums.includes(other))) }))} />
          ))}
      </fieldset>
      <LawNote>{t('sheet.law')}</LawNote>
    </div>
  )
}

/** A column's names as typed; both empty: the document's own word again (a column of one's own keeps its empty name until it has one). */
function labelOf(label: { it: string; en: string } | undefined, language: 'it' | 'en', value: string, own: boolean): { it: string; en: string } | undefined {
  const next = { it: label?.it ?? '', en: label?.en ?? '', [language]: value }
  return !own && next.it.trim() === '' && next.en.trim() === '' ? undefined : next
}
