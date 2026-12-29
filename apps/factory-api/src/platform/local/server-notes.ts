import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { BackupNote } from '@nexus/factory-domain/integration-health/backup'
import { UPDATE_TROUBLES, type UpdateNote } from '@nexus/factory-domain/integration-health/server-update'
import { readFactoryVariables } from '../../env'
import { isOwnServer } from './own-server'

/**
 * The notes that the server's own scripts leave beside the app's files (FACTORY_LOCAL_FILES_DIR): `backup/last.json` after each night's copy
 * (infra/factory/server/backup.sh), `auto/last.json` at each look for a finished build (auto.sh). Read on an own server only: elsewhere a provider does both.
 * No note, or one that cannot be read, is null: the page then says that it knows of none, and nobody is rung (an older script leaves none).
 */
const time = z.iso.datetime().transform((text) => new Date(text))
const count = z.number().int().min(0)
const build = z.string().regex(/^sha-[0-9a-f]{10}$/).transform((tag) => tag.slice(4))

const BACKUP = z.object({ version: z.literal(1), setUpAt: time, finishedAt: time.nullable(), bytes: count.nullable(), copies: count, copiesDone: count, copiedAt: time.nullable(), checkedAt: time.nullable(), damaged: z.boolean() })
const UPDATE = z.object({
  version: z.literal(1),
  lookedAt: time,
  on: z.boolean(),
  build: build.nullable(),
  runsSince: time.nullable(),
  trouble: z.object({ code: z.enum(UPDATE_TROUBLES), build: build.nullable(), since: time, free: count.nullable(), need: count.nullable() }).nullable(),
})

export const BACKUP_NOTE = join('backup', 'last.json')
export const UPDATE_NOTE = join('auto', 'last.json')

let folder: string | null | undefined

/** Tests: where the notes lie (undefined goes back to the process's own). */
export function useNotesFolder(value: string | undefined): void {
  folder = value
}

async function readNote<T>(name: string, schema: z.ZodType<T>): Promise<T | null> {
  if (!isOwnServer()) return null
  if (folder === undefined) folder = readFactoryVariables().FACTORY_LOCAL_FILES_DIR ?? null
  if (!folder) return null
  try {
    return schema.parse(JSON.parse(await readFile(join(folder, name), 'utf8')))
  } catch {
    return null
  }
}

export const readBackupNote = (): Promise<BackupNote | null> => readNote(BACKUP_NOTE, BACKUP)
export const readUpdateNote = (): Promise<UpdateNote | null> => readNote(UPDATE_NOTE, UPDATE)
