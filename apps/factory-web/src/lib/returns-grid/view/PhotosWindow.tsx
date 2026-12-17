'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { WithMessages } from '../../../record-panels/i18n'
import { FILES_CELL_NS, type CellFile } from '../../files-cell/model'
import { FilesWindow, type FileUpload } from '../../files-cell/view/FilesWindow'
import { formatDateTime } from '../../i18n/format'
import { MediaStrip } from '../../i18n/ds-parts'
import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import { say, type ActAnswer, type Door, type ListedPhoto, type ReturnsActs, type SheetCase, type SheetLine } from '../model'
import { NEW_LIMITS, PHOTO_ACCEPT, photoRefusal } from '../new/model'
import { PhotosBigView } from './PhotosBigView'
import { caseNameOf } from './ReturnsGridCells'

/**
 * s4 (N30) — a row's photos (`line` null: the whole case's) in one place: the big view, and "All photos", which is session 2's files window
 * with a return's rules: add (drop, paste, choose), download, remove, and "Removed" with who, when and Put back. A photo is never deleted.
 * The photos stand in their order as small pictures: drag one to a new place, the first is the main one; the keyboard's way is the big view's
 * buttons. What the server holds (the factory's own photo, a decided case) is said in its words, before anybody presses.
 */
export interface PhotosWindowProps {
  readonly door: Door
  readonly item: SheetCase
  readonly line: SheetLine | null
  /** The photo the big view opens on; a row without photos opens "All photos". */
  readonly start: number
  /** Photos dropped on the cell: they go up at once. */
  readonly dropped?: readonly File[] | undefined
  readonly t: Translate
  readonly locale: Locale
  readonly acts: ReturnsActs
  readonly perform: (run: () => Promise<ActAnswer>, done: string | null) => Promise<string | null>
  /** A refusal after the window was closed. */
  readonly tell: (words: string) => void
  readonly onClose: () => void
}

export function PhotosWindow(props: PhotosWindowProps): ReactElement | null {
  return (
    <WithMessages namespaces={[FILES_CELL_NS]}>
      <Photos {...props} />
    </WithMessages>
  )
}

/** Who removed it and when; the factory is never a name on the portal. */
export function removedWords(photo: ListedPhoto, door: Door, t: Translate, locale: Locale): string | null {
  if (photo.removed === null) return null
  const { at, by } = photo.removed
  const when = formatDateTime(at, { locale })
  return door === 'portal' && by.side === 'FACTORY' ? t('photos.removedByFactory', { when }) : t('photos.removedBy', { name: by.name, when })
}

/** The listed photos as the files window draws them, the live ones in the order of the sheet. `caseHeld`: nothing of this row changes now. */
export function photoFilesOf(list: readonly ListedPhoto[], order: readonly string[], caseHeld: string | null, { door, t, locale }: { readonly door: Door; readonly t: Translate; readonly locale: Locale }): CellFile[] {
  const place = new Map(order.map((id, at) => [id, at]))
  return [...list]
    .sort((a, b) => (place.get(a.id) ?? order.length) - (place.get(b.id) ?? order.length))
    .map((photo) => {
      const held = photo.held && say(photo.held, locale)
      return {
        id: photo.id,
        name: photo.name,
        contentType: photo.contentType,
        sizeBytes: photo.sizeBytes,
        status: 'AVAILABLE',
        removed: photo.removed !== null,
        canChange: { remove: held === null && caseHeld === null },
        thumbUrl: photo.url,
        // A reason that holds for every photo is said once, where photos are added.
        say: [removedWords(photo, door, t, locale), caseHeld === null ? held : null, photo.shared ? null : t('photos.officeOnly')].filter(Boolean).join(' ') || null,
      }
    })
}

const saveFrom = (address: string): void => {
  const link = document.createElement('a')
  link.href = address
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

function Photos({ door, item, line, start, dropped, t, locale, acts, perform, tell, onClose }: PhotosWindowProps): ReactElement | null {
  const photos = (line ?? item).photos
  const at = useMemo(() => ({ caseId: item.id, lineId: line?.id ?? null }), [item.id, line?.id])
  // Only a return's photos are added and removed here: a claim and a repair have their own page.
  const kept = item.kind === 'RETURN'
  const [big, setBig] = useState<number | null>(dropped === undefined && photos.length > 0 ? start : null)
  /** "All photos" is open under the big view. */
  const [all, setAll] = useState(big === null)
  const [list, setList] = useState<readonly ListedPhoto[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [uploads, setUploads] = useState<readonly FileUpload[]>([])
  const [waiting, setWaiting] = useState<readonly CellFile[]>([])
  const [refusal, setRefusal] = useState<string | null>(null)
  const gone = useRef(false)
  const turn = useRef(0)

  const load = useCallback(async () => {
    if (!kept) return
    const mine = (turn.current += 1)
    const read = await acts.photoList(at)
    if (gone.current || mine !== turn.current) return
    setFailed(read === null)
    if (read === null) return
    setList(read)
    // Checked meanwhile: it stands in the list itself now.
    setWaiting((now) => now.filter((file) => !read.some((photo) => photo.id === file.id)))
  }, [acts, at, kept])
  const ids = photos.map((photo) => photo.id).join(' ')
  useEffect(() => {
    gone.current = false
    void load()
    return () => {
      gone.current = true
    }
  }, [load, ids])

  const heldWhy = line ? line.may.photos : item.may.addPhotos
  const caseHeld = heldWhy ? say(heldWhy, locale) : null
  /** The office adds to a row; the customer to its whole request too. */
  const mayAdd = kept && (line !== null || door === 'portal')
  const ordered = kept && (line !== null || door === 'portal')

  const refusalOf = (file: { readonly name: string; readonly type: string; readonly size: number }, held: number): string | null => {
    const no = photoRefusal(file, held)
    return no && t(`new.${no.key}`, no.params)
  }
  const add = async (files: readonly File[]) => {
    const going = files.map((file, n) => ({ file, key: `${Date.now()}-${n}-${file.name}` }))
    setUploads((now) => [...now.filter((entry) => entry.state === 'uploading'), ...going.map(({ file, key }): FileUpload => ({ key, name: file.name, state: 'uploading' }))])
    // One after the other: their order is the order they were picked in.
    for (const { file, key } of going) {
      const answer = await acts.addPhoto(at, file)
      if (answer.ok) {
        if (answer.waits) setWaiting((now) => [...now, { id: answer.id, name: file.name, contentType: file.type, sizeBytes: file.size, status: 'CHECKING' }])
        setUploads((now) => now.filter((entry) => entry.key !== key))
        continue
      }
      const failure = say(answer.words, locale)
      if (gone.current) tell(t('photos.notUp', { name: file.name, why: failure }))
      setUploads((now) => now.map((entry) => (entry.key === key ? { ...entry, state: 'failed', failure } : entry)))
    }
    await load()
  }
  // What was dropped on the cell goes up once.
  const taken = useRef(false)
  useEffect(() => {
    if (taken.current || dropped === undefined) return
    taken.current = true
    let held = photos.length
    const refused: FileUpload[] = []
    const good = dropped.filter((file, n) => {
      const why = refusalOf(file, held)
      if (why === null) held += 1
      else refused.push({ key: `no-${n}-${file.name}`, name: file.name, state: 'failed', failure: why })
      return why === null
    })
    void add(good).then(() => refused.length > 0 && setUploads((now) => [...now, ...refused]))
  })

  const change = async (id: string, act: 'remove' | 'put-back'): Promise<string | null> => {
    const words = await perform(() => acts.changePhoto(at, id, act), t(act === 'remove' ? 'photos.removed' : 'photos.back'))
    await load()
    return words
  }
  const save = async (id: string) => {
    const address = await acts.savePhoto(id)
    if (address === null) setRefusal(t(`photos.notShown.${door}`))
    else saveFrom(address)
  }

  if (big !== null && photos.length > 0)
    return (
      <PhotosBigView
        door={door}
        item={item}
        line={line}
        start={Math.min(big, photos.length - 1)}
        t={t}
        locale={locale}
        openPhoto={acts.openPhoto}
        onOrder={(next) => perform(() => acts.orderPhotos(at, next), null)}
        {...(kept
          ? {
              removeHeldOf: (id: string) => caseHeld ?? heldWords(list?.find((photo) => photo.id === id)?.held ?? null, locale),
              onRemove: (id: string) => change(id, 'remove'),
              onAll: () => {
                setAll(true)
                setBig(null)
              },
            }
          : {})}
        onClose={() => (all ? setBig(null) : onClose())}
      />
    )
  if (!kept) return null
  return (
    <FilesWindow
      title={line ? t('photos.of', { place: line.place, name: caseNameOf(item, t) }) : t('photos.ofCase', { name: caseNameOf(item, t) })}
      files={[...photoFilesOf(list ?? [], photos.map((photo) => photo.id), caseHeld, { door, t, locale }), ...waiting]}
      uploads={uploads}
      addHeld={caseHeld}
      filesInOrder={photos.length + waiting.length}
      note={refusal ?? (failed ? t(`photos.listFailed.${door}`) : list === null ? t('photos.listReading') : undefined)}
      rules={{ accept: PHOTO_ACCEPT, hint: t('new.window.photoRules', { max: NEW_LIMITS.photos }), none: list === null ? '' : t('photos.none'), refusalOf }}
      lead={
        ordered && photos.length > 1 ? (
          <div className="fw-rgr-order">
            <MediaStrip
              items={photos.map((photo, n) => ({ id: photo.id, type: 'IMAGE', preview: photo.url, alt: n === 0 ? t('photos.main') : t('photos.big', { at: n + 1, count: photos.length }) }))}
              label={t('photos.order')}
              limit={photos.length}
              {...(caseHeld === null ? { onReorder: (next: string[]) => void perform(() => acts.orderPhotos(at, next), null).then(setRefusal) } : {})}
            />
            {caseHeld === null && <span className="fw-fw-quiet">{t(`photos.drag.${door}`)}</span>}
          </div>
        ) : undefined
      }
      door={{
        ...(mayAdd ? { onFiles: (files: File[]) => void add(files) } : {}),
        onView: (file) => setBig(Math.max(0, photos.findIndex((photo) => photo.id === file.id))),
        onDownload: (file) => void save(file.id),
        onRemove: (file) => void change(file.id, 'remove').then(setRefusal),
        onPutBack: (file) => void change(file.id, 'put-back').then(setRefusal),
      }}
      onClose={onClose}
    />
  )
}

const heldWords = (words: ListedPhoto['held'], locale: Locale): string | null => (words === null ? null : say(words, locale))
