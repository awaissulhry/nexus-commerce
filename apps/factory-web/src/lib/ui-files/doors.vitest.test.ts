import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import type * as Esbuild from 'esbuild'
import { describe, expect, it } from 'vitest'
import { UI_FILE, uiFiles } from './ui-files-build'

const SRC = join(__dirname, '../..')
const UI = join(SRC, '../../../packages/ui/src')
// The tests' own runner brings it (vite).
const esbuild = createRequire(createRequire(import.meta.url).resolve('vitest'))('esbuild') as typeof Esbuild

/** The first page of each door: what a new person waits for on a slow line. */
const DOORS = {
  'the office’s sign-in': ['app/(auth)/_auth/OfficeAuth.tsx'],
  'the office’s Today': ['shell/office/OfficeShell.tsx', 'areas/home/today/Today.tsx'],
  'the floor': ['floor/FloorApp.tsx', 'floor/basket/home/FloorStart.tsx', 'floor/sign-in/SignIn.tsx'],
  'the portal’s sign-in': ['portal/signin/PortalSignIn.tsx'],
  'the portal’s Home': ['portal/shell/PortalShell.tsx', 'app/(portal)/p/[party]/page.tsx'],
  'a customer’s order, from a mail': ['portal/shell/PortalShell.tsx', 'portal/customer/orders/OrderPage.tsx'],
  'a worker’s basket, from a scan': ['floor/FloorApp.tsx', 'floor/basket/page/BasketPage.tsx'],
}
/** Large programs that a door never needs at once: a page with a table or a chart brings them. */
const NOT_AT_ONCE = ['ag-grid-community', 'ag-grid-enterprise', 'ag-grid-react', 'recharts', 'pdfjs-dist']

/** As the build does it (next.config.ts, modularizeImports): each name from its own file. */
const lists = Object.entries(uiFiles(UI)).map(([list, { transform }]) => [list, Object.entries(transform).map(([names, file]) => [new RegExp(names), join(UI, file.slice(UI_FILE.length + 1))] as const)] as const)
function direct(text: string): string {
  return text.replace(/^(import|export) (type )?\{([^}]*)\} from '([^']+)'/gm, (all, word: string, type: string | undefined, given: string, from: string) => {
    const list = lists.find(([name]) => name === from)?.[1]
    if (!list) return all
    if (type) return ''
    const names = given.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').split(',').map((one) => one.trim()).filter((one) => one && !one.startsWith('type '))
    return names.map((one) => `${word} { ${one} } from '${list.find(([is]) => is.test(one.split(/\s+as\s+/)[0]!))![1]}'`).join(';')
  })
}

/** The way from a door to a program, by the imports that are read at once. */
function wayTo(inputs: Esbuild.Metafile['inputs'], program: string): string[] | null {
  const before = new Map<string, string | null>([['<stdin>', null]])
  for (const at of before.keys())
    for (const { path, kind, external } of inputs[at]?.imports ?? []) {
      if (kind === 'dynamic-import') continue
      if (external ? path === program || path.startsWith(`${program}/`) : false) {
        const way = [program]
        for (let step: string | null = at; step && step !== '<stdin>'; step = before.get(step)!) way.unshift(relative(SRC, join(process.cwd(), step)))
        return way
      }
      if (!external && !before.has(path)) before.set(path, at)
    }
  return null
}

describe('the first page of a door', () => {
  for (const [door, parts] of Object.entries(DOORS))
    it(`${door} brings no table, no chart and no PDF program`, { timeout: 60_000 }, async () => {
      const { metafile } = await esbuild.build({
        stdin: { contents: parts.map((part) => `export * from './${part}'`).join('\n'), resolveDir: SRC, loader: 'ts' },
        plugins: [
          {
            name: 'direct',
            setup(build) {
              build.onLoad({ filter: /\/(?:factory-web|packages\/ui)\/src\/.*\.tsx?$/ }, ({ path }) => ({ contents: direct(readFileSync(path, 'utf8')), loader: path.endsWith('x') ? 'tsx' : 'ts' }))
              // Of everything else only our own code is looked at.
              build.onResolve({ filter: /^[^./]/ }, ({ path }) => (/^@nexus\/(?:factory-domain|ui)\//.test(path) ? undefined : { path, external: true }))
            },
          },
        ],
        resolveExtensions: ['.ts', '.tsx', '.json'],
        bundle: true,
        write: false,
        metafile: true,
        format: 'esm',
        jsx: 'automatic',
        outdir: dirname(SRC),
        loader: { '.css': 'empty', '.woff2': 'empty', '.svg': 'empty', '.png': 'empty' },
        logLevel: 'silent',
      })
      expect(Object.keys(metafile.inputs).length).toBeGreaterThan(20)
      // Each way names the import to change: a part from its own file, or `lazy(() => import(…))`.
      expect(NOT_AT_ONCE.flatMap((program) => wayTo(metafile.inputs, program)?.join(' → ') ?? [])).toEqual([])
    })
})
