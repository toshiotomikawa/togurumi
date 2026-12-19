import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { ShellSeed } from '../lib/shellSeed'
import { getMessages } from '../i18n/messages'
import { applyLoadedContent, applySavedContent, clearOwnDraft, completionIsCurrent, draftOutcome, draftToOpen, draftWorthKeeping, editableCopy, initialContentState, persistDraft, saveAll, saveDecision, settleOnFallback } from './useEditableContent'

const builtIn = { eyebrow: 'Built-in eyebrow', title: 'Built-in title', intro: 'Built-in intro' }
const baked = { title: 'Baked title' }
const live = { title: 'Live title' }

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

const seed: ShellSeed = { pieces: [], content: { 'en-US': { journal: baked } } }
const initial = () => withSeed(seed, () => initialContentState('journal:en-US', 'journal', 'en-US', builtIn))

test('the baked copy is shown at once, over the built-in text', () => {
  const state = initial()
  assert.equal(state.ready, true)
  assert.equal(state.content.title, 'Baked title')
  assert.equal(state.content.eyebrow, 'Built-in eyebrow', 'fields the copy lacks keep the built-in text')
})

test('the baked copy is never handed to an editor as the published version', () => {
  assert.equal(editableCopy(initial()), null)
})

test('a visitor reading the baked copy gets the live text once it loads, and it becomes editable', () => {
  const next = applyLoadedContent(initial(), { ...builtIn, ...live }, false)
  assert.equal(next.content.title, 'Live title')
  assert.deepEqual(editableCopy(next), { ...builtIn, ...live })
})

test('a visitor already reading the built-in text after the wait keeps it, which is never editable', () => {
  const waiting = withSeed(undefined, () => initialContentState('journal:en-US', 'journal', 'en-US', builtIn))
  assert.equal(waiting.ready, false)
  const settled = settleOnFallback(waiting)
  assert.equal(settled.ready, true)
  const next = applyLoadedContent(settled, { ...builtIn, ...live }, false)
  assert.equal(next.content.title, 'Built-in title')
  assert.equal(editableCopy(next), null)
})

test('an editor always gets the live text, even after the wait ran out', () => {
  const waiting = withSeed(undefined, () => initialContentState('journal:en-US', 'journal', 'en-US', builtIn))
  const next = applyLoadedContent(settleOnFallback(waiting), { ...builtIn, ...live }, true)
  assert.equal(next.content.title, 'Live title')
  assert.deepEqual(editableCopy(next), { ...builtIn, ...live })
})

test('a failed load leaves the baked copy on screen and still not editable', () => {
  const failed = settleOnFallback(initial())
  assert.equal(failed.content.title, 'Baked title')
  assert.equal(editableCopy(failed), null)
})

// A page the build drew: the page's own script records which sections it drew.
function drawnPage<T>(sections: string[], stored: Record<string, string>, run: () => T): T {
  const scope = globalThis as { __togurumiDrawn?: unknown; localStorage?: unknown }
  const before = { drawn: scope.__togurumiDrawn, storage: scope.localStorage }
  const items = new Map(Object.entries(stored))
  scope.__togurumiDrawn = { stamp: 'test-stamp', sections, posts: false }
  scope.localStorage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
  try {
    return withSeed(seed, run)
  } finally {
    scope.__togurumiDrawn = before.drawn
    scope.localStorage = before.storage
  }
}

test('on a drawn page the first render is the drawn copy, not an older copy saved on this device', () => {
  const state = drawnPage(['journal'], { 'togurumi-content-public:journal:en-US': JSON.stringify({ title: 'Older saved title' }) }, initial)
  assert.equal(state.content.title, 'Baked title')
  assert.equal(state.fromDrawing, true)
})

test('a page that was not drawn keeps the saved copy first, as before', () => {
  const state = drawnPage(['about'], { 'togurumi-content-public:journal:en-US': JSON.stringify({ title: 'Saved title' }) }, initial)
  assert.equal(state.content.title, 'Saved title')
  assert.equal(state.fromDrawing, false)
})

test('a visitor reading the drawn copy keeps it when the live text differs, so nothing moves while reading', () => {
  const state = drawnPage(['journal'], {}, initial)
  const next = applyLoadedContent(state, { ...builtIn, ...live }, false)
  assert.equal(next.content.title, 'Baked title')
  assert.equal(editableCopy(next), null)
})

test('an editor on a drawn page gets the live text at once', () => {
  const state = drawnPage(['journal'], {}, initial)
  const next = applyLoadedContent(state, { ...builtIn, ...live }, true)
  assert.equal(next.content.title, 'Live title')
  assert.deepEqual(editableCopy(next), { ...builtIn, ...live })
})

const published = { eyebrow: 'E', title: 'CURRENT', intro: 'I' }

test('a draft with no changes is never kept', () => {
  assert.equal(draftWorthKeeping({ ...published }, published), false)
  assert.equal(draftWorthKeeping({ ...published, title: 'CURRENT edited' }, published), true)
})

test('a kept draft comes back only onto the published version it started from', () => {
  const backup = { draft: { ...published, title: 'Edited' }, baseVersion: 'v1' }
  assert.equal(draftOutcome(null, { version: 'v1' }), 'none')
  assert.equal(draftOutcome(backup, { version: 'v1' }), 'restore', 'after a closed tab or a crash')
  assert.equal(draftOutcome(backup, { version: 'v2' }), 'conflict', 'someone saved newer text since')
  assert.equal(draftOutcome(backup, null), 'conflict', 'the published text could not be read')
  assert.equal(draftOutcome({ draft: backup.draft, baseVersion: null }, { version: 'v1' }), 'conflict', 'a draft that does not know where it started')
})

test('the two new messages exist, short, in all three languages', () => {
  const seen = new Set<string>()
  for (const locale of ['pt-BR', 'en-US', 'es-ES'] as const) {
    const { draftConflict, loadFailed } = getMessages(locale).contentEditor
    for (const text of [draftConflict, loadFailed]) {
      assert.ok(text.length > 10 && text.length <= 140, `${locale}: ${text}`)
      assert.ok(!seen.has(text), `${locale}: translated`)
      seen.add(text)
    }
  }
})

// A save that ends after the editor moved on (another language, or a new edit) changes nothing on screen.
test('a late save never lands on the language the editor switched to', () => {
  const englishSave = { key: 'about:en-US', generation: 3 }
  assert.equal(completionIsCurrent(englishSave, { key: 'about:en-US', generation: 3 }), true)
  assert.equal(completionIsCurrent(englishSave, { key: 'about:pt-BR', generation: 3 }), false, 'the language changed')
  assert.equal(completionIsCurrent(englishSave, { key: 'about:en-US', generation: 4 }), false, 'another edit started')
  assert.equal(completionIsCurrent(englishSave, { key: 'about:pt-BR', generation: 5 }), false)

  const portuguese = withSeed(undefined, () => initialContentState('about:pt-BR', 'about', 'pt-BR', { ...published, title: 'PORTUGUES' }))
  const after = applySavedContent(portuguese, 'about:en-US', { ...published, title: 'CURRENT' }, 'v2')
  assert.equal(after, portuguese, 'the English result is not spread into the Portuguese state')
  assert.equal(after.content.title, 'PORTUGUES')

  const english = withSeed(undefined, () => initialContentState('about:en-US', 'about', 'en-US', published))
  const saved = applySavedContent(english, 'about:en-US', { ...published, title: 'SAVED' }, 'v2')
  assert.equal(saved.content.title, 'SAVED')
  assert.equal(saved.version, 'v2')
  assert.equal(saved.fresh, true)
})

test('saving both sections on /contact ends both waiting edits before either request goes out', async () => {
  const events: string[] = []
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  const editor = (name: string) => ({
    save: async () => {
      events.push(`${name} stops waiting`)
      await gate
      events.push(`${name} done`)
    },
  })
  const done = saveAll([editor('about'), editor('contact')], { saveSuccess: 'ok', saveError: 'no' })
  assert.deepEqual(events, ['about stops waiting', 'contact stops waiting'], 'both, at once, before the first answer')
  release()
  await done
  assert.equal(events.length, 4)
})

test('an unchanged draft is never sent, so it can never be refused out of sight', () => {
  const base = { key: 'journal:en-US', version: '1', content: published }
  assert.equal(saveDecision({ ...published }, base, 'journal:en-US'), 'unchanged')
  assert.equal(saveDecision({ ...published, title: 'EDITED' }, base, 'journal:en-US'), 'send')
  assert.equal(saveDecision(null, base, 'journal:en-US'), 'nothing')
  assert.equal(saveDecision({ ...published, title: 'EDITED' }, null, 'journal:en-US'), 'nothing')
  assert.equal(saveDecision({ ...published, title: 'EDITED' }, base, 'journal:pt-BR'), 'nothing', 'a draft of another language')
})

test('a typed change is kept in this browser at once, so a reload in the first second keeps it', () => {
  const items = new Map<string, string>()
  const scope = globalThis as { localStorage?: unknown }
  const before = scope.localStorage
  scope.localStorage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
  try {
    const base = { key: 'journal:en-US', version: '1', content: published }
    persistDraft('journal', 'en-US', { ...published, title: 'EDITED' }, base)
    const kept = JSON.parse(items.get('togurumi-content-draft:journal:en-US') ?? 'null')
    assert.equal(kept?.draft.title, 'EDITED', 'written with no wait')
    assert.equal(kept?.baseVersion, '1')
    persistDraft('journal', 'en-US', { ...published }, base, { ...published, title: 'EDITED' })
    assert.equal(items.has('togurumi-content-draft:journal:en-US'), false, 'typed back to the original: nothing kept')
    persistDraft('journal', 'en-US', { ...published, title: 'OTHER' }, { ...base, key: 'journal:pt-BR' })
    assert.equal(items.has('togurumi-content-draft:journal:en-US'), false, 'a draft of another language is never written here')
  } finally {
    scope.localStorage = before
  }
})

test("a tab that changed nothing never removes the draft another tab kept", () => {
  const items = new Map<string, string>()
  const scope = globalThis as { localStorage?: unknown }
  const before = scope.localStorage
  scope.localStorage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
  const storageKey = 'togurumi-content-draft:journal:en-US'
  try {
    const base = { key: 'journal:en-US', version: '1', content: published }
    const other = { ...published, title: 'OTHER DRAFT' }
    persistDraft('journal', 'en-US', other, base, null)
    assert.equal(persistDraft('journal', 'en-US', { ...published }, base, null), null, 'this tab kept nothing')
    assert.ok(items.has(storageKey), 'leaving or saving an untouched editor')
    clearOwnDraft('journal', 'en-US', { ...published, title: 'MINE' })
    assert.ok(items.has(storageKey), 'cancelling an edit whose draft the other tab replaced')
    clearOwnDraft('journal', 'en-US', other)
    assert.equal(items.has(storageKey), false, 'its own draft is removed')
  } finally {
    scope.localStorage = before
  }
})

test('a refused save shows its own draft, not the newer one another tab kept', () => {
  const newer = { draft: { ...published, title: 'OTHER DRAFT' }, baseVersion: '1' }
  const sent = { ...published, title: 'SENT' }
  const shown = draftToOpen(sent, newer)
  assert.equal(shown?.draft.title, 'SENT')
  assert.equal(draftOutcome(shown, { version: '1' }), 'conflict', 'a refused draft is never opened for saving again')
  assert.equal(draftToOpen(null, newer), newer)
})

test('only typing writes a draft: leaving the page and a refused save write nothing', async () => {
  const source = await readFile(new URL('./useEditableContent.ts', import.meta.url), 'utf8')
  assert.equal(source.split('persistDraft(').length - 1, 1, 'one call, in updateField')
  assert.match(source, /function updateField[\s\S]*?= persistDraft\([\s\S]*?\n {2}}/)
})
