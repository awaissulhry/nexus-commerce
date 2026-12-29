'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { activeColours, colourCounts, createColour, setColourStatus, updateColour } from '../colours/api'
import { addValue, createGroup, getGroup, listGroups, moveGroup, moveValue, updateGroup, updateValue, type GroupView } from '../options/api'
import { createType, listTypes, moveType, updateType } from '../settings/api'
import { readTemplates } from '../styles/routing/builder/api'
import { addSizes, archiveScale, createScale, getScale, listScales, reactivateScale, stylesOn, updateScale, updateSize, type ScaleRow, type ScaleView } from '../sizes/api'
import { answersOf, codeOf, heldOf, hexOf, kindPatch, SETUP_NS, sizesOf, type Form } from './model'
import { SetUpView, type SetUpActions, type SetUpModel } from './view/SetUpView'
import { sized } from '../../../lib/size'
import { sizeCodeOf } from '@nexus/factory-domain/product/commerce-import/size-lists'
import { sizeListWord } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Products › Product set-up: the four short lists behind a product on one page: sizes, colours and logos, the choices a customer has, and the
 * kinds of product. A thing is pressed to change it, the plus adds one in place, and every act has its Undo. The lists that are rare (measuring
 * points, rules, brands' logos) are doors at the foot of their card: their own pages, as before.
 */
export function SetUpPage() {
  return (
    <WithMessages namespaces={[SETUP_NS, 'products']}>
      <SetUp />
    </WithMessages>
  )
}

const READING = { status: 'loading' } as const

function SetUp() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(SETUP_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const prefix = usePathname().replace(/\/products\/set-up\/?$/, '')
  const companyId = session.company?.id ?? null
  const can = useMemo(() => {
    const has = (right: string) => session.permissions.includes(right)
    return { sizes: has('product.styles.manage'), colours: has('product.colours.manage'), choices: has('product.options.manage'), kinds: has('product.settings.manage') }
  }, [session.permissions])
  const seesRoutes = session.permissions.includes('product.routing.view')
  const [sizes, setSizes] = useState<SetUpModel['sizes']>(READING)
  const [colours, setColours] = useState<SetUpModel['colours']>(READING)
  const [choices, setChoices] = useState<SetUpModel['choices']>(READING)
  const [kinds, setKinds] = useState<SetUpModel['kinds']>(READING)
  const [routes, setRoutes] = useState<SetUpModel['routes']>([])
  const [form, setForm] = useState<Form | null>(null)
  const [users, setUsers] = useState<SetUpModel['users']>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const live = useRef(true)
  useEffect(() => () => void (live.current = false), [])

  const readSizes = useCallback(() => listScales(api, { limit: 200 }).then((page) => live.current && setSizes({ status: 'ready', value: page.scales }), () => live.current && setSizes({ status: 'error' })), [api])
  const readColours = useCallback(
    () =>
      Promise.all([activeColours(api), colourCounts(api).catch(() => null)]).then(
        ([rows, counts]) => live.current && setColours({ status: 'ready', value: { rows, unused: counts?.tiles.unused ?? null, sets: counts?.tiles.brandingSets ?? null } }),
        () => live.current && setColours({ status: 'error' }),
      ),
    [api],
  )
  const readChoices = useCallback(
    () =>
      listGroups(api, {})
        .then((list) => Promise.all(list.groups.map((group) => getGroup(api, group.id))))
        .then((value) => live.current && setChoices({ status: 'ready', value }), () => live.current && setChoices({ status: 'error' })),
    [api],
  )
  const readKinds = useCallback(() => listTypes(api, companyId).then((rows) => live.current && setKinds({ status: 'ready', value: rows.filter((row) => row.status === 'ACTIVE') }), () => live.current && setKinds({ status: 'error' })), [api, companyId])
  useEffect(() => {
    live.current = true
    void readSizes()
    void readColours()
    void readChoices()
    void readKinds()
    // The ready routes a kind may take as its usual way, asked only by who may read them; none to read, none to pick.
    if (seesRoutes) readTemplates(api).then((all) => live.current && setRoutes(all.filter((one) => one.status === 'OPEN').map((one) => ({ id: one.id, name: one.name }))), () => undefined)
  }, [api, seesRoutes, readSizes, readColours, readChoices, readKinds])

  /** One act: it goes, its card is read again, and the message at the foot takes it back. */
  const act = async <Answer,>(run: () => Promise<Answer>, said: (answer: Answer) => string, undo: (answer: Answer) => Promise<unknown>, again: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    setProblem(null)
    try {
      const answer = await run()
      setForm(null)
      void again()
      doneWithUndo({ message: said(answer), undo: async () => void (await undo(answer)), onAnswer: () => void again() })
      return true
    } catch {
      setProblem(t('failed'))
      if (!form) toast(t('failed'), 'danger')
      void again()
      return false
    } finally {
      setBusy(false)
    }
  }
  const sizeIn = (scale: ScaleView, code: string) => scale.sizes.find((size) => size.code === code)!

  const open = (next: Form | null) => {
    setProblem(null)
    setUsers(null)
    setForm(next)
  }
  const openList = (scale: ScaleRow) => {
    open({ kind: 'LIST', scale, name: scale.name, sizes: '' })
    stylesOn(api, scale.id).then((page) => live.current && setUsers({ names: page.styles.slice(0, 8).map((style) => ({ id: style.id, name: style.name })), count: page.count }), () => undefined)
  }
  const openChoice = (group: GroupView) => {
    open({ kind: 'CHOICE', group, name: group.name, answers: '', typed: group.kind === 'FREE_TEXT' })
    setUsers({ names: group.styles.slice(0, 8).map((offer) => ({ id: offer.style.id, name: offer.style.name })), count: group.styles.length })
  }

  const save = () => {
    if (!form || heldOf(form)) return
    const name = form.kind === 'SIZE' ? '' : form.name.trim()
    switch (form.kind) {
      case 'SIZE': {
        const { scale, size } = form
        const label = form.label.trim() || null
        return void act(() => updateSize(api, scale.id, size, { label }), () => t('said.size', { size: label ?? size.code }), (answer) => updateSize(api, scale.id, sizeIn(answer, size.code), { label: size.label }), readSizes)
      }
      case 'LIST': {
        const { scale } = form
        if (scale) return void act(() => updateScale(api, scale, { name }), () => t('said.changed', { name }), (answer) => updateScale(api, answer, { name: scale.name }), readSizes)
        const taken = sizes.status === 'ready' ? sizes.value.map((row) => row.code) : []
        return void act(() => createScale(api, { companyId: null, code: codeOf(name, taken), name, sizes: sizesOf(form.sizes).map((code) => ({ code })) as Parameters<typeof createScale>[1]['sizes'] }), () => t('said.added', { name }), (answer) => archiveScale(api, answer), readSizes)
      }
      case 'COLOUR': {
        const { colour } = form
        const hex = hexOf(form.hex)
        if (colour) return void act(() => updateColour(api, colour.id, { version: colour.version, name, hex }), () => t('said.changed', { name }), (answer) => updateColour(api, colour.id, { version: answer.version, name: colour.name, hex: colour.hex }), readColours)
        const taken = colours.status === 'ready' ? colours.value.rows.map((row) => row.code) : []
        return void act(() => createColour(api, { companyId: null, code: codeOf(name, taken), name, hex }), () => t('said.added', { name }), (answer) => setColourStatus(api, answer, 'archive'), readColours)
      }
      case 'CHOICE': {
        const { group } = form
        if (group) return void act(() => updateGroup(api, group.id, { version: group.version, name }), () => t('said.changed', { name }), (answer) => updateGroup(api, group.id, { version: answer.version, name: group.name }), readChoices)
        const taken = choices.status === 'ready' ? choices.value.map((row) => row.code) : []
        const make = async (): Promise<GroupView> => {
          let made = await createGroup(api, { code: codeOf(name, taken), name, kind: form.typed ? 'FREE_TEXT' : 'SINGLE' })
          for (const answer of form.typed ? [name] : answersOf(form.answers)) made = await addValue(api, made.id, { code: codeOf(answer, made.values.map((value) => value.code)), name: answer, ...(form.typed ? { freeText: true, freeTextMaxLength: 40 } : {}) })
          return made
        }
        return void act(make, () => t('said.added', { name }), (answer) => moveGroup(api, answer, 'archive'), readChoices)
      }
      case 'ANSWER': {
        const { group, value } = form
        return void act(() => updateValue(api, group.id, value.id, { version: value.version, name }), () => t('said.changed', { name }), (answer) => updateValue(api, group.id, value.id, { version: answer.values.find((one) => one.id === value.id)!.version, name: value.name }), readChoices)
      }
      case 'KIND': {
        const { type } = form
        const patch = kindPatch(form)
        const key = newIdempotencyKey()
        if (type) {
          // Nothing touched: nothing to write.
          if (Object.keys(patch).length === 0) return open(null)
          const own: Required<typeof patch> = { name: type.name, defaultSizeScaleId: type.own.defaultSizeScaleId, routeTemplateId: type.route?.own?.id ?? null, defaultPpeCategory: type.own.defaultPpeCategory as Required<typeof patch>['defaultPpeCategory'], defaultPpeStandard: type.own.defaultPpeStandard, defaultPpeClass: type.own.defaultPpeClass }
          const before = Object.fromEntries(Object.keys(patch).map((field) => [field, own[field as keyof typeof own]]))
          return void act(() => updateType(api, type.id, { version: type.version, ...patch }, key), () => t('said.changed', { name }), (answer) => updateType(api, type.id, { version: answer.version, ...before }, newIdempotencyKey()), readKinds)
        }
        const taken = kinds.status === 'ready' ? kinds.value.map((row) => row.code) : []
        return void act(() => createType(api, { companyId, code: codeOf(name, taken), productType: form.base, ...patch, name }, key), () => t('said.added', { name }), (answer) => moveType(api, answer, 'archive', newIdempotencyKey()), readKinds)
      }
    }
  }

  const takeOff = () => {
    if (!form) return
    if (form.kind === 'SIZE') {
      const { scale, size } = form
      return void act(() => updateSize(api, scale.id, size, { status: 'ARCHIVED' }), () => t('said.off', { name: size.label ?? sized(size.code) }), (answer) => updateSize(api, scale.id, sizeIn(answer, size.code), { status: 'ACTIVE' }), readSizes)
    }
    if (form.kind === 'LIST' && form.scale) {
      const { scale } = form
      return void act(() => archiveScale(api, scale), () => t('said.off', { name: scale.name }), (answer) => reactivateScale(api, answer), readSizes)
    }
    if (form.kind === 'COLOUR' && form.colour) {
      const { colour } = form
      return void act(() => setColourStatus(api, colour, 'archive'), () => t('said.off', { name: colour.name }), (answer) => setColourStatus(api, answer, 'restore'), readColours)
    }
    if (form.kind === 'CHOICE' && form.group) {
      const { group } = form
      return void act(() => moveGroup(api, group, 'archive'), () => t('said.off', { name: group.name }), (answer) => moveGroup(api, answer, 'restore'), readChoices)
    }
    if (form.kind === 'ANSWER') {
      const { group, value } = form
      return void act(() => moveValue(api, group.id, value, 'archive'), () => t('said.off', { name: value.name }), (answer) => moveValue(api, group.id, answer.values.find((one) => one.id === value.id)!, 'restore'), readChoices)
    }
    if (form.kind === 'KIND' && form.type) {
      const { type } = form
      return void act(() => moveType(api, type, 'archive', newIdempotencyKey()), () => t('said.off', { name: type.name }), (answer) => moveType(api, answer, 'restore', newIdempotencyKey()), readKinds)
    }
  }

  const actions: SetUpActions = {
    onOpen: open,
    onOpenList: openList,
    onOpenChoice: openChoice,
    onOpenSize: (scale, code) => void getScale(api, scale.id).then((read) => live.current && open({ kind: 'SIZE', scale, size: sizeIn(read, code), label: sizeIn(read, code).label ?? '' }), () => toast(t('failed'), 'danger')),
    onAddSize: (scale, typed) => {
      // "39-42" is the size as the shop writes it; the list keeps it by its safe code and shows it as typed.
      const code = sizeCodeOf(typed) ?? typed
      return act(() => addSizes(api, scale, [{ code, ...(sizeListWord(code, typed) ? { label: sizeListWord(code, typed) } : {}) }] as Parameters<typeof addSizes>[2], null), () => t('said.sizeIn', { size: typed, name: scale.name }), (answer) => updateSize(api, scale.id, sizeIn(answer, code), { status: 'ARCHIVED' }), readSizes)
    },
    onAddAnswer: (group, name) =>
      act(() => addValue(api, group.id, { code: codeOf(name, group.values.map((value) => value.code)), name }), () => t('said.added', { name }), (answer) => moveValue(api, group.id, answer.values.find((one) => one.name === name && one.status === 'ACTIVE')!, 'archive'), readChoices),
    onSave: save,
    onTakeOff: takeOff,
    onRetry: () => {
      void readSizes()
      void readColours()
      void readChoices()
      void readKinds()
    },
  }
  return <SetUpView model={{ prefix, can, sizes, colours, choices, kinds, routes, form, users, busy, problem }} actions={actions} />
}
