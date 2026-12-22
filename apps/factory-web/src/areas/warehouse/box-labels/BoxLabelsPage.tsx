'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError, uploadsClosed } from '../../../lib/api/errors'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { useUnsavedGuard } from '../../people/settings/use-unsaved-guard'
import { DEPTH_NS, failed, LOADING, ready, words, type Read, type Words } from '../shipments/queue/shared/depth'
import { changeTemplate, createTemplate, listCustomers, listTemplates, logoAddress, readOurLogo, switchOffTemplate, testLabel, uploadLogo, type Customer, type LabelTemplate, type OurLogo } from './api'
import {
  bodyOf,
  firstRefused,
  formOf,
  labelAbilitiesOf,
  labelProblem,
  logoPart,
  logoProblem,
  mayRemove,
  openForm,
  printHeld,
  removeHeld,
  sameLabel,
  saveHeld,
  setLogo,
  startForm,
  templateOfParty,
  withoutLabel,
  type BoxLabelsActions,
  type BoxLabelsModel,
  type LabelForm,
} from './model'
import { inkPicture, inkPictureAt } from './logo-ink'
import { openPdfWhenMade } from './open-pdf'
import { BoxLabelsView } from './view/BoxLabelsView'
import { NS } from './view/LabelPicture'

/**
 * `/w/<company>/warehouse/box-labels` — Shipping › Box labels (the Owner, 2026-12-22; read with shipping.settings.view, changed with
 * shipping.packaging.manage): one label for every customer, and one of their own for a customer who wants it. Changes stay on the page
 * until Save; leaving it, or going to another customer's label, asks first. "Print a test label" prints what is on the screen, saved or not.
 */
export function BoxLabelsPage() {
  return (
    <WithMessages namespaces={[NS, DEPTH_NS]}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  // The language a company's first label starts in; read when a label opens, so switching the page's language keeps what is typed.
  const locale = useRef(useLocale())
  const t = useT(NS)
  const { toast } = useToast()
  const companyId = session.company?.id ?? null
  const can = useMemo(() => labelAbilitiesOf(session.permissions), [session.permissions])

  const [templates, setTemplates] = useState<Read<readonly LabelTemplate[]>>(LOADING)
  const [customers, setCustomers] = useState<Read<readonly Customer[]>>(LOADING)
  const [partyId, setPartyId] = useState<string | null>(null)
  const [form, setForm] = useState<LabelForm>(() => startForm(locale.current))
  const [saved, setSaved] = useState<LabelForm>(form)
  const [chosen, setChosen] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<BoxLabelsModel['refused']>(null)
  const [busy, setBusy] = useState<BoxLabelsModel['busy']>(null)
  const [problem, setProblem] = useState<{ readonly words: Words; readonly stale: boolean } | null>(null)
  const [pictures, setPictures] = useState<Readonly<Record<string, string>>>({})
  const [ourLogo, setOurLogo] = useState<OurLogo | null>(null)
  const [chooser, setChooser] = useState<BoxLabelsModel['chooser']>(null)
  const [toLabel, setToLabel] = useState<{ readonly partyId: string | null } | null>(null)
  const [removing, setRemoving] = useState(false)
  const saveKey = useRef<string | null>(null)
  const removeKey = useRef<string | null>(null)

  const dirty = can.manage && !sameLabel(form, saved)
  const unsaved = useUnsavedGuard(dirty)

  /** Another label on the screen, as it is kept. */
  const show = useCallback((list: readonly LabelTemplate[], to: string | null, language: string) => {
    const next = openForm(list, to, language)
    setPartyId(to)
    setForm(next)
    setSaved(next)
    setChosen(null)
    setTried(false)
    setRefused(null)
    setProblem(null)
    setChooser(null)
    setToLabel(null)
    setRemoving(false)
    saveKey.current = null
    removeKey.current = null
  }, [])

  const load = useCallback(
    async (to: string | null) => {
      if (!companyId || !can.view) return
      setTemplates(LOADING)
      try {
        const list = await listTemplates(api, companyId)
        setTemplates(ready(list))
        show(list, to, locale.current)
      } catch (error) {
        setTemplates(failed(error))
      }
    },
    [api, companyId, can.view, show],
  )
  useEffect(() => {
    void load(null)
  }, [load])

  // Neither the customers nor our logo stops the page: "Label for a customer…" says what it waits for, and so does "Our logo".
  const readCustomers = useCallback(() => {
    if (!companyId || !can.view || !can.customers) return
    setCustomers(LOADING)
    listCustomers(api, companyId).then((list) => setCustomers(ready(list)), (error: unknown) => setCustomers(failed(error)))
  }, [api, companyId, can.view, can.customers])
  useEffect(() => readCustomers(), [readCustomers])

  useEffect(() => {
    if (!companyId || !can.view) return
    let live = true
    readOurLogo(api, companyId).then((logo) => {
      if (!live || !logo) return
      setOurLogo(logo)
      void inkPictureAt(logo.src).then((src) => live && src && setPictures((held) => ({ ...held, [logo.fileId]: src })))
    }, () => undefined)
    return () => {
      live = false
    }
  }, [api, companyId, can.view])

  // The picture of each logo on the label, in black and white as it prints (one that cannot be read shows its name).
  const asked = useRef(new Set<string>())
  useEffect(() => {
    for (const { fileId } of form.logos) {
      if (pictures[fileId] || asked.current.has(fileId)) continue
      asked.current.add(fileId)
      logoAddress(api, fileId).then(inkPictureAt).then((src) => src && setPictures((held) => ({ ...held, [fileId]: src })), () => undefined)
    }
  }, [api, form.logos, pictures])

  const model: BoxLabelsModel = {
    can,
    templates,
    customers,
    partyId,
    form,
    chosen,
    dirty,
    tried,
    refused,
    busy,
    problem: problem?.words ?? null,
    stale: problem?.stale ?? false,
    pictures,
    ourLogo,
    signIn: session.company ? { tenant: session.tenant.slug, company: session.company.code } : null,
    chooser,
    leaving: toLabel ? { kind: 'label', partyId: toLabel.partyId } : unsaved.pending ? { kind: 'page', href: unsaved.pending } : null,
    removing,
  }

  /** An unfinished row stops Save and the test label: it opens, with the focus in the field that is missing. */
  const stopped = (): boolean => {
    const row = firstRefused(form)
    if (!row) return false
    setTried(true)
    setChosen(row.id)
    setRefused(row)
    setProblem({ words: words('problem.rows'), stale: false })
    return true
  }

  /** Answers the labels as they are now, or null: it was not saved (the page says why). */
  const save = async (): Promise<readonly LabelTemplate[] | null> => {
    if (!companyId || templates.state !== 'ready' || saveHeld(model)) return null
    if (stopped()) return null
    setBusy('save')
    setProblem(null)
    // A press again after a lost answer is the same save; a changed label is another one.
    saveKey.current ??= newIdempotencyKey()
    try {
      const current = templateOfParty(templates.value, partyId)
      const kept = current ? await changeTemplate(api, current, bodyOf(form), saveKey.current) : await createTemplate(api, companyId, partyId, bodyOf(form), saveKey.current)
      saveKey.current = null
      const list = [...templates.value.filter((template) => template.id !== kept.id), kept]
      setTemplates(ready(list))
      setForm(formOf(kept))
      setSaved(formOf(kept))
      setTried(false)
      toast(t('saved'), 'success')
      return list
    } catch (error) {
      setProblem(labelProblem(error))
      return null
    } finally {
      setBusy(null)
    }
  }

  const onLogoFile = async (at: number, file: File) => {
    if (!companyId || busy) return
    const refused = logoProblem(file)
    if (refused) return setProblem({ words: refused, stale: false })
    setBusy('logo')
    setProblem(null)
    try {
      const sent = await uploadLogo(api, companyId, partyId, file)
      if (!sent.available) return setProblem({ words: words('logo.problem.checking'), stale: false })
      // The picked file is here already: its picture needs no read.
      const src = await inkPicture(file).catch(() => null)
      if (src) setPictures((held) => ({ ...held, [sent.fileId]: src }))
      edit((held) => setLogo(held, at, { fileId: sent.fileId, name: file.name }))
      setChosen(logoPart(at))
    } catch (error) {
      setProblem({ words: uploadsClosed(error) ? words('logo.problem.closed') : isApiError(error) && error.kind !== 'invalid' ? labelProblem(error).words : words('logo.problem.failed'), stale: false })
    } finally {
      setBusy(null)
    }
  }

  const edit = (change: (held: LabelForm) => LabelForm) => {
    saveKey.current = null
    setForm(change)
  }

  /** This customer's own label off, then the label they print from now on: the one for all customers. */
  const remove = () => {
    if (templates.state !== 'ready' || !mayRemove(model) || removeHeld(model)) return
    const list = templates.value
    const own = templateOfParty(list, partyId)
    if (!own) return
    setBusy('remove')
    setProblem(null)
    removeKey.current ??= newIdempotencyKey()
    switchOffTemplate(api, own, removeKey.current)
      .then(() => {
        const left = withoutLabel(list, own.id)
        setTemplates(ready(left))
        show(left, null, locale.current)
        toast(t('remove.done'), 'success')
      })
      .catch((error: unknown) => {
        // The question closes, so that the page can say why.
        setRemoving(false)
        setProblem(labelProblem(error))
      })
      .finally(() => setBusy(null))
  }

  const print = () => {
    if (!companyId || printHeld(model)) return
    if (stopped()) return
    setBusy('print')
    setProblem(null)
    openPdfWhenMade(() => testLabel(api, companyId, partyId, bodyOf(form)), 'box-label-test.pdf')
      .catch((error: unknown) => {
        const { words: why } = labelProblem(error)
        setProblem({ words: ['problem.internal', 'problem.moved'].includes(why.key) ? words('problem.print') : why, stale: false })
      })
      .finally(() => setBusy(null))
  }

  const actions: BoxLabelsActions = {
    onRetry: () => void load(partyId),
    onReadCustomers: readCustomers,
    onForm: (next) => edit(() => next),
    onChoose: setChosen,
    onOpenLabel: (to) => {
      if (to === partyId) return setChooser(null)
      if (dirty) {
        setChooser(null)
        return setToLabel({ partyId: to })
      }
      if (templates.state === 'ready') show(templates.value, to, locale.current)
    },
    onChooser: setChooser,
    onLogoFile: (at, file) => void onLogoFile(at, file),
    onOurLogo: (at) => {
      if (ourLogo) edit((held) => setLogo(held, at, { fileId: ourLogo.fileId, name: t('logo.ours') }))
    },
    onPrint: print,
    onSave: () => void save(),
    onLoadAgain: () => void load(partyId),
    onRemoving: (open) => {
      if (busy !== 'remove') setRemoving(open)
    },
    onRemove: remove,
    onLeaveStay: () => {
      setToLabel(null)
      unsaved.stay()
    },
    onLeaveDiscard: () => {
      const href = unsaved.pending
      if (toLabel && templates.state === 'ready') return show(templates.value, toLabel.partyId, locale.current)
      setForm(saved)
      unsaved.stay()
      if (href) router.push(href)
    },
    onLeaveSave: () => {
      const href = unsaved.pending
      const to = toLabel
      void save().then((list) => {
        setToLabel(null)
        unsaved.stay()
        if (!list) return
        if (to) show(list, to.partyId, locale.current)
        else if (href) router.push(href)
      })
    },
  }

  // ⌘S / Ctrl+S saves, as its button does.
  const saving = useRef(save)
  saving.current = save
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return
      event.preventDefault()
      if (!event.repeat) void saving.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return <BoxLabelsView model={model} actions={actions} />
}
