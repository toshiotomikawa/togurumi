import type { JournalPost } from './journal'
import type { ShopProduct } from './shop'

export type ShellPiece = Pick<ShopProduct, 'name' | 'image'>

/**
 * What the build saw when it drew a page into the HTML: the hero photos, the shop cover, the
 * published text per locale and section and, on the journal, the public post list per locale.
 * The app starts from it, so its first render matches what is already on screen, and replaces
 * it once the live data arrives.
 */
export type ShellSeed = {
  pieces: ShellPiece[]
  cover?: ShellPiece
  content: Partial<Record<string, Record<string, Record<string, string>>>>
  posts?: Partial<Record<string, JournalPost[]>>
}

export function readShellSeed(): ShellSeed | undefined {
  return (globalThis as { __togurumiSeed?: ShellSeed }).__togurumiSeed
}

/**
 * What the build drew into this page beyond home and shop: the sections and whether the journal
 * list. The page's own script records it only when it put the drawing on screen.
 */
export type ShellDrawing = { stamp: string; sections: string[]; posts: boolean }

export function readShellDrawing(): ShellDrawing | undefined {
  return (globalThis as { __togurumiDrawn?: ShellDrawing }).__togurumiDrawn
}

/** The published text of a section exactly as this page's drawing shows it, if it was drawn. */
export function drawnContent(section: string, locale: string): Record<string, string> | undefined {
  return readShellDrawing()?.sections.includes(section) ? readShellSeed()?.content[locale]?.[section] : undefined
}

/** The public journal list exactly as this page's drawing shows it, if it was drawn. */
export function drawnPosts(locale: string): JournalPost[] | undefined {
  return readShellDrawing()?.posts ? readShellSeed()?.posts?.[locale] : undefined
}

// Must match the key the page script in build/bakeShell.mjs reads.
export const STALE_DRAWING_PREFIX = 'togurumi-stale-drawing:'

/**
 * The live text differs from what this page's drawing shows. A visitor keeps reading the drawing,
 * and on later visits this device skips it and loads the plain app with the live copy it saved,
 * until a new build draws the page again (a new stamp).
 */
export function markDrawingStale() {
  const drawing = readShellDrawing()
  if (!drawing) return
  try {
    localStorage.setItem(STALE_DRAWING_PREFIX + drawing.stamp, '1')
  } catch {
    // Without storage the next visit shows the drawing and the live text again, as on this one.
  }
}

/** Same JSON data, whatever the order of object keys. */
export function sameData(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
    return value
  }
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}
