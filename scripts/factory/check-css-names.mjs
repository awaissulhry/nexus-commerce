#!/usr/bin/env node
/**
 * check-css-names — RULE: a style asks only for a name that somebody defines.
 *
 * `color: var(--nds-text-secondary)`, and there is no such name: no error, no warning, and the whole line is void. A frame of the focus is not drawn at
 * all, a line between two rows is missing, an edge is black in place of red, thin letters stay thick. It is found only by a person who knows how it
 * should look.
 *
 * Asked: every `var(--name)` without a second value, in the stylesheets of apps/factory-web and packages/ui and in the texts of their parts
 * (`style={{ color: 'var(--nds-…)' }}`). With a second value (`var(--a, var(--b))`) the last one is asked.
 * Defined: `--name:` in a stylesheet, and a name that a part gives itself: `style={{ '--name': … }}`, `setProperty('--name', …)`, `variable: '--name'`.
 * Free: `--ag-…`, the names of the grid library.
 * Not seen: a name that a part builds from pieces (`--fw-t-${kind}`: name it once in full), and one that is defined, but for another part only.
 *
 * To repair: take the name that exists (packages/ui/src/styles/tokens.css). A name of the design system that is missing THERE is said to its owner.
 *
 * Run: node scripts/factory/check-css-names.mjs [root]. Exit 1 on any fault.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url))
const walk = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(ROOT, join(dir, entry.name)).split(sep).join('/')]))
const files = ['apps/factory-web/src', 'packages/ui/src'].flatMap((dir) => walk(join(ROOT, dir))).filter((file) => /\.(css|tsx?)$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file))

const defined = new Set()
const asked = [] // [file, line, name]
/** `var(--a)` asks for --a; `var(--a, x)` for nothing (what stands after the comma is read by itself). */
const read = (file, text, lineOf) => {
  for (const { 1: name, index } of text.matchAll(/var\(\s*(--[a-zA-Z][\w-]*)\s*\)/g)) if (!name.startsWith('--ag-')) asked.push([file, lineOf(index), name])
}
for (const file of files) {
  const source = readFileSync(join(ROOT, file), 'utf8')
  if (!source.includes('--')) continue
  if (file.endsWith('.css')) {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    for (const [, name] of text.matchAll(/(?<![\w-])(--[a-zA-Z][\w-]*)\s*:/g)) defined.add(name)
    for (const [, name] of text.matchAll(/@property\s+(--[a-zA-Z][\w-]*)/g)) defined.add(name)
    read(file, text, (index) => text.slice(0, index).split('\n').length)
    continue
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      const start = node.getStart(tree)
      if (/^--[a-zA-Z][\w-]*$/.test(node.text)) defined.add(node.text)
      // A stylesheet written in a part (a paper that prints): its own names.
      for (const [, name] of node.text.matchAll(/(?<![\w-])(--[a-zA-Z][\w-]*)\s*:/g)) defined.add(name)
      read(file, node.text, () => tree.getLineAndCharacterOfPosition(start).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
}

const faults = asked.filter(([, , name]) => !defined.has(name))
if (faults.length === 0) console.log(`check-css-names: ok (${defined.size} names defined, asked for ${asked.length} times)`)
else {
  console.error(`check-css-names: ${faults.length} line(s) ask for a name that nobody defines: the whole line does nothing\n`)
  for (const [file, line, name] of faults) console.error(`  ${file}:${line}  ${name}`)
  console.error('\nTake the name that exists (packages/ui/src/styles/tokens.css). See the head of this file.')
  process.exitCode = 1
}
