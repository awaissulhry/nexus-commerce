'use client'

import { useCallback, useMemo, type ReactNode, type RefObject } from 'react'
import type { MediaOp } from '@nexus/shared/media-plan'

import { useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { apiSend } from '../api'
import { changePhoto, closeUploads, editPhoto, removePhotos, replaceEverywhere, restorePhotos, saveAlt, sendFile, setLanguage, toNexusLibrary, undoReplace, type PhotoChange } from './imagesApi'
import { languageWord, placesOf, type LibraryFacts } from './libraryModel'
import { joinVersions, leaveVersions, markDistinct, markSame, separate, undoSame, undoVersions } from './lookalikeApi'
import type { LayerView, LibraryAsset, MediaRead } from './model'
import type { ActionEntry, MediaPlanState } from './useMediaPlan'
import s from './mediaPage.module.css'

/** A step on the server with its way back, for the page's Undo and Redo. */
export function reversible(label: string, back: () => Promise<unknown>, again: () => Promise<unknown>): ActionEntry {
  const noticeOf = (answer: unknown) => (answer as { words?: string | null } | null | undefined)?.words ?? null
  return { label, run: async () => {
    const notice = noticeOf(await back())
    return { label, notice, run: async () => { const said = noticeOf(await again()); return { ...reversible(label, back, again), notice: said } } }
  } }
}
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * Everything the page does with a photo (2026-12-24). It is shown at once, saved, and said with an Undo that undoes exactly this
 * step — the same step is on Ctrl+Z.
 */
/** What was done, and the way back. */
export interface Said { text: ReactNode; undo?: () => void }

/** `inWindow`: an open window makes the page behind it dead, its messages too. Then the window says it, so that Undo can be pressed. */
export function usePhotoActions(read: MediaRead, facts: LibraryFacts, plan: MediaPlanState, inWindow: RefObject<((said: Said) => void) | null>) {
  const { toast } = useToast()
  const { edit: planEdit, undoEdit, undoAction, record, reload } = plan
  const root = read.rootId
  const say = useCallback((text: ReactNode, undo?: () => void) => inWindow.current ? inWindow.current({ text, undo }) : toast(<span className={s.toast}>{text}{undo && <Button size="xs" variant="secondary" onClick={undo}>Undo</Button>}</span>, 'success', { duration: undo ? 8000 : 4000 }), [inWindow, toast])
  const refuse = useCallback((message: string) => toast(message, 'danger', { duration: 9000 }), [toast])

  /** One edit of the photo sets. */
  const edit = useCallback(async (view: LayerView, ops: MediaOp[], label: string, text: ReactNode = `${label}.`) => {
    if (!ops.length) return false
    const outcome = await planEdit(view, ops, label)
    if (outcome.ok) say(text, () => undoEdit(outcome.entry))
    return outcome.ok
  }, [planEdit, say, undoEdit])

  const done = useCallback((entry: ActionEntry, text: ReactNode) => { record(entry); void reload(true); say(text, () => void undoAction(entry)) }, [record, reload, say, undoAction])
  /** Runs a step from a button; a refusal is said in the server's words. */
  const attempt = useCallback(async (work: () => Promise<void>) => { try { await work() } catch (e) { refuse((e as Error).message) } }, [refuse])

  return useMemo(() => {
    const name = (id: string) => read.library.find(a => a.id === id)?.label ?? 'The photo'
    const remove = (ids: string[]) => attempt(async () => {
      const places = placesOf(ids.flatMap(id => facts.uses.get(id) ?? [])).length, label = ids.length === 1 ? `Delete ${name(ids[0])}` : `Delete ${ids.length} photos`
      let removal = (await removePhotos(root, ids)).removalId
      done(reversible(label, () => restorePhotos(root, removal), async () => { removal = (await removePhotos(root, ids)).removalId }), `${ids.length === 1 ? `${name(ids[0])} is` : `${ids.length} photos are`} deleted${places ? `, also from ${many(places, 'place')}` : ''}.`)
    })
    const replace = async (from: LibraryAsset, to: { id: string; label: string }) => {
      const places = placesOf(facts.uses.get(from.id) ?? []).length
      let undo = (await replaceEverywhere(root, from.id, to.id)).undo
      done(reversible(`Replace ${from.label}`, () => undoReplace(root, undo), async () => { undo = (await replaceEverywhere(root, from.id, to.id)).undo }), `${to.label} is in every slot of ${from.label}${places ? ` (${many(places, 'place')})` : ''}. Publish to show it to buyers.`)
    }
    /** A file from the computer into the library, for a place it is given at once. */
    const store = async (file: File, progress: (part: number) => void = () => undefined) => {
      const answer = await sendFile(root, { uploadId: crypto.randomUUID(), file, force: true }, progress)
      if (!answer.photo) throw new Error(answer.message ?? 'The photo could not be saved. Try again.')
      void closeUploads(root, [answer.id]).catch(() => undefined)
      return { ...answer.photo, fresh: answer.state === 'READY' }
    }
    return {
      edit, say, refuse, attempt, done, remove, replace, store,
      replaceWithFile: async (from: LibraryAsset, file: File, progress: (part: number) => void) => { const to = await store(file, progress); if (to.id === from.id) throw new Error('This is the same photo. Choose another one.'); await replace(from, to) },
      change: async (photo: LibraryAsset, change: PhotoChange, everywhere: boolean) => {
        const made = await changePhoto(photo.productId, photo.id, change)
        let undo = everywhere ? (await replaceEverywhere(root, photo.id, made.id)).undo : null, removal = ''
        done(reversible(`Change ${photo.label}`, async () => { if (undo) await undoReplace(root, undo); removal = (await removePhotos(root, [made.id])).removalId }, async () => { await restorePhotos(root, removal); if (undo) undo = (await replaceEverywhere(root, photo.id, made.id)).undo }),
          everywhere ? `The new photo is in every slot of ${photo.label}. The old one stays in the library.` : 'The new photo is in the library.')
        return made.id
      },
      alt: async (photo: LibraryAsset, texts: Record<string, string | null>) => {
        const { before } = await saveAlt(root, photo.id, texts)
        done(reversible(`Alt text of ${photo.label}`, () => saveAlt(root, photo.id, before), () => saveAlt(root, photo.id, texts)), `Alt text saved: ${Object.keys(texts).map(t => t.toUpperCase()).join(', ')}.`)
      },
      language: async (photo: LibraryAsset, tag: string) => {
        const before = photo.languageTag
        await setLanguage(root, photo.id, tag)
        done(reversible(`Words of ${photo.label}`, () => setLanguage(root, photo.id, before), () => setLanguage(root, photo.id, tag)), `${photo.label}: ${languageWord(tag)}.`)
      },
      editPhoto: async (photo: LibraryAsset, change: { alt?: string; type?: string }) => {
        const before = { ...(change.alt !== undefined ? { alt: photo.alt } : {}), ...(change.type !== undefined ? { type: photo.type ?? 'ALT' } : {}) }
        await editPhoto(photo.productId, photo.id, change)
        done(reversible(`Change ${photo.label}`, () => editPhoto(photo.productId, photo.id, before), () => editPhoto(photo.productId, photo.id, change)), change.alt !== undefined ? 'The name is saved.' : 'The kind is saved.')
      },
      version: async (photo: LibraryAsset, language: string, file: File) => {
        const made = await store(file)
        if (!made.fresh) throw new Error(`This file is in the library already: ${made.label}. Choose it there.`)
        const answer = await apiSend<unknown>(`/api/products/${encodeURIComponent(root)}/media/library`, 'PATCH', { languages: [{ id: made.id, languageTag: language }], groups: [{ ids: [made.id], join: photo.id }] })
        if (!answer.ok) { await removePhotos(root, [made.id]).catch(() => undefined); throw new Error(answer.message) }
        let removal = ''
        done(reversible(`${languageWord(language)} version of ${photo.label}`, async () => { removal = (await removePhotos(root, [made.id])).removalId }, () => restorePhotos(root, removal)), `The ${languageWord(language)} version of ${photo.label} is there.`)
      },
      leaveVersions: (photo: LibraryAsset) => attempt(async () => { await leaveVersions(root, photo.id); void reload(true); say(`${photo.label} is a photo of its own now. The slots did not change.`) }),
      separate: (copyId: string, label: string) => attempt(async () => { await separate(root, copyId); void reload(true); say(`${label} is a photo of its own again. The slots did not change.`) }),
      same: async (keep: LibraryAsset, drop: LibraryAsset) => {
        let undo = (await markSame(root, keep.id, drop.id)).undo
        done(reversible(`Same photo: ${drop.label} and ${keep.label}`, () => undoSame(root, undo), async () => { undo = (await markSame(root, keep.id, drop.id)).undo }), `${drop.label} and ${keep.label} are one photo now.`)
      },
      versions: async (a: LibraryAsset, b: LibraryAsset, languages: Record<string, string>) => {
        let undo = (await joinVersions(root, [a.id, b.id], languages)).undo
        done(reversible(`Language versions: ${a.label} and ${b.label}`, () => undoVersions(root, undo), async () => { undo = (await joinVersions(root, [a.id, b.id], languages)).undo }), `${a.label} and ${b.label} are one photo in two languages now.`)
      },
      distinct: async (a: LibraryAsset, b: LibraryAsset) => {
        await markDistinct(root, a.id, b.id)
        done(reversible(`Not the same: ${a.label} and ${b.label}`, () => markDistinct(root, a.id, b.id, true), () => markDistinct(root, a.id, b.id)), `${a.label} and ${b.label} are two photos.`)
      },
      toLibrary: (photo: LibraryAsset) => attempt(async () => { const answer = await toNexusLibrary(photo.productId, photo.id); say(answer?.created === false ? 'It is in the library of all products already.' : `${photo.label} is in the library of all products now.`) }),
    }
  }, [read, facts, root, edit, say, refuse, attempt, done, reload])
}
export type PhotoActions = ReturnType<typeof usePhotoActions>
