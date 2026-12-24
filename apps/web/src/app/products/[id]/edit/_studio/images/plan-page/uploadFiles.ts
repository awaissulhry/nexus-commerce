/**
 * The files a person drops or chooses for "Upload photos" (Images, 2026-12-24), pure so it is tested without a browser: which
 * ones go, and what is said about the ones that do not. Before, a video or a PDF between photos fell out without a word.
 */
export const UPLOADS_AT_ONCE = 4
const MAX_MB = 50

export function sortFiles<F extends { name: string; type: string; size: number }>(files: readonly F[]): { take: F[]; left: string[] } {
  const take: F[] = [], left: string[] = []
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (file.type.startsWith('video/')) left.push(`${file.name} is a video. Add it under Edit library, Videos.`)
    else if (/^(heic|heif)$/.test(extension)) left.push(`${file.name} is an iPhone photo (HEIC). No channel takes it. Save it as JPG first.`)
    else if (!file.type.startsWith('image/') || extension === 'svg') left.push(`${file.name} is not a photo (use JPG, PNG or WebP).`)
    else if (file.size > MAX_MB * 1024 * 1024) left.push(`${file.name} is ${Math.round(file.size / 1024 / 1024)} MB. Nexus takes photos up to ${MAX_MB} MB.`)
    else take.push(file)
  }
  return { take, left }
}

/** Runs jobs a few at a time, in the order they came; one that fails does not hold back the others. */
export function pool(atOnce: number) {
  const waiting: Array<() => Promise<void>> = []
  let running = 0
  const next = () => { while (running < atOnce && waiting.length) { const job = waiting.shift()!; running++; void job().catch(() => undefined).finally(() => { running--; next() }) } }
  return { add<T>(work: () => Promise<T>): Promise<T> { return new Promise<T>((resolve, reject) => { waiting.push(() => work().then(resolve, reject)); next() }) } }
}
