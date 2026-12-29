#!/usr/bin/env node
/**
 * check-paper-pictures — RULE: a picture goes into a PDF by one door.
 *
 * A picture is opened before it is painted, so a paper is made also when one of its pictures cannot be read (apps/factory-api/src/platform/branding/pictures.ts: `pictureForPdf`,
 * `picturesForPdf`, `printablePicture`). A file of the server that paints one (`.image(…)`, `.openImage(…)`) takes it from there.
 * PAINTS_ITS_OWN names the files whose picture this server made itself.
 *
 * Run: node scripts/factory/check-paper-pictures.mjs [root]. Exit 1 on any violation, listed as file:line.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url))
const API = join(ROOT, 'apps/factory-api/src')
/** The logos of the box labels are drawn anew, in black and white, before they come here (./shipping-marks-logos.ts). */
const PAINTS_ITS_OWN = new Set(['apps/factory-api/src/platform/print/layouts/shipping-marks.ts'])
const DOOR = /import\s*\{[^}]*\b(?:pictureForPdf|picturesForPdf|printablePicture)\b[^}]*\}\s*from\s*'[^']*\/branding\/pictures'/
const PAINTS = /\.(?:image|openImage)\s*\(|\bopenImage\s*\(/

function* files(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'generated') yield* files(join(dir, entry.name))
    } else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) yield join(dir, entry.name)
  }
}

const violations = []
let painters = 0
for (const file of files(API)) {
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n').flatMap((line, index) => (PAINTS.test(line.replace(/^\s*(?:\*|\/\/|\/\*).*$/, '').replace(/\s\/\/ .*$/, '')) ? [index + 1] : []))
  if (lines.length === 0) continue
  painters += 1
  const name = relative(ROOT, file).split(sep).join('/')
  if (!PAINTS_ITS_OWN.has(name) && !DOOR.test(text)) violations.push(...lines.map((line) => `${name}:${line}`))
}
if (violations.length > 0) {
  console.error(`A picture is painted into a PDF that was not opened first (take it from platform/branding/pictures, pictureForPdf):\n${violations.map((at) => `  ${at}`).join('\n')}`)
  process.exit(1)
}
console.log(`every picture on a paper was opened first (${painters} files paint one)`)
