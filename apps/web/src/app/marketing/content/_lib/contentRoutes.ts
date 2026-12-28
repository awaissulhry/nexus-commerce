/**
 * Content — the ONE route table of the area: Library, A+ content, Brand Story, Brand kit. The tabs of the band, the menu panel,
 * the page titles and the Cmd+K commands all come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px row).
 * Framework-free: Node tests import it. The addresses of the pages that were here before lead in from `contentMoves.cjs`.
 */
import { BookOpen, Images, LayoutTemplate, Palette } from 'lucide-react'
import { areaTable, type AreaDef } from '../../../fulfillment/_area/areaRoutes'

export const CONTENT_ROOT = '/marketing/content'
export type ContentPageId = 'library' | 'aplus' | 'story' | 'kit'

export const CONTENT_AREA: AreaDef<ContentPageId, 'pages'> = {
  key: 'content',
  root: CONTENT_ROOT,
  title: 'Content',
  subtitle: 'Photos and files, A+ content, Brand Story and the brand kit',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'library', label: 'Library', path: CONTENT_ROOT, group: 'pages', icon: Images, frame: 'sheet', permission: 'assets.manage', live: true, exact: true,
      palette: { label: 'Go to Content (library of photos, videos and files)', chord: 'g m', keywords: 'dam digital asset management content hub library photos foto immagini video files folders tags alt text' },
      morePalette: [
        { id: 'versions', label: 'Content: make a version of a photo (white square, story, logo)', query: { problem: 'small' }, keywords: 'image template recipe watermark logo white square crop banner' },
        { id: 'storage', label: 'Content: storage (what takes the space)', query: { show: 'storage' }, keywords: 'storage analytics quota usage orphan unused files' },
        { id: 'bin', label: 'Content: bin (deleted files)', query: { folder: 'bin' }, keywords: 'bin deleted trash restore cestino' },
      ],
    },
    {
      id: 'aplus', label: 'A+ content', path: `${CONTENT_ROOT}/aplus`, group: 'pages', icon: LayoutTemplate, frame: 'sheet', permission: 'aplus.manage', live: true,
      palette: { label: 'Go to A+ content (Amazon)', keywords: 'a+ aplus a-plus amazon premium module builder translate marketplace' },
    },
    {
      id: 'story', label: 'Brand Story', path: `${CONTENT_ROOT}/brand-story`, group: 'pages', icon: BookOpen, frame: 'sheet', permission: 'brand.manage', live: true,
      palette: { label: 'Go to Brand Story (Amazon)', keywords: 'brand story amazon storefront carousel' },
    },
    {
      id: 'kit', label: 'Brand kit', path: `${CONTENT_ROOT}/brand-kit`, group: 'pages', icon: Palette, frame: 'sheet', permission: 'brand.manage', live: true,
      palette: { label: 'Go to Brand kit (voice, words, logos, colours, fonts)', keywords: 'brand kit guidelines colors palette fonts logos watermarks voice words avoid brand brain' },
    },
  ],
}

const TABLE = areaTable(CONTENT_AREA)
export const contentHref = TABLE.href
export const contentCommands = TABLE.commands
