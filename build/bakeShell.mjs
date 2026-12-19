/**
 * Runs after the client and shell builds. It reads the live catalog, published text and journal
 * list, draws the header and the opening of the home and shop pages, and the whole journal,
 * contact and privacy pages, in each language (src/shell.tsx), and writes:
 *   index.html   the home page, with its opening drawn in and its hero photos requested at once
 *   shop.html    the same for /shop (vercel.json routes /shop here)
 *   journal.html, contact.html, privacy.html  the same for /journal, /contact and /privacy
 *   app.html     the plain app for every other page (vercel.json's fallback)
 *   sitemap.xml  every public page, product and journal post, for search engines
 * Each page depends only on its own reads: a page whose data cannot be read is the plain app and
 * works as before, and the other pages are still drawn. Privacy reads nothing of its own.
 */
import { createHash } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'

const SITE = 'https://togurumi.vercel.app'
const LOCALES = ['pt-BR', 'en-US', 'es-ES']
const dist = new URL('../dist/', import.meta.url)
const ssrDir = new URL('./.ssr/', import.meta.url)

const plain = await readFile(new URL('index.html', dist), 'utf8')

// The CDN keeps public reads such as the journal list for a while (s-maxage, then
// stale-while-revalidate), keyed by the whole address. A build started right after a change must
// draw the new text, so every read carries an address the CDN has not seen.
let readCount = 0
const buildId = Date.now().toString(36)
async function getJson(path) {
  const url = new URL(SITE + path)
  url.searchParams.set('fresh', `${buildId}-${readCount++}`)
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  return response.json()
}

// Text inside <script> must not be able to close it.
const safeJson = value => JSON.stringify(value).replace(/</g, '\\u003c')
const attr = value => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

// The AVIF set the page's <picture> offers; browsers without AVIF skip this hint and load the photo itself.
function preload(image, sizes, fallbackWidth, shell) {
  const avif = shell.avifSrcSet(image)
  if (!avif) return `<link rel="preload" as="image" href="${attr(shell.photoProps(image, sizes, fallbackWidth).src)}" fetchpriority="high">`
  return `<link rel="preload" as="image" type="image/avif" imagesrcset="${attr(avif)}" imagesizes="${attr(sizes)}" fetchpriority="high">`
}

// The language the head script picked decides which drawing goes into the page.
const pickShell = '<script>(function () { var root = document.getElementById("root"); document.querySelectorAll("template[data-shell]").forEach(function (t) { if (t.dataset.shell === document.documentElement.lang) root.append(t.content); t.remove() }) })()</script>'

// For pages whose text and journal list can change after a build: the same pick, recording what
// was drawn (src/lib/shellSeed.ts, readShellDrawing). A page the drawing does not fit
// (`skipWhen`, a JS condition), or whose drawing this device found out of date
// (src/lib/shellSeed.ts, markDrawingStale), gets none and loads as the plain app.
function pickDrawing(drawing, skipWhen = 'false') {
  return `<script>(function () { var root = document.getElementById("root"), skip = ${skipWhen}, drawn = false; try { skip = skip || localStorage.getItem(${JSON.stringify('togurumi-stale-drawing:' + drawing.stamp)}) === "1" } catch (e) {} document.querySelectorAll("template[data-shell]").forEach(function (t) { if (!skip && t.dataset.shell === document.documentElement.lang) { root.append(t.content); drawn = true } t.remove() }); if (drawn) window.__togurumiDrawn = ${safeJson(drawing)} })()</script>`
}

// Names one build's drawing of a page: it changes whenever the drawn text or list does.
const stampOf = data => createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 12)

function page(head, body = '') {
  return plain.replace('<!-- shell-head -->', head).replace('<!-- shell-body -->', body)
}

// A drawn page is already readable, so the app downloads once the page has loaded, leaving a
// slow connection to the photo and fonts first. Its links work before then; its buttons wait.
function startAppAfterLoad(html) {
  const app = html.match(/<script type="module" crossorigin src="([^"]+)"><\/script>/)
  if (!app) return html
  const start = `<script>addEventListener("load", function () { var s = document.createElement("script"); s.type = "module"; s.src = ${JSON.stringify(app[1])}; document.body.append(s) })</script>`
  return html.replace(app[0], '').replace(/\s*<link rel="modulepreload"[^>]*>/g, '').replace('</body>', start + '\n  </body>')
}

// Release dates are MM/YY; a sitemap takes YYYY-MM.
function month(date) {
  const match = /^(\d{2})\/(\d{2})$/.exec(date ?? '')
  return match ? `20${match[2]}-${match[1]}` : undefined
}

async function sitemap(products, posts, shell) {
  const entry = (path, lastmod) => `<url><loc>${SITE}${path}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`
  const pages = ['/', '/shop', '/journal', '/contact', '/reembolso', '/privacy'].map(path => entry(path))
  const pieces = products.map(product => entry(`/shop/${shell.slugify(product.name)}`, month(product.releaseDate)))
  const dates = new Map()
  for (const locale of LOCALES) {
    for (const post of posts[locale]) dates.set(post.slug, post.date)
  }
  const journal = [...dates].map(([slug, date]) => entry(`/journal/${encodeURIComponent(slug)}`, date))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages, ...pieces, ...journal].join('\n')}\n</urlset>\n`
}

// Every read is made once and shared. Each page depends only on its own reads: if one of them
// fails, that page is the plain app and the others are drawn as usual.
const reads = new Map()
function read(path) {
  if (!reads.has(path)) {
    const pending = getJson(path)
    pending.catch(() => {})
    reads.set(path, pending)
  }
  return reads.get(path)
}
const perLocale = async load => Object.fromEntries(await Promise.all(LOCALES.map(async locale => [locale, await load(locale)])))
const texts = sections => perLocale(async locale => Object.fromEntries(await Promise.all(sections.map(async section => [section, (await read(`/api/content/${locale}/${section}`)).content]))))
// The public list as the journal page shows it; a list never carries post bodies.
const journalLists = () => perLocale(async locale => ((await read(`/api/public/journal?locale=${locale}`)).posts ?? []).map(({ body: _body, ...post }) => post))
const catalog = async () => (await read('/api/shop/products')).products ?? []

const shellLoad = import(new URL('shell.js', ssrDir).href)
shellLoad.catch(() => {})
const onlyPhoto = ({ name, image }) => ({ name, image })

// Each section's text per language; a language whose read failed has none (never a rejection).
const sectionText = section => perLocale(locale => read(`/api/content/${locale}/${section}`).then(({ content }) => content, () => undefined))
const homeText = sectionText('home')
const shopText = sectionText('shop')
// A page that draws a section needs its text in every language.
async function needed(text, section) {
  const all = await text
  const missing = LOCALES.filter(locale => !all[locale])
  if (missing.length) throw new Error(`/api/content/${missing.join(',')}/${section} could not be read`)
}
// A seed carries only the texts that were read: a text that failed is left out, and the app loads
// it as before, so one failed read never costs another page its drawing or its seed.
async function seedContent(sections) {
  const read = Object.fromEntries(await Promise.all(Object.entries(sections).map(async ([section, text]) => [section, await text])))
  return Object.fromEntries(LOCALES.map(locale => [locale, Object.fromEntries(Object.entries(read).filter(([, text]) => text[locale]).map(([section, text]) => [section, text[locale]]))]))
}

// Home and shop share the catalog: the photos and the shop cover, as before.
async function catalogPhotos() {
  const shell = await shellLoad
  const products = await catalog()
  // The same cover rule as the shop page.
  const cover = products.find(product => product.image && product.stock > 0)
  return { pieces: shell.pickHeroPieces(products).map(onlyPhoto), cover: cover && onlyPhoto(cover) }
}
const photos = catalogPhotos()
photos.catch(() => {})

// The seed home, shop and the plain app carry: the catalog's photos and the home and shop text.
// Home needs its own text and shop its own; the other text is added when it was read.
async function homeAndShop(needs = []) {
  const known = await photos
  await Promise.all(needs.map(section => needed(section === 'home' ? homeText : shopText, section)))
  return { ...known, content: await seedContent({ home: homeText, shop: shopText }) }
}
const base = homeAndShop()
base.catch(() => {})
// Another page carries home and shop's seed when the catalog could be read, so the app can open
// them at once from there too, plus what it draws itself.
async function seedWith(extra = {}, posts) {
  const known = await base.catch(() => ({ pieces: [], cover: undefined, content: {} }))
  const content = Object.fromEntries(LOCALES.map(locale => [locale, { ...known.content[locale], ...extra[locale] }]))
  return { pieces: known.pieces, cover: known.cover, content, ...(posts ? { posts } : {}) }
}

const seedScript = seed => `<script>window.__togurumiSeed = ${safeJson(seed)}</script>`
const preconnect = '<link rel="preconnect" href="https://ik.imagekit.io">'
async function templates(name, seed) {
  const shell = await shellLoad
  globalThis.__togurumiSeed = seed
  return LOCALES.map(locale => `<template data-shell="${locale}">${shell.renderShell(name, locale)}</template>`).join('')
}
async function drawing(name, seed, sections, skipWhen) {
  const record = { sections, posts: Boolean(seed.posts) }
  const stamp = stampOf({ name, record, content: LOCALES.map(locale => sections.map(section => seed.content[locale][section])), posts: seed.posts ?? null })
  return (await templates(name, seed)) + pickDrawing({ stamp, ...record }, skipWhen)
}

const pages = {
  'index.html': async () => {
    const shell = await shellLoad
    const seed = await homeAndShop(['home'])
    const heroHints = seed.pieces.slice(shell.LCP_TILE, shell.LCP_TILE + 1).map(piece => preload(piece.image, shell.HERO_PHOTO_SIZES, 720, shell))
    return startAppAfterLoad(page([preconnect, ...heroHints, seedScript(seed)].join('\n    '), (await templates('home', seed)) + pickShell))
  },
  'shop.html': async () => {
    const shell = await shellLoad
    const seed = await homeAndShop(['shop'])
    const coverHints = seed.cover ? [preload(seed.cover.image, shell.SHOP_COVER_SIZES, 960, shell)] : []
    return startAppAfterLoad(page([preconnect, ...coverHints, seedScript(seed)].join('\n    '), (await templates('shop', seed)) + pickShell))
  },
  // The drawing is the unfiltered list, so a list filtered by author loads as the plain app.
  'journal.html': async () => {
    const seed = await seedWith(await texts(['journal']), await journalLists())
    return startAppAfterLoad(page([preconnect, seedScript(seed)].join('\n    '), await drawing('journal', seed, ['journal'], 'new URLSearchParams(location.search).has("author")')))
  },
  'contact.html': async () => {
    const seed = await seedWith(await texts(['about', 'contact']))
    return startAppAfterLoad(page([preconnect, seedScript(seed)].join('\n    '), await drawing('contact', seed, ['about', 'contact'])))
  },
  // Reads nothing of its own: drawn whenever the shell itself was built.
  'privacy.html': async () => {
    const seed = await seedWith()
    return startAppAfterLoad(page([preconnect, seedScript(seed)].join('\n    '), (await templates('privacy', seed)) + pickShell))
  },
  'app.html': async () => page([preconnect, seedScript(await base)].join('\n    ')),
}

try {
  const drawn = []
  // One page at a time: drawing a page sets the seed the shell reads.
  for (const [name, build] of Object.entries(pages)) {
    try {
      await writeFile(new URL(name, dist), await build())
      drawn.push(name)
    } catch (error) {
      console.warn(`shell: ${name} skipped, it loads as the plain app:`, error instanceof Error ? error.message : error)
      await writeFile(new URL(name, dist), page(''))
    }
  }
  try {
    const shell = await shellLoad
    await writeFile(new URL('sitemap.xml', dist), await sitemap(await catalog(), await journalLists(), shell))
    drawn.push('sitemap.xml')
  } catch (error) {
    console.warn('shell: sitemap.xml skipped:', error instanceof Error ? error.message : error)
  }
  console.log(`shell: ${drawn.join(', ')} written for ${LOCALES.length} languages`)
} finally {
  await rm(ssrDir, { recursive: true, force: true })
}
