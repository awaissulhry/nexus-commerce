import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import type * as Esbuild from 'esbuild'
import { describe, expect, it } from 'vitest'
import * as standIn from './node-crypto'

const SRC = join(__dirname, '../..')
const DOMAIN = join(SRC, '../../../packages/factory-domain/src')
// The tests' own runner brings it (vite).
const esbuild = createRequire(createRequire(import.meta.url).resolve('vitest'))('esbuild') as typeof Esbuild
const sources = (at: string) => readdirSync(at, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)).map((path) => join(at, path))

describe('what runs on the server alone', () => {
  it('the stand-in has every name that the shared rules take from node:crypto', () => {
    const taken = new Set(sources(DOMAIN).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/^import \{([^}]*)\} from '(?:node:)?crypto'/gm)].flatMap(([, names]) => names!.split(',').map((one) => one.trim()).filter((one) => one && !one.startsWith('type ')))))
    expect([...taken].filter((name) => !(name in standIn))).toEqual([])
    expect(() => standIn.createHash()).toThrow('on the server alone')
  })
  it('no part of a page in the browser needs it, once what is not used is gone', { timeout: 180_000 }, async () => {
    const parts = sources(SRC).filter((file) => !/\/(?:design|demo|_demo)\//.test(file) && /^'use client'/m.test(readFileSync(file, 'utf8').slice(0, 2_000)))
    expect(parts.length).toBeGreaterThan(1_000)
    const { outputFiles } = await esbuild.build({
      stdin: { contents: parts.map((file, at) => `import * as p${at} from './${relative(SRC, file)}'; globalThis.p${at} = p${at}`).join('\n'), resolveDir: SRC, loader: 'ts' },
      plugins: [
        {
          name: 'server parts',
          setup(build) {
            build.onResolve({ filter: /^(?:node:)?crypto$/ }, () => ({ path: join(__dirname, 'node-crypto.ts') }))
            // Of everything else only our own code is looked at.
            build.onResolve({ filter: /^[^./]/ }, ({ path }) => (path.startsWith('@nexus/factory-domain') ? undefined : { path, external: true }))
          },
        },
      ],
      resolveExtensions: ['.ts', '.tsx', '.json'],
      bundle: true,
      write: false,
      format: 'esm',
      jsx: 'automatic',
      outdir: dirname(SRC),
      loader: { '.css': 'empty', '.woff2': 'empty', '.svg': 'empty', '.png': 'empty' },
      logLevel: 'silent',
    })
    const text = outputFiles[0]!.text
    // `onTheServer("createHash")` stands there only when something uses it.
    expect([...text.matchAll(/onTheServer\("(\w+)"\)/g)].map(([, name]) => name)).toEqual([])
  })
})
