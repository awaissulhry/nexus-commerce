/**
 * `tsc`, with file names read letter by letter on every disk.
 *
 * A Mac's disk does not tell `PlainList.tsx` from `plainList.ts`. For `./PlainList` tsc tries `.ts` first, finds the wrong one of the
 * two and reports hundreds of errors that Linux (the checks on GitHub and the image) does not have; so the pre-push check could not
 * pass on a Mac. Where the disk tells them apart this file starts tsc and does nothing else. Where it does not, a file exists only
 * when its folder lists it with exactly these letters: the same answer as on Linux, also for an import with a wrong capital letter.
 */
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

if (ts.sys.useCaseSensitiveFileNames) {
  require('typescript/lib/tsc.js')
} else {
  const lists = new Map()
  const listOf = (dir) => {
    let names = lists.get(dir)
    if (!names) {
      try { names = new Set(fs.readdirSync(dir)) } catch { names = new Set() }
      lists.set(dir, names)
    }
    return names
  }
  const answers = new Map()
  const exact = (file) => {
    const dir = path.dirname(file)
    if (dir === file) return true
    let answer = answers.get(file)
    if (answer === undefined) {
      answer = listOf(dir).has(path.basename(file)) && exact(dir)
      answers.set(file, answer)
    }
    return answer
  }
  const { fileExists, directoryExists } = ts.sys
  ts.sys.useCaseSensitiveFileNames = true
  ts.sys.fileExists = (file) => fileExists(file) && exact(path.resolve(file))
  ts.sys.directoryExists = (dir) => directoryExists(dir) && exact(path.resolve(dir))
  ts.executeCommandLine(ts.sys, () => undefined, process.argv.slice(2))
}
