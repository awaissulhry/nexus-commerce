#!/usr/bin/env node
/**
 * The data pack's FLOOR files (S5; design/data-like-prototype-2026-12-02/BUILD-BRIEF.md § 1, step 2): generated ONCE and committed —
 * seed-proto/files/s5/… + seed-proto/files/manifest-s5.json ({ key, path, originalName, contentType, sizeBytes, sha256, px }).
 *
 *   floor-photo:B-0405   the floor's Photo-button picture of basket B-0405 (order 0104, "Suit · No. 19", Working at Patch & print (P stage index 2; core.js:224
 *                        bk('B-0405' …), the floor's photo of P fplus.js:212 fphoto) — a made-up picture of a suit panel, NO face, and the
 *                        words "made-up test data" on it (the brief's rule 8).
 *
 * The floor's VOICE note is not made here: its bytes are S1's `voice:0104-petra` (seed-proto/files/manifest-s1.json; agreed with S1,
 * 2026-12-02), and 40-floor.ts writes its own file row on the work order.
 *
 * Run: node packages/factory-db/scripts/proto-files/s5.mjs   (from the repo root; writes the two paths above, prints the manifest)
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = join(HERE, '../../seed-proto/files')
const W = 1200
const H = 900

/** A suit panel on a cutting table: shapes only, no person; the words say it is made-up test data. */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#d9d4cc"/>
  <rect x="60" y="60" width="${W - 120}" height="${H - 120}" rx="18" fill="#bfb6a8"/>
  <path d="M330 170 L870 170 L930 330 L860 760 L340 760 L270 330 Z" fill="#b91c1c" stroke="#111827" stroke-width="10"/>
  <path d="M430 170 L600 320 L770 170" fill="none" stroke="#111827" stroke-width="10"/>
  <rect x="455" y="420" width="290" height="150" rx="12" fill="#f8fafc" stroke="#111827" stroke-width="6"/>
  <text x="600" y="512" font-family="Helvetica, Arial, sans-serif" font-size="64" font-weight="700" fill="#111827" text-anchor="middle">LOGO</text>
  <g stroke="#f8fafc" stroke-width="6" stroke-dasharray="18 14"><path d="M340 760 L300 330"/><path d="M860 760 L900 330"/></g>
  <rect x="60" y="${H - 150}" width="${W - 120}" height="90" fill="#111827" opacity="0.82"/>
  <text x="${W / 2}" y="${H - 92}" font-family="Helvetica, Arial, sans-serif" font-size="40" font-weight="700" fill="#f8fafc" text-anchor="middle">TEST · made-up test data · basket B-0405 · Patch &amp; print</text>
</svg>`

const rows = []
async function put(key, path, originalName, contentType, bytes, extra) {
  const full = join(OUT, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, bytes)
  rows.push({ key, path, originalName, contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...extra })
}

const photo = await sharp(Buffer.from(svg)).jpeg({ quality: 82, mozjpeg: false }).withMetadata({}).toBuffer()
await put('floor-photo:B-0405', 's5/floor-photo-B-0405.jpg', 'B-0405-photo.jpg', 'image/jpeg', photo, { px: { width: W, height: H } })

writeFileSync(join(OUT, 'manifest-s5.json'), `${JSON.stringify(rows, null, 2)}\n`)
console.log(JSON.stringify(rows, null, 2))
