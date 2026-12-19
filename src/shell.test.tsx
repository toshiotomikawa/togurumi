/** @jsxRuntime automatic */
/** @jsxImportSource react */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { bakedPage, preloadBakedPage } from './bakedPages'
import AuthProvider from './components/AuthProvider'
import CartProvider from './components/CartProvider'
import ThemeProvider from './components/ThemeProvider'
import { LocaleContext } from './context/locale'
import { getMessages } from './i18n/messages'
import { getPrivacyContent } from './i18n/privacy'
import type { SupportedLocale } from './lib/i18n'
import { readCachedJournalPosts, readDrawnJournalPosts, type JournalPost } from './lib/journal'
import { markDrawingStale, sameData, STALE_DRAWING_PREFIX, type ShellSeed } from './lib/shellSeed'
import { renderShell } from './shell'

;(globalThis as { __RATING_STAR_PATH__?: string }).__RATING_STAR_PATH__ = 'M0 0Z'

const LOCALES: SupportedLocale[] = ['pt-BR', 'en-US', 'es-ES']

function post(locale: SupportedLocale, slug: string): JournalPost {
  return { id: `${slug}.${locale}`, slug, locale, title: `Post ${slug} ${locale}`, date: '2026-06-08', summary: `Summary ${slug} ${locale}`, order: 0, author: 'Ana', archived: false }
}

// Published text that differs from the built-in text in every field the pages show.
function published(locale: SupportedLocale) {
  return {
    journal: { eyebrow: `Pub eyebrow ${locale}`, title: `Pub journal title ${locale}`, intro: `Pub journal intro ${locale}` },
    about: {
      eyebrow: `Pub about eyebrow ${locale}`, title: `Pub about title ${locale}`, intro: `Pub about intro ${locale}`,
      storyHeading: `Pub story ${locale}`, storyBody: `Pub story body ${locale}`, whyHeading: `Pub why ${locale}`,
      whyBody: `Pub why body ${locale}`, nameHeading: `Pub name ${locale}`, nameBody: `Pub name body ${locale}`,
    },
    contact: {
      title: `Pub contact title ${locale}`, intro: `Pub contact intro ${locale}`, instagram: `Pub ig ${locale}`,
      youtube: `Pub yt ${locale}`, email: `Pub mail ${locale}`, commissions: `Pub commissions ${locale}`,
      commissionsBody: `Pub commissions body ${locale}`,
    },
  }
}

const seed: ShellSeed = {
  pieces: [],
  content: Object.fromEntries(LOCALES.map(locale => [locale, published(locale)])),
  posts: Object.fromEntries(LOCALES.map(locale => [locale, [post(locale, `first-${locale}`), post(locale, `second-${locale}`)]])),
}

function withSeed<T>(value: ShellSeed | undefined, run: () => T): T {
  const scope = globalThis as { __togurumiSeed?: ShellSeed }
  const before = scope.__togurumiSeed
  scope.__togurumiSeed = value
  try {
    return run()
  } finally {
    scope.__togurumiSeed = before
  }
}

// The app's Suspense boundary adds marker comments to server output only; the browser DOM has none.
const mainOf = (html: string) => (html.match(/<main[\s\S]*<\/main>/)?.[0] ?? '').replace(/<!--\/?\$-->/g, '')

function renderApp(path: string, locale: SupportedLocale) {
  const messages = getMessages(locale)
  return renderToString(
    <LocaleContext.Provider value={{ preference: 'system', locale, messages, setPreference: () => {} }}>
      <ThemeProvider>
        <AuthProvider>
          <CartProvider>
            <MemoryRouter initialEntries={[path]}>
              <App />
            </MemoryRouter>
          </CartProvider>
        </AuthProvider>
      </ThemeProvider>
    </LocaleContext.Provider>,
  )
}

for (const locale of LOCALES) {
  const others = LOCALES.filter(other => other !== locale)
  const builtIn = getMessages(locale)

  test(`${locale}: the baked journal shows the published text and this language's posts`, () => {
    const html = withSeed(seed, () => renderShell('journal', locale))
    const text = published(locale).journal
    for (const value of Object.values(text)) assert.ok(html.includes(value), value)
    assert.ok(!html.includes(builtIn.journal.title), 'built-in title must not be drawn when published text exists')
    assert.ok(html.includes(`Post first-${locale} ${locale}`) && html.includes(`Summary second-${locale} ${locale}`))
    for (const other of others) assert.ok(!html.includes(`first-${other}`), `no ${other} post`)
    assert.ok(!html.includes('content-pending'), 'text is not hidden')
    assert.ok(!html.includes('auth-route-loading'), 'the list is drawn, not a spinner')
  })

  test(`${locale}: the baked contact page shows the published about and contact text`, () => {
    const html = withSeed(seed, () => renderShell('contact', locale))
    const text = published(locale)
    for (const value of [...Object.values(text.about), ...Object.values(text.contact)]) assert.ok(html.includes(value), value)
    assert.ok(!html.includes(builtIn.about.title))
    for (const other of others) assert.ok(!html.includes(`Pub about title ${other}`))
    assert.ok(!html.includes('content-pending'))
  })

  test(`${locale}: the baked privacy page is in its own language`, () => {
    const html = withSeed(seed, () => renderShell('privacy', locale))
    assert.ok(html.includes(getPrivacyContent(locale).title))
    for (const other of others) assert.ok(!html.includes(getPrivacyContent(other).title))
  })

  for (const [page, path] of [['journal', '/journal'], ['contact', '/contact'], ['privacy', '/privacy']] as const) {
    test(`${locale}: the app's first render of ${path} matches the baked page`, async () => {
      await preloadBakedPage(path)
      const baked = withSeed(seed, () => mainOf(renderShell(page, locale)))
      const app = withSeed(seed, () => mainOf(renderApp(path, locale)))
      assert.ok(baked.length > 500, 'baked page has content')
      assert.equal(app, baked)
    })
  }
}

test('without a baked copy the journal still waits for its list, as before', () => {
  const html = withSeed(undefined, () => renderShell('journal', 'en-US'))
  assert.ok(html.includes('auth-route-loading'))
})

test('the baked journal list stands in only for the unfiltered public list', () => {
  withSeed(seed, () => {
    assert.equal(readCachedJournalPosts('pt-BR')?.length, 2)
    assert.equal(readCachedJournalPosts('pt-BR', 'Ana'), undefined)
  })
  withSeed(undefined, () => assert.equal(readCachedJournalPosts('pt-BR'), undefined))
})

test('on the drawn journal the drawn list comes before an older list saved on this device', () => {
  const scope = globalThis as { __togurumiDrawn?: unknown; localStorage?: unknown }
  const items = new Map([['togurumi-journal-v1:posts:pt-BR:', '[]']])
  scope.localStorage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: () => {} }
  try {
    withSeed(seed, () => {
      assert.deepEqual(readCachedJournalPosts('pt-BR'), [], 'without a drawing the saved list comes first, as before')
      scope.__togurumiDrawn = { stamp: 'abc', sections: ['journal'], posts: true }
      assert.equal(readCachedJournalPosts('pt-BR')?.length, 2)
      assert.equal(readDrawnJournalPosts('pt-BR')?.length, 2)
      assert.equal(readDrawnJournalPosts('pt-BR', 'Ana'), undefined)
      markDrawingStale()
      assert.equal(items.get(`${STALE_DRAWING_PREFIX}abc`), '1', 'a drawing found out of date is skipped on later visits')
    })
  } finally {
    delete scope.__togurumiDrawn
    delete scope.localStorage
  }
})

test('data is compared by value, whatever the key order', () => {
  assert.equal(sameData({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 }), true)
  assert.equal(sameData({ a: 1 }, { a: 2 }), false)
  assert.equal(sameData([1, 2], [2, 1]), false)
})

test('a drawn page whose code cannot load is reported, so the app does not wipe the drawing', async () => {
  let calls = 0
  const failing = bakedPage(() => { calls += 1; return Promise.reject(new Error('chunk failed')) })
  assert.equal(await failing.preload(), false)
  assert.equal(calls, 2, 'tried twice')
  let tries = 0
  const flaky = bakedPage(() => (tries++ === 0 ? Promise.reject(new Error('once')) : Promise.resolve({ default: () => null })))
  assert.equal(await flaky.preload(), true)
  assert.equal(await preloadBakedPage('/shop'), true, 'pages that are not drawn here need nothing')
})
