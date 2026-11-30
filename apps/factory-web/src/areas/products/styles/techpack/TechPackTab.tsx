'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { useDepartments } from '../../../../lib/department/use-departments'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import type { StyleView } from '../api'
import { factoryNameOf } from '../maker'
import { abilitiesOf, grainsOf, revisionInView, tabsFor } from '../model'
import type { GalleryActions, GalleryModel } from '../record/gallery/gallery-model'
import { getTechPack, listStylePdfs, techPackPdfBytes, type StylePdf, type StylePdfsView, type TechPackView } from './api'
import { lastPdfOf, nextLabelOf, pdfFileName, techFacts } from './facts'
import { failed, readProblem, ready, reading, techPackCan, valueOf, type Read, type TechPackAudience } from './model'
import { useArtwork } from './use-artwork'
import { useMakePdf } from './use-make'
import { TechPackTabView } from './view/TechPackTabView'
import { useHistory } from '../versions/use-history'

/** Saves bytes as a file on this device (a PDF the API kept). */
function saveFile(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * The Style › Tech pack tab's container (owr-s4-7, round 38 prodTechTab; on B-W2b-243 and owr-s4-7s), mounted by the studio while the tab is
 * open: reads the copy of the revision in view for the reader chosen (Factory · Workshop · Customer; the page's language), every PDF of the
 * product with what changed since each reader's newest, and does what the tab asks — Make the tech pack PDF (then the file downloads and the
 * tab's reader becomes the PDF's), Download a PDF made, the Logos window (its own rows), the Pins window (the gallery's ONE editor, through
 * the studio's write queue). `?make=1` (an old link) opens the Make window once.
 */
export function TechPackTab({ style, revisionId, prefix, gallery, galleryActions }: { style: StyleView; revisionId: string | null; prefix: string; gallery?: GalleryModel; galleryActions?: GalleryActions }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const t = useT('products-techpack')
  const { toast } = useToast()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const can = useMemo(() => techPackCan(session.permissions), [session.permissions])
  const tabs = useMemo(() => tabsFor(abilitiesOf(session.permissions), grainsOf(session.permissions)), [session.permissions])
  const revision = revisionInView(style.revisions, revisionId)
  const companyId = style.companyId === null ? (session.company?.id ?? null) : null
  const archived = style.status === 'ARCHIVED'
  // owr-s4-14c (TP-1 a, TP-4; techpack.js:136): the departments, so a step's department is its toned flag with icon and short name.
  const { departments } = useDepartments(api)

  const [reader, setReader] = useState<TechPackAudience>('INTERNAL')
  const [view, setView] = useState<Read<TechPackView> | null>(null)
  const [pdfs, setPdfs] = useState<Read<StylePdfsView> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pdfsKey, setPdfsKey] = useState(0)
  const [online, setOnline] = useState(true)
  const [pins, setPins] = useState<{ pictureId: string | null } | null>(null)
  // owr-s4-15b (look round 3 TP-5 a): part 11 reads the product's ONE history (Versions › What changed's), for the Factory reader.
  const history = useHistory({ api, styleId: style.id, enabled: can.view && reader === 'INTERNAL', loadKey: `${style.version}:${pdfsKey}` })

  useEffect(() => {
    const update = () => setOnline(typeof navigator === 'undefined' || navigator.onLine !== false)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  // The copy: the revision in view, the reader; again when the studio reads the style again or a pin / logo changed.
  const revisionKey = revision?.id ?? null
  const picturesKey = gallery?.part.status === 'ready' ? gallery.part.value.pictures.map((picture) => `${picture.id}.${picture.version}`).join(',') : ''
  useEffect(() => {
    if (!revisionKey || !can.view) {
      setView(null)
      return
    }
    const controller = new AbortController()
    setView((current) => (current?.status === 'ready' && current.value.revision.id === revisionKey && current.value.audience === reader ? current : reading()))
    getTechPack(api, style.id, revisionKey, { audience: reader, language: locale, companyId }, controller.signal)
      .then((answer) => setView(ready(answer)))
      .catch((error: unknown) => !controller.signal.aborted && setView(failed(readProblem(error))))
    return () => controller.abort()
  }, [api, style, revisionKey, reader, locale, companyId, can.view, attempt, picturesKey])

  useEffect(() => {
    if (!can.view) {
      setPdfs(null)
      return
    }
    const controller = new AbortController()
    setPdfs((current) => current ?? reading())
    listStylePdfs(api, style.id, controller.signal)
      .then((answer) => setPdfs(ready(answer)))
      .catch((error: unknown) => !controller.signal.aborted && setPdfs(failed(readProblem(error))))
    return () => controller.abort()
  }, [api, style, can.view, pdfsKey, attempt])

  const copy = valueOf(view)
  const facts = useMemo(() => (copy ? techFacts(copy, style) : null), [copy, style])
  const pdfList: readonly StylePdf[] = valueOf(pdfs)?.pdfs ?? []

  const download = useCallback(
    async (pdf: { id: string; revisionId: string; label: string; audience: TechPackAudience | null; language: string }, pages?: number | null) => {
      try {
        const bytes = await techPackPdfBytes(api, style.id, pdf.revisionId, pdf.id)
        const name = pdfFileName(style.name, pdf)
        saveFile(bytes, name)
        toast(pages ? t('techpack.face.made.downloadedPages', { file: name, count: pages }) : t('techpack.face.made.downloaded', { file: name }), 'success')
      } catch {
        toast(t('techpack.face.made.downloadFailed'), 'danger')
      }
    },
    [api, style.id, style.name, t, toast],
  )

  const make = useMakePdf({
    api,
    target: {
      styleId: style.id,
      styleCode: style.code,
      styleName: style.name,
      revision: revision ? { id: revision.id, revision: revision.revision, status: revision.status } : null,
      companyId,
      archived,
      nextLabel: revision ? nextLabelOf(pdfList, revision) : null,
      complete: facts ? { done: facts.done, total: facts.total, gaps: facts.gaps.length } : null,
    },
    can,
    online,
    onMade: (pdf, draft) => {
      toast(t('techpack.face.pdf.made', { label: pdf.label, reader: t(`techpack.reader.the.${draft.audience}`) }), 'success')
      setReader(draft.audience)
      setPdfsKey((n) => n + 1)
      if (revision) void download({ id: pdf.version.id, revisionId: revision.id, label: pdf.label, audience: draft.audience, language: draft.language }, pdf.pages)
    },
  })

  const artwork = useArtwork({ api, styleId: style.id, onChanged: () => setAttempt((n) => n + 1) })

  // An old link's `make=1` opens the Make window once, and the term leaves the address.
  const opened = useRef(false)
  const askedMake = params?.get('make') === '1'
  useEffect(() => {
    if (!askedMake || opened.current || !revision || !can.make || archived) return
    opened.current = true
    make.open(reader)
    const search = new URLSearchParams(params?.toString() ?? '')
    search.delete('make')
    router.replace(`${pathname}?${search.toString()}`, { scroll: false })
  }, [askedMake, revision, can.make, archived, make, reader, params, pathname, router])

  const pictures = gallery?.part.status === 'ready' ? gallery.part.value.pictures : []
  const changes = valueOf(pdfs)?.changes.find((entry) => entry.audience === reader) ?? null

  return (
    <TechPackTabView
      model={{
        prefix,
        styleId: style.id,
        styleCode: style.code,
        styleName: style.name,
        archived,
        revision: revision ? { id: revision.id, revision: revision.revision, status: revision.status } : null,
        can,
        tabs,
        reader,
        view,
        facts,
        style,
        pdfs,
        lastPdf: lastPdfOf(pdfList, reader),
        changes: changes ? { since: changes.since, count: changes.count } : null,
        pictures,
        online,
        make: make.model,
        logos: artwork.model,
        pins: pins ? { pictureId: pins.pictureId, busy: gallery?.busy ?? false } : null,
        departments,
        // owr-s4-14c (TP-1 b; techpack.js:119): the factory, as Compliance's "Made by" (one function: maker.ts)
        factoryName: factoryNameOf(session, style.companyId ?? session.company?.id ?? null),
        history: reader === 'INTERNAL' ? history.model.part : null,
      }}
      actions={{
        onReader: setReader,
        onRetry: () => setAttempt((n) => n + 1),
        onMake: () => make.open(reader),
        make: make.actions,
        onDownload: (pdf) => void download(pdf),
        onLogos: () => artwork.open(),
        logos: artwork.actions,
        onPins: (pictureId) => setPins({ pictureId }),
        pins: {
          onPicture: (pictureId) => setPins({ pictureId }),
          onSend: (pictureId, callouts) => galleryActions?.onPins?.(pictureId, callouts),
          onClose: () => setPins(null),
        },
      }}
    />
  )
}
