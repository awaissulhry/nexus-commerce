import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { BackupNote } from '@nexus/factory-domain/integration-health/backup'
import { readFactoryVariables } from '../../env'
import { isOwnServer } from './own-server'

/**
 * The note that the server's own backup script leaves beside the app's files after each night (infra/factory/server/backup.sh: `backup/last.json` in
 * FACTORY_LOCAL_FILES_DIR). Read on an own server only: elsewhere a provider keeps the copies. No note, or one that cannot be read, is null: the page then
 * says that it knows of none, and nobody is rung (an older script leaves none).
 */
const NOTE = z.object({
  version: z.literal(1),
  setUpAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  bytes: z.number().int().min(0).nullable(),
  copies: z.number().int().min(0),
  copiesDone: z.number().int().min(0),
  copiedAt: z.iso.datetime().nullable(),
})

export const BACKUP_NOTE = join('backup', 'last.json')

let folder: string | null | undefined

/** Tests: where the note lies (undefined goes back to the process's own). */
export function useBackupFolder(value: string | undefined): void {
  folder = value
}

export async function readBackupNote(): Promise<BackupNote | null> {
  if (!isOwnServer()) return null
  if (folder === undefined) folder = readFactoryVariables().FACTORY_LOCAL_FILES_DIR ?? null
  if (!folder) return null
  try {
    const note = NOTE.parse(JSON.parse(await readFile(join(folder, BACKUP_NOTE), 'utf8')))
    const time = (text: string | null) => (text === null ? null : new Date(text))
    return { setUpAt: new Date(note.setUpAt), finishedAt: time(note.finishedAt), bytes: note.bytes, copies: note.copies, copiesDone: note.copiesDone, copiedAt: time(note.copiedAt) }
  } catch {
    return null
  }
}
