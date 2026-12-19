import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const LOCALES = ['pt-BR', 'en-US', 'es-ES']
const PAGES = ['index.html', 'shop.html', 'app.html', 'journal.html', 'contact.html', 'privacy.html']

// The built template: the parts bakeShell fills, the app script, and the head that must survive.
const template = `<!doctype html>
<html lang="en"><head>
<title>Togurumi</title>
<meta name="description" content="Built-in description" />
<meta property="og:url" content="https://togurumi.vercel.app/" />
<!-- shell-head -->
<script type="module" crossorigin src="/assets/index-test.js"></script>
<link rel="modulepreload" crossorigin href="/assets/jsx-test.js">
</head><body><div id="root"></div>
<!-- shell-body -->
</body></html>`

// Stands in for the server-rendered bundle: draws the page name, language and the seed it saw.
const shellModule = `
export function renderShell(page, locale) {
  const seed = globalThis.__togurumiSeed
  return '<main data-page="' + page + '" data-locale="' + locale + '">' + JSON.stringify(seed.content[locale]) + '</main>'
}
export const HERO_PHOTO_SIZES = '100vw', SHOP_COVER_SIZES = '100vw', LCP_TILE = 0
export const pickHeroPieces = products => products
export const avifSrcSet = () => ''
export const photoProps = image => ({ src: image })
export const slugify = name => name.toLowerCase()
`

// Answers the build's reads from fixtures, behind a stand-in for the CDN cache: an address it has
// seen before (same path and query) gets the old, cached answer. STUB_FAIL fails matching reads.
const fetchStub = `
import { appendFileSync } from 'node:fs'
const fail = process.env.STUB_FAIL ? new RegExp(process.env.STUB_FAIL) : null
const cached = {
  '/api/public/journal?locale=pt-BR': { posts: [{ id: 'old', slug: 'old-post', locale: 'pt-BR', title: 'Old cached post', date: '2026-01-01', summary: 's', order: 0, author: 'Ana', archived: false }] },
  '/api/content/pt-BR/journal': { content: { title: 'Old cached title' } },
}
globalThis.fetch = async (input) => {
  const url = new URL(String(input))
  appendFileSync(process.env.STUB_LOG, url.pathname + url.search + '\\n')
  if (fail && fail.test(url.pathname + url.search)) throw new TypeError('fetch failed')
  const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  if (cached[url.pathname + url.search]) return json(cached[url.pathname + url.search])
  if (url.pathname === '/api/shop/products') return json({ products: [] })
  const content = url.pathname.match(/^\\/api\\/content\\/([^/]+)\\/([^/]+)$/)
  if (content) return json({ content: { title: 'Published ' + content[2] + ' ' + content[1] } })
  if (url.pathname === '/api/public/journal') {
    const locale = url.searchParams.get('locale')
    return json({ posts: [{ id: 'p.' + locale, slug: 'post-' + locale, locale, title: 'Post ' + locale, date: '2026-06-08', summary: 's', order: 0, author: 'Ana', archived: false }] })
  }
  return new Response('{}', { status: 404 })
}
`

// Runs the bake in a fresh folder. `failing` is a pattern of reads that fail ('.' fails them all).
function bake(failing = '') {
  const root = mkdtempSync(join(tmpdir(), 'bake-shell-'))
  try {
    mkdirSync(join(root, 'build', '.ssr'), { recursive: true })
    mkdirSync(join(root, 'dist'))
    copyFileSync(new URL('./bakeShell.mjs', import.meta.url), join(root, 'build', 'bakeShell.mjs'))
    writeFileSync(join(root, 'build', '.ssr', 'shell.js'), shellModule)
    writeFileSync(join(root, 'dist', 'index.html'), template)
    writeFileSync(join(root, 'stub.mjs'), fetchStub)
    writeFileSync(join(root, 'reads.log'), '')
    // --import takes a URL; a bare Windows path (C:\\...) would be read as a URL scheme.
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'stub.mjs')).href, join(root, 'build', 'bakeShell.mjs')], {
      encoding: 'utf8',
      env: { ...process.env, STUB_FAIL: failing, STUB_LOG: join(root, 'reads.log') },
      timeout: 20_000,
    })
    assert.equal(result.status, 0, result.stderr)
    const files = Object.fromEntries([...PAGES, 'sitemap.xml'].map(name => [name, existsSync(join(root, 'dist', name)) ? readFileSync(join(root, 'dist', name), 'utf8') : '']))
    const reads = readFileSync(join(root, 'reads.log'), 'utf8').trim().split('\n')
    return { files, reads, log: result.stdout + result.stderr }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const plain = template.replace('<!-- shell-head -->', '').replace('<!-- shell-body -->', '')
const isDrawn = (html: string) => html.includes('<template data-shell=')

function seedOf(html: string) {
  const match = html.match(/<script>window\.__togurumiSeed = (.*?)<\/script>/)
  return match ? JSON.parse(match[1]) : undefined
}

const plainHead = (html: string) => html.match(/<title>.*<\/title>|<meta (name="description"|property="og:url")[^>]*>|<link rel="canonical"[^>]*>/g)

test('with the API up, journal, contact and privacy are drawn in every language', () => {
  const { files } = bake()
  for (const [name, page] of [['journal.html', 'journal'], ['contact.html', 'contact'], ['privacy.html', 'privacy']]) {
    const html = files[name]
    for (const locale of LOCALES) assert.ok(html.includes(`<template data-shell="${locale}"><main data-page="${page}" data-locale="${locale}">`), `${name} ${locale}`)
    assert.ok(!html.includes('<script type="module" crossorigin src="/assets/index-test.js">'), `${name}: the app starts after load, like home and shop`)
    assert.ok(html.includes('addEventListener("load"'), name)
  }
})

test('each drawn page carries the published text it was drawn from', () => {
  const { files } = bake()
  for (const locale of LOCALES) {
    const journal = seedOf(files['journal.html'])
    assert.equal(journal.content[locale].journal.title, `Published journal ${locale}`)
    assert.equal(journal.posts[locale][0].slug, `post-${locale}`)
    const contact = seedOf(files['contact.html'])
    assert.equal(contact.content[locale].about.title, `Published about ${locale}`)
    assert.equal(contact.content[locale].contact.title, `Published contact ${locale}`)
  }
})

test('home and shop keep exactly the seed they had', () => {
  const { files } = bake()
  for (const name of ['index.html', 'shop.html', 'app.html']) {
    const seed = seedOf(files[name])
    for (const key of Object.keys(seed)) assert.ok(['content', 'cover', 'pieces'].includes(key), `${name}: ${key}`)
    assert.equal(seed.posts, undefined, name)
    for (const locale of LOCALES) assert.deepEqual(Object.keys(seed.content[locale]).sort(), ['home', 'shop'], name)
  }
})

test('the drawn pages keep the same title, description and address as the plain app', () => {
  const { files } = bake()
  for (const name of ['journal.html', 'contact.html', 'privacy.html']) {
    assert.deepEqual(plainHead(files[name]), plainHead(template), name)
    assert.ok(!files[name].includes('rel="canonical"'), name)
  }
})

test('a filtered journal (?author=) skips the drawing and loads as the plain app', () => {
  const { files } = bake()
  assert.match(files['journal.html'], /\.has\("author"\)/)
  for (const name of ['contact.html', 'privacy.html', 'index.html', 'shop.html']) assert.ok(!files[name].includes('has("author")'), name)
})

test('with the API down at build time, every page that reads it is the plain app, as home and shop are', () => {
  const { files, log } = bake('.')
  assert.match(log, /skipped/)
  for (const name of ['index.html', 'shop.html', 'app.html', 'journal.html', 'contact.html']) assert.equal(files[name], plain, name)
  assert.ok(isDrawn(files['privacy.html']), 'privacy reads nothing, so it is still drawn')
  assert.equal(seedOf(files['privacy.html']).posts, undefined)
  assert.equal(files['sitemap.xml'], '', 'no sitemap without the catalog and journal')
})

test('a failed contact read leaves every other page and the sitemap drawn', () => {
  const { files } = bake('/api/content/[^/]+/(about|contact)')
  assert.equal(files['contact.html'], plain)
  for (const name of ['index.html', 'shop.html', 'journal.html', 'privacy.html']) assert.ok(isDrawn(files[name]), name)
  assert.ok(seedOf(files['app.html']), 'app.html keeps its seed')
  assert.match(files['sitemap.xml'], /<loc>https:\/\/togurumi\.vercel\.app\/journal\/post-pt-BR<\/loc>/)
})

test('a failed journal list read affects only the journal page and the sitemap', () => {
  const { files } = bake('/api/public/journal')
  assert.equal(files['journal.html'], plain)
  assert.equal(files['sitemap.xml'], '')
  for (const name of ['index.html', 'shop.html', 'contact.html', 'privacy.html']) assert.ok(isDrawn(files[name]), name)
})

test('a failed catalog read affects only home, shop, the plain app seed and the sitemap', () => {
  const { files } = bake('/api/shop/products')
  for (const name of ['index.html', 'shop.html', 'app.html']) assert.equal(files[name], plain, name)
  assert.equal(files['sitemap.xml'], '')
  for (const name of ['journal.html', 'contact.html', 'privacy.html']) assert.ok(isDrawn(files[name]), name)
  assert.equal(seedOf(files['journal.html']).content['pt-BR'].journal.title, 'Published journal pt-BR')
})

test('the build reads past the CDN cache, so a rebuild right after publishing draws the new list and text', () => {
  const { files, reads } = bake()
  const journal = seedOf(files['journal.html'])
  assert.equal(journal.posts['pt-BR'][0].slug, 'post-pt-BR', 'not the cached list')
  assert.equal(journal.content['pt-BR'].journal.title, 'Published journal pt-BR', 'not the cached text')
  assert.ok(!files['sitemap.xml'].includes('old-post'))
  const lists = reads.filter(read => read.startsWith('/api/public/journal'))
  assert.equal(new Set(lists).size, lists.length, 'every list read has its own address')
  for (const read of reads) assert.match(read, /[?&]fresh=/, read)
})

test('journal and contact record what they drew, and skip a drawing this device found out of date', () => {
  const { files } = bake()
  for (const name of ['journal.html', 'contact.html']) {
    const stamp = files[name].match(/togurumi-stale-drawing:([0-9a-f]{12})/)?.[1]
    assert.ok(stamp, `${name} checks for a stale drawing`)
    assert.match(files[name], /window\.__togurumiDrawn = /, name)
  }
  assert.match(files['journal.html'], /"posts":true/)
  assert.match(files['contact.html'], /"sections":\["about","contact"\]/)
  for (const name of ['index.html', 'shop.html', 'privacy.html']) assert.ok(!files[name].includes('togurumi-stale-drawing'), name)
})

test('home and shop pick their drawing with the same script as before', () => {
  const { files } = bake()
  const before = '<script>(function () { var root = document.getElementById("root"); document.querySelectorAll("template[data-shell]").forEach(function (t) { if (t.dataset.shell === document.documentElement.lang) root.append(t.content); t.remove() }) })()</script>'
  for (const name of ['index.html', 'shop.html']) assert.ok(files[name].includes(before), name)
})

test('a failed shop text read leaves the home drawing and the shared seed, with only the shop text missing', () => {
  const { files } = bake('/api/content/en-US/shop')
  assert.equal(files['shop.html'], plain, 'shop cannot be drawn without its text')
  assert.ok(isDrawn(files['index.html']), 'home is still drawn')
  for (const name of ['index.html', 'app.html', 'journal.html', 'contact.html', 'privacy.html']) {
    const seed = seedOf(files[name])
    assert.ok(seed, `${name} keeps its seed`)
    for (const locale of LOCALES) assert.equal(seed.content[locale].home.title, `Published home ${locale}`, `${name} ${locale}`)
    assert.equal(seed.content['en-US'].shop, undefined, `${name}: the text that failed is left out`)
    assert.equal(seed.content['pt-BR'].shop.title, 'Published shop pt-BR', `${name}: the texts that were read stay`)
  }
  assert.match(files['sitemap.xml'], /<loc>https:\/\/togurumi\.vercel\.app\/shop<\/loc>/)
})

test('a failed home text read leaves the shop drawing and the shared seed, with only the home text missing', () => {
  const { files } = bake('/api/content/[^/]+/home')
  assert.equal(files['index.html'], plain, 'home cannot be drawn without its text')
  assert.ok(isDrawn(files['shop.html']), 'shop is still drawn')
  for (const name of ['shop.html', 'app.html', 'journal.html', 'contact.html', 'privacy.html']) {
    const seed = seedOf(files[name])
    assert.ok(seed, `${name} keeps its seed`)
    for (const locale of LOCALES) {
      assert.equal(seed.content[locale].home, undefined, `${name} ${locale}`)
      assert.equal(seed.content[locale].shop.title, `Published shop ${locale}`, `${name} ${locale}`)
    }
  }
})
