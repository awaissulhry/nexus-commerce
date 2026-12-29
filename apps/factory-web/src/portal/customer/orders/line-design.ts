'use client'

import { isUnsure, unsureAbout } from '../../../lib/api/sure'
import { useCallback, useRef } from 'react'
import { useToast } from '@nexus/ui/components'
import type { ApiClient } from '../../../lib/api/client'
import { AsksPassword, refusePassword } from '../../../lib/pdf/opens-here'
import { actRefusalOf } from '../../../lib/record-thread/files-view/use-tile-removal'
import { useUndo } from '../../../lib/undo/use-undo'
import { removePortalFile, type OrderLine } from './api'
import type { AddPlace } from './files-tab'
import { usePageWords } from './page-words'

/**
 * A design on ONE line of the order (its own, whatever its product looks like; the customer reads "product": in the sheet a line has a row for each size,
 * and the design is for all of them): from the line's own menu with one file and nothing to fill in, or from
 * the Files tab's window with a name. It is on the line at once, and the message takes it back. The rules of what a design is are the server's
 * (a PDF, a JPG or a PNG); here they are only said before anything is sent.
 */

/** What the device's chooser offers. */
export const DESIGN_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
const TYPE_OF: Readonly<Record<string, string>> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }

/** The type of a design, by what the device says or else by its name (some say nothing, or a word of their own as "image/jpg"); null: no design. What is really in it: `kindOf`. */
export function designTypeOf(file: { readonly name: string; readonly type: string }): string | null {
  const said = file.type.toLowerCase()
  if (Object.values(TYPE_OF).includes(said)) return said
  return TYPE_OF[/\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? ''] ?? null
}

/** What a file really is, by how it begins: a name can be wrong, and the server compares only what was announced. null: none of the three. */
export async function kindOf(file: Blob): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  const begins = (...bytes: number[]) => bytes.every((byte, at) => head[at] === byte)
  if (begins(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (begins(0xff, 0xd8, 0xff)) return 'image/jpeg'
  // Some programs write a few bytes before it.
  return String.fromCharCode(...head).includes('%PDF-') ? 'application/pdf' : null
}

/** The file's name with the ending of what it really is: "front.pdf" that is a photo goes as "front.jpg", so it opens where its name sends it. */
export function trueName(name: string, type: string): string {
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (TYPE_OF[ending] === type) return name
  const right = type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : 'jpg'
  return `${ending in TYPE_OF ? name.slice(0, -ending.length - 1) : name}.${right}`
}

/** How the customer names the line: its product and colour, as on its rows. */
export const designNameOf = (line: Pick<OrderLine, 'style' | 'colourway' | 'description'> | undefined): string =>
  [line?.style ? line.style.name.trim() || line.style.code : (line?.description?.trim() ?? ''), line?.colourway?.name ?? ''].filter(Boolean).join(' · ')

/** Another line has the very same name (the same product in the same colour, twice): then a list to choose from says their numbers too. */
export const sameDesignName = (lines: readonly Pick<OrderLine, 'id' | 'style' | 'colourway' | 'description'>[], line: Pick<OrderLine, 'id' | 'style' | 'colourway' | 'description'>): boolean =>
  lines.some((other) => other.id !== line.id && designNameOf(other) === designNameOf(line))

/** Why a design is not on the line: a key of `filesTab.design.*`, or the server's own sentence. */
export type DesignRefusal = { readonly key: 'type' | 'password' | 'again' | 'unsure' | 'going' | 'bad' | 'no' } | { readonly words: string }
/** `held`: it arrived, and the virus check still looks at it. */
export type DesignOutcome = { readonly state: 'on' | 'held'; readonly fileId: string | null } | { readonly state: 'no'; readonly why: DesignRefusal }
/** The last answer was lost: `lost` is the file it was about, `else` what the server said the second time, when that was clear. */
export type DesignLost = { readonly state: 'no'; readonly why: { readonly key: 'unsure' }; readonly lost: string | null; readonly else: DesignRefusal | null }

/** Sends a design to its line: checked here first, then by the server. Never throws. */
export async function sendDesign(file: File, lineId: string, add: (file: File, place: AddPlace, name: string) => Promise<{ readonly status: string; readonly id?: string | undefined; readonly held?: boolean | undefined }>, name = file.name): Promise<DesignOutcome | DesignLost> {
  const type = designTypeOf(file) === null ? null : await kindOf(file)
  if (type === null) return { state: 'no', why: { key: 'type' } }
  try {
    const typed = file.type === type ? file : new File([file], trueName(file.name, type), { type })
    await refusePassword(typed)
    const done = await add(typed, { group: 'LINES', lineId, mockup: true }, trueName(name, type))
    if (done.status !== 'AVAILABLE' && done.held === false) return { state: 'no', why: { key: 'bad' } }
    return { state: done.status === 'AVAILABLE' ? 'on' : 'held', fileId: done.id ?? null }
  } catch (error) {
    if (error instanceof AsksPassword) return { state: 'no', why: { key: 'password' } }
    const refusal = actRefusalOf(error)
    const why: DesignRefusal = refusal.why === 'words' ? { words: refusal.words } : { key: refusal.why === 'again' ? 'again' : 'no' }
    return isUnsure(error) ? { state: 'no', why: { key: 'unsure' }, lost: unsureAbout(error), else: refusal.why === 'again' ? null : why } : { state: 'no', why }
  }
}

/** What became of a design whose answer was lost, by the design that is on the line now (`there` null: that could not be read). */
export function foundOf(sent: DesignLost, there: { readonly fileId: string | null } | null): DesignOutcome {
  if (there?.fileId && (sent.lost === null || sent.lost === there.fileId)) return { state: 'on', fileId: there.fileId }
  // The line is read and it is not there: what the server said is the reason, if it said one.
  return { state: 'no', why: there && sent.else ? sent.else : sent.why }
}

/** The device's chooser for ONE design, opened by a press; null: closed without a file. */
export function chooseDesign(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = DESIGN_ACCEPT
    // In the page while the person chooses: a field of its own, outside it, can be thrown away by the browser before the file is there.
    input.hidden = true
    const done = (file: File | null) => {
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => done(null), { once: true })
    document.body.append(input)
    input.click()
  })
}

/**
 * "The design is on Race suit · Red · Undo": what the pages say when a design is on its line. Undo takes the file off the line again (it stays under
 * "Removed", as every file that is taken away). `held`: it is not shown to anybody yet, so there is nothing to take back: it says when it shows.
 */
export function useDesignSaid(input: { readonly api: ApiClient; readonly lines: readonly Pick<OrderLine, 'id' | 'style' | 'colourway' | 'description'>[]; readonly reload: () => unknown }) {
  const t = usePageWords()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const latest = useRef({ ...input, t })
  latest.current = { ...input, t }
  return useCallback(
    async (lineId: string, outcome: Extract<DesignOutcome, { readonly state: 'on' | 'held' }>): Promise<void> => {
      const { t: say, lines } = latest.current
      const name = designNameOf(lines.find((line) => line.id === lineId))
      const { fileId } = outcome
      const read = latest.current.reload()
      if (outcome.state === 'held' || fileId === null) toast(say(`filesTab.design.${outcome.state}`, { name }), 'success', { duration: 8000 })
      else
        doneWithUndo({
          message: say('filesTab.design.on', { name }),
          undone: say('filesTab.design.off', { name }),
          undo: async (key) => void (await removePortalFile(latest.current.api, fileId, key)),
          onAnswer: () => void latest.current.reload(),
        })
      // Said at once; the line is free for another press when the order says what is on it.
      await read
    },
    [doneWithUndo, toast],
  )
}
