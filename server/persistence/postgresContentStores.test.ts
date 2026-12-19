import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import type { PoolClient } from 'pg'
import { FaqError } from '../faq.js'
import { SiteContentError, siteContentVersion } from '../siteContent.js'
import { createRuntimeContentStores } from './contentStores.js'
import { loadLegacySnapshot, importLegacySnapshot } from './legacyImport.js'
import { localFaqStore, localSiteContentStore } from './localAdapters.js'
import { PostgresLegacyImportSink, runMigrations } from './postgres.js'
import { PostgresFaqStore, PostgresSiteContentStore } from './postgresContentStores.js'

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))

async function createTestStores() {
  const db = new PGlite()
  const migrationClient = {
    query: async (sql: string, params?: unknown[]) => {
      if (!params && sql.includes(';')) {
        await db.exec(sql)
        return { rows: [] }
      }
      return db.query(sql, params)
    },
  } as unknown as PoolClient
  await runMigrations(migrationClient, path.join(root, 'server', 'persistence', 'migrations'))
  return {
    db,
    site: new PostgresSiteContentStore(db as unknown as PoolClient),
    faq: new PostgresFaqStore(db as unknown as PoolClient),
  }
}

test('runtime selection keeps both local adapters when DATABASE_URL is absent', () => {
  assert.deepEqual(createRuntimeContentStores(''), {
    siteContentStore: localSiteContentStore,
    faqStore: localFaqStore,
  })
  const postgres = createRuntimeContentStores('postgres://example.invalid/togurumi')
  assert.ok(postgres.siteContentStore instanceof PostgresSiteContentStore)
  assert.ok(postgres.faqStore instanceof PostgresFaqStore)
})

test('site content reads defaults, updates fields and isolates locale and section', async () => {
  const { db, site } = await createTestStores()
  try {
    const englishHome = await site.get('en-US', 'home')
    const portugueseHome = await site.get('pt-BR', 'home')
    const englishAbout = await site.get('en-US', 'about')
    const updated = { ...englishHome, title: 'Updated home title' }

    assert.deepEqual(await site.update('en-US', 'home', updated, siteContentVersion(englishHome)), updated)
    assert.deepEqual(await site.get('en-US', 'home'), updated)
    assert.deepEqual(await site.get('pt-BR', 'home'), portugueseHome)
    assert.deepEqual(await site.get('en-US', 'about'), englishAbout)
  } finally {
    await db.close()
  }
})

test('FAQ reads defaults, normalizes updates and isolates locales', async () => {
  const { db, faq } = await createTestStores()
  try {
    const spanish = await faq.get('es-ES')
    const updated = await faq.update('en-US', {
      eyebrow: ' FAQ ',
      title: ' Questions ',
      intro: ' Answers ',
      items: [
        { question: ' Valid? ', answer: ' Yes. ' },
        { question: ' ', answer: 'Filtered' },
      ],
    })
    assert.deepEqual(updated, {
      eyebrow: 'FAQ', title: 'Questions', intro: 'Answers',
      items: [{ question: 'Valid?', answer: 'Yes.' }],
    })
    assert.deepEqual(await faq.get('en-US'), updated)
    assert.deepEqual(await faq.get('es-ES'), spanish)
  } finally {
    await db.close()
  }
})

test('stores preserve locale, section and payload validation errors', async () => {
  const { db, site, faq } = await createTestStores()
  try {
    await assert.rejects(site.get('fr-FR', 'home'),
      (error: unknown) => error instanceof SiteContentError && error.code === 'invalid_locale')
    await assert.rejects(site.get('en-US', 'missing'),
      (error: unknown) => error instanceof SiteContentError && error.code === 'invalid_section')
    await assert.rejects(site.update('en-US', 'home', {}, siteContentVersion(await site.get('en-US', 'home'))),
      (error: unknown) => error instanceof SiteContentError && error.code === 'invalid_content')
    await assert.rejects(faq.get('fr-FR'),
      (error: unknown) => error instanceof FaqError && error.code === 'invalid_locale')
    await assert.rejects(faq.update('en-US', { title: 'Incomplete' }),
      (error: unknown) => error instanceof FaqError && error.code === 'invalid_content')

    await assert.rejects(db.query(
      "INSERT INTO site_content (locale, section, content) VALUES ('fr-FR', 'home', '{}'::jsonb)",
    ))
    await assert.rejects(db.query(
      "INSERT INTO faq_content (locale, content) VALUES ('fr-FR', '{}'::jsonb)",
    ))
  } finally {
    await db.close()
  }
})

test('repeated legacy import keeps every content and FAQ row without loss', async () => {
  const { db, site, faq } = await createTestStores()
  try {
    const snapshot = await loadLegacySnapshot(root)
    const sink = new PostgresLegacyImportSink(db as unknown as PoolClient)
    await importLegacySnapshot(snapshot, sink)
    await importLegacySnapshot(snapshot, sink)

    const siteCount = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM site_content')
    const faqCount = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM faq_content')
    assert.equal(Number(siteCount.rows[0]?.count), snapshot.siteContent.length)
    assert.equal(Number(faqCount.rows[0]?.count), snapshot.faq.length)

    for (const entry of snapshot.siteContent) {
      const loaded = await site.get(entry.locale, entry.section)
      for (const [field, value] of Object.entries(entry.content)) assert.equal(loaded[field], value)
    }
    for (const entry of snapshot.faq) {
      assert.deepEqual(await faq.get(entry.locale), entry.content)
    }
  } finally {
    await db.close()
  }
})

const changed = (error: unknown) => error instanceof SiteContentError && error.code === 'content_changed'

test('a save that started from an older version is refused and changes nothing', async () => {
  const { db, site } = await createTestStores()
  try {
    const original = await site.get('en-US', 'about')
    const startedFrom = siteContentVersion(original)
    const current = await site.update('en-US', 'about', { ...original, title: 'CURRENT' }, startedFrom)
    await assert.rejects(site.update('en-US', 'about', { ...original, title: 'OLD DRAFT' }, startedFrom), changed)
    await assert.rejects(site.update('en-US', 'about', { ...original, title: 'NO VERSION' }, undefined), changed)
    assert.deepEqual(await site.get('en-US', 'about'), current)
    const next = await site.update('en-US', 'about', { ...current, title: 'NEWER' }, siteContentVersion(current))
    assert.equal(next.title, 'NEWER')
  } finally {
    await db.close()
  }
})

test('two editors saving from the same version at once: exactly one wins', async () => {
  const { db, site } = await createTestStores()
  try {
    const original = await site.get('pt-BR', 'contact')
    const version = siteContentVersion(original)
    const results = await Promise.allSettled([
      site.update('pt-BR', 'contact', { ...original, title: 'First editor' }, version),
      site.update('pt-BR', 'contact', { ...original, title: 'Second editor' }, version),
    ])
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    const refused = results.find((result) => result.status === 'rejected')
    assert.ok(refused && changed(refused.reason))
    const winner = results.find((result) => result.status === 'fulfilled')
    assert.deepEqual(await site.get('pt-BR', 'contact'), winner && winner.value)
  } finally {
    await db.close()
  }
})

test('the version names the published values, whatever the key order', () => {
  assert.equal(siteContentVersion({ a: '1', b: '2' }), siteContentVersion({ b: '2', a: '1' }))
  assert.notEqual(siteContentVersion({ a: '1' }), siteContentVersion({ a: '2' }))
})

test('the local store refuses an older version and lets only one of two concurrent saves through', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'site-content-'))
  try {
    const script = `
      import { localSiteContentStore as site } from ${JSON.stringify(pathToFileURL(path.join(root, 'server', 'persistence', 'localAdapters.ts')).href)}
      import { siteContentVersion } from ${JSON.stringify(pathToFileURL(path.join(root, 'server', 'siteContent.ts')).href)}
      const original = await site.get('en-US', 'about')
      const version = siteContentVersion(original)
      const results = await Promise.allSettled([
        site.update('en-US', 'about', { ...original, title: 'A' }, version),
        site.update('en-US', 'about', { ...original, title: 'B' }, version),
      ])
      const stale = await site.update('en-US', 'about', { ...original, title: 'OLD' }, version).then(() => 'saved', (error) => error.code)
      console.log(JSON.stringify({ outcomes: results.map((r) => r.status === 'fulfilled' ? 'saved' : r.reason.code), stale, title: (await site.get('en-US', 'about')).title }))
    `
    mkdirSync(path.join(dir, 'content'))
    writeFileSync(path.join(dir, 'run.mts'), script)
    const result = spawnSync(process.execPath, [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(dir, 'run.mts')], {
      cwd: dir, encoding: 'utf8', timeout: 20_000,
    })
    assert.equal(result.status, 0, result.stderr)
    const outcome = JSON.parse(result.stdout.trim().split('\n').pop() ?? '{}')
    assert.deepEqual([...outcome.outcomes].sort(), ['content_changed', 'saved'])
    assert.equal(outcome.stale, 'content_changed')
    assert.ok(['A', 'B'].includes(outcome.title))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
