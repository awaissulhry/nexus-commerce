'use client'

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors'
import { useOfficeApi } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import { readProblem } from '../../../../warehouse/shipments/model'
import { fileBytes, readDrawingPages, saveDrawingPages, type DrawingPages } from './api'
import { opensHere } from '../../../../../lib/pdf/opens-here'
import { PRINT_NS } from './model'
import { refusedOf } from './refused'
import { imageDrawn, pdfPageDrawn, pdfPagesDrawn } from './page-image'
import { hintsOf, keepsOf, openingOf, pageKeyOf, pagesInARow, toSaveOf, type DrawingPage, type PageChoice } from './pages/model'
import { DrawingPagesView, type DrawingPagesViewModel } from './pages/view/DrawingPagesView'

/**
 * "Which page is which product?": the approved drawing of the whole order, and one press on a picture that gives a product its page. Opened from the print's window
 * and from the designer's desk; for who places the scan code. Mounted only while open.
 */
export interface DrawingPagesWindowProps {
  readonly open: boolean
  readonly orderId: string
  /** `saved`: something was said; the page that opened it reads again. */
  readonly onClose: (saved: boolean) => void
}

export function DrawingPagesWindow(props: DrawingPagesWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

const pictureOf = (bytes: Uint8Array) => imageDrawn(URL.createObjectURL(new Blob([new Uint8Array(bytes)])))

/** How wide a small page is drawn, in pixels. */
const DRAWN_WIDTH = 360

function Container({ open, orderId, onClose }: DrawingPagesWindowProps): ReactElement {
  const api = useOfficeApi()
  const [read, setRead] = useState<DrawingPages | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [pages, setPages] = useState<readonly DrawingPage[]>([])
  const [has, setHas] = useState<DrawingPagesViewModel['has']>(new Map())
  const [shut, setShut] = useState<DrawingPagesViewModel['shut']>(new Set())
  const [hints, setHints] = useState<DrawingPagesViewModel['hints']>(new Map())
  const [opening, setOpening] = useState<{ readonly choice: PageChoice; readonly filled: boolean } | null>(null)
  const [olderSaid, setOlderSaid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<DrawingPagesViewModel['problem']>(null)
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const answer = await readDrawingPages(api, orderId)
      // Every page is drawn before anything is asked: a person chooses what they see.
      const drawn = new Map<string, { readonly src: string }>()
      const texts: { fileId: string; page: number; text: string }[] = []
      const counts: { fileId: string; pages: number }[] = []
      // No page can be taken out of a locked file: none is offered.
      for (const file of answer.files.filter((one) => !one.locked)) {
        const bytes = await fileBytes(api, file.fileId)
        if (file.contentType !== 'application/pdf') {
          drawn.set(pageKeyOf({ fileId: file.fileId, page: 1 }), await pictureOf(bytes))
          counts.push({ fileId: file.fileId, pages: 1 })
          continue
        }
        const all = await pdfPagesDrawn(bytes, DRAWN_WIDTH)
        all.forEach((one, index) => {
          drawn.set(pageKeyOf({ fileId: file.fileId, page: index + 1 }), one)
          texts.push({ fileId: file.fileId, page: index + 1, text: one.text })
        })
        counts.push({ fileId: file.fileId, pages: all.length })
      }
      // The page a product has from a drawing before stands beside the new ones: "Keep this page". One that cannot be drawn is still said.
      const older = new Map<string, { readonly src: string }>()
      for (const page of answer.lines.map(keepsOf)) {
        if (!page || older.has(page.fileId)) continue
        try {
          const bytes = await fileBytes(api, page.fileId)
          older.set(page.fileId, page.contentType === 'application/pdf' ? await pdfPageDrawn(bytes, 1, DRAWN_WIDTH) : await pictureOf(bytes))
        } catch {
          // Its place stays empty.
        }
      }
      const closed = new Set<string>()
      for (const file of answer.files.filter((one) => one.locked)) if (['NO_PRINT', 'PASSWORD', 'DAMAGED'].includes(await fileBytes(api, file.fileId).then(opensHere, () => 'UNREAD'))) closed.add(file.fileId)
      setShut(closed)
      setHas(older)
      setHints(hintsOf(answer, texts))
      setPages(pagesInARow(answer, counts, drawn))
      setOpening(openingOf(answer, counts))
      setOlderSaid(false)
      setRead(answer)
    } catch (error) {
      setFailed(isApiError(error) && (error.kind === 'forbidden' || error.kind === 'not_found') ? 'pages.notForYou' : readProblem(error))
    }
  }, [api, orderId])
  useEffect(() => void load(), [load])

  const choice = opening?.choice ?? {}
  const save = async () => {
    if (!read || busy) return
    const body = toSaveOf(read, choice)
    // All as it stands already: nothing to say.
    if (body.pages.length + body.keep.length + body.none.length === 0) return onClose(false)
    const text = JSON.stringify([read.seen, body])
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      await saveDrawingPages(api, orderId, { seen: read.seen, ...body }, key.current.key)
      onClose(true)
    } catch (error) {
      setProblem(refusedOf(error))
      setBusy(false)
      void load()
    }
  }

  const model: DrawingPagesViewModel = {
    open,
    state: failed ? 'failed' : !read ? 'reading' : read.files.length === 0 && !read.lines.some((line) => line.has?.before) ? 'none' : 'ready',
    readProblem: failed,
    read,
    pages,
    choice,
    has,
    hints,
    filled: opening?.filled ?? false,
    busy,
    problem,
    olderSaid,
    shut,
  }
  return (
    <DrawingPagesView
      model={model}
      actions={{
        onClose: () => onClose(false),
        onChoose: (lineId, chosen) => {
          setOpening((current) => (current ? { filled: false, choice: { ...current.choice, [lineId]: chosen } } : current))
          // The tick was about the products it named.
          setOlderSaid(false)
        },
        onOlder: setOlderSaid,
        onSave: () => void save(),
      }}
    />
  )
}
