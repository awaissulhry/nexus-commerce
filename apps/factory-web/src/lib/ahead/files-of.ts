import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { programListsOf } from '../i18n/page-lists'
import { wordsVersion } from '../i18n/word-version'

/** The first page behind each sign-in: its route file under src/app, an address of it, and the word lists its server's side reads (those its programs read are
 * known from the address, i18n/page-lists.ts). One that is missing here comes with its page. The office finds in both of its languages. */
export const BEHIND = {
  office: { page: '(office)/w/[company]/home/today', address: '/w/-/home/today', words: ['today', 'home', 'home-to-invoice', 'search', 'en/find', 'it/find'] },
  portal: { page: '(portal)/p/[party]', address: '/p/-', words: ['portal'] },
} as const

/** The entries of a page that show only when something is wrong: not fetched ahead. */
const TROUBLE = /\/(?:error|not-found|global-error)$/

/** The programs and styles that a page of this build brings, from the list Next keeps beside the page. Exported for its test. */
export function filesIn(manifest: string): readonly string[] {
  const at = /^globalThis\.__RSC_MANIFEST\[[^\]]+(?:\][^\]=]*)*\] = /m.exec(manifest)
  if (!at) return []
  const { entryJSFiles = {}, entryCSSFiles = {} } = JSON.parse(manifest.slice(at.index + at[0].length).replace(/;\s*$/, '')) as {
    entryJSFiles?: Record<string, readonly string[]>
    entryCSSFiles?: Record<string, readonly { readonly path: string }[]>
  }
  const styles = Object.entries(entryCSSFiles).flatMap(([entry, files]) => (TROUBLE.test(entry) ? [] : files.map(({ path }) => path)))
  const programs = Object.entries(entryJSFiles).flatMap(([entry, files]) => (TROUBLE.test(entry) ? [] : files))
  return [...new Set([...programs, ...styles])].map((path) => `/_next/${path}`)
}

const known = new Map<string, Promise<readonly string[]>>()
/** The files of a page of this build, by its route file under src/app. */
function filesOf(page: string): Promise<readonly string[]> {
  if (process.env.NODE_ENV !== 'production') return Promise.resolve([])
  let files = known.get(page)
  if (!files) known.set(page, (files = readFile(join(process.cwd(), process.env.FACTORY_WEB_DIST_DIR || '.next', 'server/app', page, 'page_client-reference-manifest.js'), 'utf8').then(filesIn).catch(() => [])))
  return files
}

/** The programs that the page `next` brings and the page `here` has not: a page that always leads on to another names them beside its own. */
export async function programsOnlyOf(next: string, here: string): Promise<readonly string[]> {
  const own = new Set(await filesOf(here))
  return own.size === 0 ? [] : (await filesOf(next)).filter((file) => file.endsWith('.js') && !own.has(file))
}

/**
 * What the first page behind a sign-in needs: its styles and programs and its words. Nothing under `next dev`, and nothing when Next keeps its list in
 * another way: then the page brings them itself, as every page does.
 */
export async function filesBehind(door: keyof typeof BEHIND, language: string): Promise<readonly string[]> {
  const words = [...new Set([...BEHIND[door].words, ...programListsOf(BEHIND[door].address)])].map((list) => `/words/${wordsVersion()}/${list.includes('/') ? list : `${language}/${list}`}.json`)
  const programs = await filesOf(BEHIND[door].page)
  return programs.length === 0 ? [] : [...programs, ...words]
}
