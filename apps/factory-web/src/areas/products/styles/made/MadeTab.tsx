'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useStateOf } from '../../../../lib/use-state-of'
import { useDepartments } from '../../../../lib/department/use-departments'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { ActKeys } from '../../../../lib/team-hand/act-keys'
import { undoLost } from '../../../../lib/undo/model'
import { useUndo } from '../../../../lib/undo/use-undo'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { WithMessages } from '../../../../record-panels/i18n'
import { useToast } from '@nexus/ui/components'
import { findToAdd, getMaterial, type BomView, type FoundMaterial, type RoutingView, type StyleView } from '../api'
import { decimalText, revisionInView } from '../model'
import type { PatternFileView } from '../record/files-w2b/api'
import type { Part } from '../record/record-model'
import { readTemplates, type RouteTemplate } from '../routing/builder/api'
import { readWhoGetsIt, saveAndUse, takeVersion, versionAgain, type Saved, type WhoGetsIt } from './api'
import { added, changesOf, knownStops, MADE_NS, moved, mustBeSeen, NO_CHANGE, placed, refusedBecause, rowColourOf, savedWords, saveOut, swapOf, taken, ticksOut, tilesOf, usualRoute, without, wrongRows, type Draft, type MaterialColour, type Ticks } from './model'
import { getLeathers } from '../api'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import { makeThing, readLeatherFacts } from '../../materials/quick/make'
import { comesInColours } from '../../materials/quick/model'
import { isApiError } from '../../../../lib/api/errors'
import { useLook } from './use-look'
import { MadeView, type MadeActions, type MadeModel } from './view/MadeView'
import { counted } from '@nexus/factory-domain/product/units/words'

export interface MadeTabProps {
  readonly style: StyleView
  readonly revisionId: string | null
  readonly bom: Part<BomView>
  readonly routing: Part<RoutingView>
  /** The version's pattern files; null: not read, or not for this person. */
  readonly patterns: readonly PatternFileView[] | null
  readonly prefix: string
  readonly companyId: string | null
  /** The product is read again. */
  readonly onChanged: () => void
  /** Another version is the one to show: the page goes to the one in use. */
  readonly onVersion: () => void
}

/**
 * "How it is made": the route and the materials of the version in use, changed where they stand and saved in one press (./model.ts holds what is
 * typed until then). The app makes the new version; Undo puts the one before into use again.
 */
export function MadeTab(props: MadeTabProps) {
  return (
    <WithMessages namespaces={[MADE_NS, 'products']}>
      <Made {...props} />
    </WithMessages>
  )
}

/** One press for a version: its key stays after a lost answer, what may be passed asks in the one window, what stops it is said in words. */
export function useVersionPress(onNewer?: () => void) {
  const t = useT(MADE_NS)
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [stops, setStops] = useState<readonly string[]>([])
  const [held, setHeld] = useState<{ readonly words: string; readonly warnings: readonly OverrideWarning[]; readonly go: (override: OverrideInput) => void } | null>(null)
  const keys = useRef(new ActKeys())
  const newer = useRef(onNewer)
  newer.current = onNewer
  const press = useCallback(
    async <Answer,>(name: string, body: Readonly<Record<string, unknown>>, words: string, send: (key: string, override: OverrideInput | null) => Promise<Answer>, done: (answer: Answer) => void, sent: Parameters<typeof refusedBecause>[2] = null, /** What the look before the press knows that will ask too: one window for all of it. */ known: readonly OverrideWarning[] = [], override: OverrideInput | null = null): Promise<void> => {
      const request = keys.current.keyed({ method: 'POST' as const, path: name, body: { ...body, override }, schema: undefined as never })
      setBusy(true)
      setStops([])
      try {
        const answer = await send(request.idempotencyKey, override)
        keys.current.answered(request, false)
        setHeld(null)
        done(answer)
      } catch (error) {
        const lost = undoLost(error)
        keys.current.answered(request, lost)
        const refused = overrideWarningsOf(error)
        if (refused) {
          const warnings = [...refused, ...known.filter((one) => ![...(override?.codes ?? []), ...refused.map((warning) => warning.code)].includes(one.code))]
          const codes = [...new Set([...(override?.codes ?? []), ...warnings.map((warning) => warning.code)])]
          return setHeld({ words, warnings, go: (next) => void press(name, body, words, send, done, sent, known, { ...next, reason: next.reason || (override?.reason ?? ''), codes }) })
        }
        setHeld(null)
        const because = refusedBecause(error, locale, sent)
        setStops(because?.map((one) => (typeof one === 'string' ? one : t(one.key, one.params))) ?? [t(lost ? 'lost' : 'failed')])
        // Somebody was faster: the page shows theirs; what was typed stays while it is the same version.
        if (because?.some((one) => typeof one !== 'string' && one.key === 'newer')) newer.current?.()
      } finally {
        setBusy(false)
      }
    },
    [locale, t],
  )
  const window = held ? <DoItAnywayWindow open onClose={() => setHeld(null)} warnings={held.warnings} act={{ words: held.words, busy, run: held.go }} /> : null
  return { busy, stops, press, window, clear: () => setStops([]) }
}

/** Why an Undo was refused, in the server's own words (somebody saved after it). */
const said409 = (error: unknown, locale: 'en' | 'it'): string | null => {
  const [first] = refusedBecause(error, locale, null) ?? []
  return typeof first === 'string' ? first : null
}

/** "Go back to this one", and the Undo of a save: the old version is in use again. */
export function useVersionAgain(host: { readonly styleId: string; readonly onChanged: () => void }) {
  const api = useOfficeApi()
  const t = useT(MADE_NS)
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const { busy, stops, press, window } = useVersionPress(host.onChanged)
  const { styleId, onChanged } = host
  const words = (version: number) => ({ note: t('note.again', { version }), checkAsk: t('checkAskAgain', { version }) })
  const said = (answer: Saved, revision: number): void => {
    onChanged()
    const was = answer.was
    doneWithUndo({
      message: [t('said.again', { version: revision, now: answer.version.revision }), ...savedWords(answer).map((one) => t(one.key, one.params))].join(' '),
      undo: async (key) => void (was && (await versionAgain(api, styleId, was.id, { ...words(was.revision), instead: answer.version.id }, null, key))),
      refusal: (error) => said409(error, locale),
      onAnswer: onChanged,
    })
  }
  const again = (version: { readonly id: string; readonly revision: number }) => {
    void press('again', { id: version.id }, t('again'), (key, override) => versionAgain(api, styleId, version.id, words(version.revision), override, key), (answer) => said(answer, version.revision))
  }
  return { busy, stops, again, window }
}

const NO_LEATHERS: MadeModel['leathers'] = { rows: [], library: null }

function Made({ style, revisionId, bom, routing, patterns, prefix, companyId, onChanged, onVersion }: MadeTabProps) {
  const api = useOfficeApi()
  const locale = useLocale()
  const t = useT(MADE_NS)
  const tp = useT('products')
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const departments = useDepartments(api, { locale }).departments
  const { busy, stops, press, window: passing, clear } = useVersionPress(onChanged)
  const back = useVersionAgain({ styleId: style.id, onChanged: onVersion })
  const revision = revisionInView(style.revisions, revisionId)
  // What was typed belongs to the version in view: another one, or the same one changed by somebody, starts anew.
  const [draft, setDraft] = useStateOf<Draft>([revision?.id], NO_CHANGE)
  const [ticks, setTicks] = useStateOf<Ticks>([revision?.id], {})
  const [lookFirst, setLookFirst] = useStateOf([draft, ticks], false)
  const [who, setWho] = useState<WhoGetsIt | null>(null)
  const [templates, setTemplates] = useState<readonly RouteTemplate[] | null>(null)
  const [found, setFound] = useState<readonly FoundMaterial[] | null>(null)
  const [colours, setColours] = useState<{ readonly itemId: string; readonly colours: readonly MaterialColour[] } | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [leatherFacts, setLeatherFacts] = useState<LeatherFacts | null>(null)
  const product = useMemo(() => style.colourways.filter((one) => one.status === 'ACTIVE').map(({ id, code, name }) => ({ id, code, name })), [style.colourways])
  const bomValue = bom.status === 'ready' && bom.value.revision.id === revision?.id ? bom.value : null
  const routingValue = routing.status === 'ready' && routing.value.revision.id === revision?.id ? routing.value : null
  const count = bomValue?.revision.version ?? routingValue?.revision.version ?? 0
  const facts = useMemo(() => ({ bom: bomValue, routing: routingValue, departments, amount: (value: string, uom: string) => `${counted(decimalText(value, locale), tp(`uom.${uom}`))}`, minutes: (value: string) => t('route.min', { minutes: decimalText(value, locale) }) }), [bomValue, routingValue, departments, locale, tp])

  useEffect(() => {
    const controller = new AbortController()
    readWhoGetsIt(api, style.id, controller.signal)
      .then(setWho)
      .catch(() => (controller.signal.aborted ? undefined : setWho(null)))
    return () => controller.abort()
  }, [api, style.id, count, revision?.id])

  // A leather a customer can pick though the list does not follow the pick: said over the list, while it is the version in view.
  const [leathers, setLeathers] = useState<MadeModel['leathers']>(NO_LEATHERS)
  const newest = Math.max(0, ...style.revisions.map((one) => one.revision)) === revision?.revision
  useEffect(() => {
    if (!bomValue || !newest) return setLeathers(NO_LEATHERS)
    const controller = new AbortController()
    getLeathers(api, style.id, controller.signal)
      .then((view) => setLeathers({ rows: view.notInList, library: view.own ? null : view.groupId }))
      .catch(() => undefined)
    return () => controller.abort()
  }, [api, style.id, bomValue, newest])

  const changes = changesOf(draft, facts)
  const wrong = wrongRows(draft)
  // A page that is closed with typed changes asks first.
  const dirty = changes.length > 0 || wrong.length > 0
  useEffect(() => {
    if (!dirty) return
    const stay = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [dirty])

  // What the press would do, on the page before it: which orders take the new version, which certificate it touches.
  const bodyOf = (use: boolean) => ({ ...saveOut(draft, facts, { revisionId: revision?.id ?? '', version: count }, use, t('ask', { name: style.name })), ...(use ? { ...ticksOut(ticks), checkAsk: t('checkAsk', { name: style.name }) } : {}) })
  const mayLook = revision !== null && revision.status !== 'OBSOLETE' && count > 0 && who?.may.use === true && wrong.length === 0 && (changes.length > 0 || revision.status === 'DRAFT')
  const { look, now } = useLook(style.id, mayLook ? bodyOf(true) : null)

  const base = tilesOf(routingValue)
  const route = draft.route ?? base
  const turn = (next: Draft['route']) => setDraft((current) => ({ ...current, route: next }))
  const serial = useRef(0)
  const search = useRef(0)
  const newKey = () => `new-${(serial.current += 1)}`

  const save = async (use: boolean) => {
    if (!revision) return
    if (use && !lookFirst) {
      const seen = await now()
      // It came with the press: the person reads it first, then presses again.
      if (seen.look && !seen.onScreen && mustBeSeen(seen.look)) return setLookFirst(true)
    }
    const body = bodyOf(use)
    void press('save', { ...body }, use ? t('save') : t('keep'), (key, override) => saveAndUse(api, style.id, body, override, key), (answer) => {
      setDraft(NO_CHANGE)
      setTicks({})
      setLookFirst(false)
      onVersion()
      const version = answer.version.revision
      if (!answer.used) {
        const words = answer.asked ? t('said.asked', { version, name: answer.asked }) : t('said.kept', { version })
        return toast(words, answer.askFailed ? 'warning' : 'success')
      }
      const words = [t('said.saved', { version }), ...savedWords(answer).map((one) => t(one.key, one.params))].join(' ')
      const was = answer.was
      if (!was) return toast(words, 'success')
      doneWithUndo({ message: words, undo: async (key) => void (await versionAgain(api, style.id, was.id, { note: t('note.again', { version: was.revision }), checkAsk: t('checkAskAgain', { version: was.revision }), instead: answer.version.id }, null, key)), refusal: (error) => said409(error, locale), undone: t('said.again', { version: was.revision, now: version + 1 }), onAnswer: onVersion })
    }, { out: body, nameOf: (lineId) => bomValue?.lines.find((line) => line.id === lineId)?.item.name ?? '', added: draft.add.map((row) => row.name) }, use ? knownStops(look) : [])
  }

  /** An order on an older version takes the one in use after all; its Undo puts it back on the one it had. */
  const inUse = style.revisions.find((one) => one.status === 'RELEASED') ?? null
  const take = (order: { readonly id: string; readonly number: string }) => {
    if (!inUse) return
    void press('take', { versionId: inUse.id, orders: [order.id] }, t('who.take', { version: inUse.revision }), (key) => takeVersion(api, style.id, inUse.id, [order.id], key), (answer) => {
      onChanged()
      const [moved] = answer.moved
      const [stayed] = answer.stayed
      if (!moved) return toast(stayed ? `${stayed.number}: ${t(`stay.${stayed.why}`, { version: stayed.why === 'YES' ? (stayed.yesTo ?? stayed.version) : stayed.version })}` : t('failed'), 'warning')
      doneWithUndo({ message: t('said.took', { order: moved.number, version: inUse.revision }), undo: async (key) => void (await takeVersion(api, style.id, moved.from, [moved.id], key)), refusal: (error) => said409(error, locale), onAnswer: onChanged })
    })
  }

  /** The colours a material comes in; it could not be read: none, and the foot of the page says that the colour is empty. */
  const { permissions } = useOfficeSession()
  const cameWith = useRef(new Map<string, readonly MaterialColour[]>())
  const coloursOf = async (itemId: string): Promise<readonly MaterialColour[]> => cameWith.current.get(itemId) ?? getMaterial(api, itemId).then((material) => material.colours.filter((colour) => colour.status === 'ACTIVE').map(({ id, name }) => ({ id, name }))).catch(() => [])

  const actions: MadeActions = {
    onTake: take,
    onRetry: onChanged,
    onSelect: setSelected,
    onMove: (key, by) => route && turn(moved(route, key, by)),
    onPlace: (key, to) => route && turn(placed(route, key, to)),
    onTakeOut: (key) => route && turn(without(route, key)),
    onAddDepartment: (id) => route && turn(added(route, id, newKey(), departments)),
    onUsual: () => base && turn(taken(base, usualRoute(departments), newKey)),
    onMinutes: (key, typed) => setDraft((current) => ({ ...current, minutes: { ...current.minutes, [key]: typed } })),
    onTemplates: () => void (templates ?? readTemplates(api).then((all) => setTemplates(all.filter((one) => one.status === 'OPEN'))).catch(() => setTemplates([]))),
    onTemplate: (id) => {
      const template = templates?.find((one) => one.id === id)
      if (template && base) turn(taken(base, template.steps, newKey))
    },
    onAmount: (lineId, typed) => setDraft((current) => ({ ...current, amounts: { ...current.amounts, [lineId]: typed } })),
    onSizeAmount: (lineId, size, typed) => setDraft((current) => ({ ...current, sizes: { ...current.sizes, [lineId]: { ...current.sizes[lineId], [size]: typed } } })),
    onOut: (lineId, out) => setDraft((current) => ({ ...current, out: out ? [...current.out, lineId] : current.out.filter((id) => id !== lineId) })),
    onFind: (query) => {
      const mine = (search.current += 1)
      findToAdd(api, permissions, query, { id: style.id, companyId })
        .then((rows) => {
          for (const row of rows) if (row.colours) cameWith.current.set(row.id, row.colours)
          if (mine === search.current) setFound(rows)
        })
        .catch(() => mine === search.current && setFound([]))
    },
    onAdd: (row) => {
      setDraft((current) => ({ ...current, add: [...current.add, { ...row, key: newKey() }] }))
      setFound(null)
    },
    onPicked: (itemId) => {
      setColours(null)
      void coloursOf(itemId).then((list) => setColours({ itemId, colours: list }))
    },
    onLeather: () => (leatherFacts ? undefined : void readLeatherFacts(api, companyId).then(setLeatherFacts, () => undefined)),
    onNewMaterial: (thing) =>
      makeThing(api, thing, companyId, comesInColours(thing.kind) ? product.map(({ code, name }) => ({ code, name })) : []).then(
        (made) => {
          setFound([{ id: made.id, code: made.code, name: made.name, kind: made.kind, baseUom: made.units.base.uom, consumptionUom: made.units.consumption.uom, purchaseUom: made.units.purchase.uom, colourCount: made.colours.length }])
          return { code: made.code, name: made.name }
        },
        (error: unknown) => ({ problem: `bom.new.problem.${isApiError(error) && ['forbidden', 'unavailable'].includes(error.kind) ? error.kind : 'other'}` }),
      ),
    onColourOf: (line) => void coloursOf(line.item.id).then((colours) => {
      setDraft((current) => ({ ...current, colours: { ...current.colours, [line.id]: rowColourOf(line, product, colours) } }))
    }),
    onRowColour: (lineId, pick) => setDraft((current) => (current.colours[lineId] ? { ...current, colours: { ...current.colours, [lineId]: { ...current.colours[lineId], pick } } } : current)),
    onSwap: (line, material) => {
      setFound(null)
      if (!material) return setDraft((current) => ({ ...current, swaps: Object.fromEntries(Object.entries(current.swaps).filter(([id]) => id !== line.id)) }))
      void coloursOf(material.id).then((list) => setDraft((current) => ({ ...current, swaps: { ...current.swaps, [line.id]: swapOf(line, material, list) } })))
    },
    onSwapColour: (lineId, colourId) => setDraft((current) => (current.swaps[lineId] ? { ...current, swaps: { ...current.swaps, [lineId]: { ...current.swaps[lineId], colourId } } } : current)),
    onDropNew: (key) => setDraft((current) => ({ ...current, add: current.add.filter((row) => row.key !== key) })),
    onUndoAll: () => {
      setDraft(NO_CHANGE)
      setTicks({})
      clear()
    },
    onTick: (orderId, on) => setTicks((current) => ({ ...current, [orderId]: on })),
    onSave: () => void save(true),
    onKeep: () => void save(false),
    onAgain: () => revision && back.again(revision),
  }

  return (
    <>
      <MadeView
        model={{
          style: { id: style.id, name: style.name, archived: style.status === 'ARCHIVED' },
          revision,
          prefix,
          bom,
          routing,
          route,
          draft,
          changes,
          wrong,
          who,
          look,
          inUse: inUse?.revision ?? null,
          ticks,
          lookFirst,
          departments,
          templates,
          found,
          makesMaterials: permissions.includes('product.materials.manage'),
          colours,
          product,
          leatherFacts,
          selected,
          patterns,
          busy: busy || back.busy,
          stops: [...stops, ...back.stops],
          leathers,
          amount: facts.amount,
        }}
        actions={actions}
      />
      {passing}
      {back.window}
    </>
  )
}
