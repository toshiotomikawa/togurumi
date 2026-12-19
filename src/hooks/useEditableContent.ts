import { useCallback, useEffect, useRef, useState } from 'react'
import { getMessages } from '../i18n/messages'
import { drawnContent, markDrawingStale, readShellSeed, sameData } from '../lib/shellSeed'
import type { SupportedLocale } from '../lib/i18n'
import type { SiteContentMap, SiteContentSection } from '../lib/siteContent'
import { useAuth } from './useAuth'

const DRAFT_STORAGE_PREFIX = 'togurumi-content-draft'

function draftStorageKey(section: string, locale: string) {
  return `${DRAFT_STORAGE_PREFIX}:${section}:${locale}`
}

// An unsaved draft kept in this browser, with the published version it started from.
export type DraftBackup<Content> = { draft: Content; baseVersion: string | null }

function readDraftBackup<Content>(section: string, locale: string): DraftBackup<Content> | null {
  try {
    const raw = localStorage.getItem(draftStorageKey(section, locale))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { draft?: Content; baseVersion?: unknown }
    if (!parsed.draft) return null
    return { draft: parsed.draft, baseVersion: typeof parsed.baseVersion === 'string' ? parsed.baseVersion : null }
  } catch {
    return null
  }
}

function writeDraftBackup<Content>(section: string, locale: string, draft: Content, baseVersion: string) {
  try {
    localStorage.setItem(
      draftStorageKey(section, locale),
      JSON.stringify({ draft, baseVersion, savedAt: new Date().toISOString() }),
    )
  } catch {
    // Ignore quota or privacy-mode errors.
  }
}

/** Only a draft that differs from the text it started from is kept. */
export function draftWorthKeeping<Content>(draft: Content, base: Content): boolean {
  return !sameData(draft, base)
}

/**
 * A kept draft opens by itself only onto the published version it started from. If that text has
 * changed since, or cannot be read, it stays closed and cannot be saved: the editor may copy it or
 * discard it. So a draft never replaces text that someone saved after it was started.
 */
export function draftOutcome<Content>(backup: DraftBackup<Content> | null, published: { version: string } | null): 'none' | 'restore' | 'conflict' {
  if (!backup) return 'none'
  if (!published || !backup.baseVersion || backup.baseVersion !== published.version) return 'conflict'
  return 'restore'
}

/** A draft the server just refused is the one to show, even when another tab has kept a newer one. */
export function draftToOpen<Content>(refused: Content | null, kept: DraftBackup<Content> | null): DraftBackup<Content> | null {
  return refused ? { draft: refused, baseVersion: null } : kept
}

type DraftBase<Content> = { key: string; version: string; content: Content }

/**
 * Keeps the open draft in this browser at once, while it differs from the text it started from,
 * so a reload or a closed tab right after typing never loses it. Called only as someone types:
 * two tabs share one key, so a write at any other time could put older text over a newer draft. Only the draft of this section
 * and language is ever written under its key. `own` is the draft this editor kept last; the new one
 * is returned. Another tab may have kept its own draft since, and that one is never removed here.
 */
export function persistDraft<Content>(section: string, locale: string, draft: Content, base: DraftBase<Content> | null, own: Content | null): Content | null {
  if (!base || base.key !== `${section}:${locale}`) return own
  if (draftWorthKeeping(draft, base.content)) {
    writeDraftBackup(section, locale, draft, base.version)
    return draft
  }
  clearOwnDraft(section, locale, own)
  return null
}

/** What a press of Save does: nothing to save, close an unchanged draft without a write, or send it. */
export function saveDecision<Content>(draft: Content | null, base: DraftBase<Content> | null, key: string): 'nothing' | 'unchanged' | 'send' {
  if (!draft || !base || base.key !== key) return 'nothing'
  return draftWorthKeeping(draft, base.content) ? 'send' : 'unchanged'
}

/** Which edit a request belongs to: its section and language, and the edit it was started from. */
export type EditStamp = { key: string; generation: number }

/** A request that ends after the editor moved to another language or another edit changes nothing. */
export function completionIsCurrent(started: EditStamp, now: EditStamp): boolean {
  return started.key === now.key && started.generation === now.generation
}

/** A save's result, applied only to the section and language it was sent for. */
export function applySavedContent<Content>(current: ContentState<Content>, savedKey: string, saved: Content, version: string | null): ContentState<Content> {
  if (current.key !== savedKey) return current
  return { ...current, content: saved, ready: true, fresh: true, fromDrawing: false, version }
}

/**
 * Saves several sections shown together (as on /contact). Every save ends its waiting edit before
 * its first request, so all of them stop waiting at once and none opens after Save was pressed.
 */
export function saveAll<Messages>(editors: { save: (messages: Messages) => Promise<void> }[], messages: Messages) {
  return Promise.all(editors.map((editor) => editor.save(messages))).then(() => undefined)
}

const draftText = (draft: object) => Object.values(draft).filter((value) => typeof value === 'string' && value).join('\n\n')

function clearDraftBackup(section: string, locale: string) {
  try {
    localStorage.removeItem(draftStorageKey(section, locale))
  } catch {
    // Ignore.
  }
}

/** Removes the kept draft only if it is still the given one, never a newer one or another tab's. */
export function clearOwnDraft<Content>(section: string, locale: string, own: Content | null) {
  if (!own) return
  const kept = readDraftBackup<Content>(section, locale)
  if (kept && sameData(kept.draft, own)) clearDraftBackup(section, locale)
}

// Last published content, kept per browser so a returning visitor sees the real text on the
// first paint. Separate from the editor's draft key above, which may hold unpublished text.
const PUBLIC_CACHE_PREFIX = 'togurumi-content-public'
// How long a first-time visitor waits for /api/content before the built-in text is shown.
export const CONTENT_WAIT_MS = 2500

function publicCacheKey(section: string, locale: string) {
  return `${PUBLIC_CACHE_PREFIX}:${section}:${locale}`
}

// Published text loaded on this visit, so a page opened again shows it rather than an older copy.
const loadedThisVisit = new Map<string, Record<string, string>>()

// Until the text loads on this visit, a page with this section drawn in starts from that drawing,
// so the app shows what is already on screen. Elsewhere the copy saved on this device comes first;
// a first-time visitor has none, and the text the build drew into the page stands in for it.
function readPublicCache(section: string, locale: string): Record<string, string> | null {
  const loaded = loadedThisVisit.get(publicCacheKey(section, locale))
  if (loaded) return loaded
  const drawn = drawnContent(section, locale)
  if (drawn) return drawn
  try {
    const raw = localStorage.getItem(publicCacheKey(section, locale))
    const parsed = raw ? JSON.parse(raw) as unknown : null
    if (parsed && typeof parsed === 'object') return parsed as Record<string, string>
  } catch {
    // Fall through to the build's copy when storage is blocked or damaged.
  }
  return readShellSeed()?.content[locale]?.[section] ?? null
}

function writePublicCache(section: string, locale: string, content: Record<string, string>) {
  loadedThisVisit.set(publicCacheKey(section, locale), content)
  try {
    localStorage.setItem(publicCacheKey(section, locale), JSON.stringify(content))
  } catch {
    // Ignore quota or privacy-mode errors.
  }
}

type ContentState<Content> = {
  key: string
  content: Content
  // True once the text on screen is final: cached, loaded, or the fallback after the wait.
  ready: boolean
  // True when the wait ran out (or the API failed) and the built-in text is on screen.
  // A visitor then keeps that text instead of seeing it swapped a moment later.
  settledOnFallback: boolean
  // True only while the text on screen is the published text loaded (or saved) on this visit.
  // The saved copy and the copy the build drew into the page may be stale, and the built-in text
  // is not the published text, so none of them may be edited and saved as if they were.
  fresh: boolean
  // True when the text on screen is the copy the build drew into this page. A visitor keeps it
  // when the live text differs, so nothing moves while reading (see markDrawingStale).
  fromDrawing: boolean
  // The published version of the text on screen, when it was loaded or saved on this visit.
  version: string | null
}

export function initialContentState<Content>(key: string, section: string, locale: string, fallback: Content): ContentState<Content> {
  const cached = readPublicCache(section, locale)
  const fromDrawing = cached !== null && cached === drawnContent(section, locale)
  return cached
    ? { key, content: { ...fallback, ...cached } as Content, ready: true, settledOnFallback: false, fresh: false, fromDrawing, version: null }
    : { key, content: fallback, ready: false, settledOnFallback: false, fresh: false, fromDrawing: false, version: null }
}

/** The wait ran out or the API failed: text already on screen stays, otherwise the built-in text shows. */
export function settleOnFallback<Content>(current: ContentState<Content>): ContentState<Content> {
  return current.ready ? current : { ...current, ready: true, settledOnFallback: true }
}

/** The published text arrived. */
export function applyLoadedContent<Content>(current: ContentState<Content>, loaded: Content, canEdit: boolean, version: string | null = null): ContentState<Content> {
  // A visitor already reading the fallback or the drawn copy keeps it (the next visit uses the
  // cache). Editors always get the published text, so they never edit or save either.
  if ((current.settledOnFallback || current.fromDrawing) && !canEdit) return current
  return { ...current, content: loaded, ready: true, fresh: true, fromDrawing: false, version }
}

/** What an editor may start from: the published text of this visit, or nothing yet. */
export function editableCopy<Content>(state: ContentState<Content>): Content | null {
  return state.fresh ? { ...state.content } : null
}

export type EditableFeedback = {
  kind: 'success' | 'error'
  text: string
  // A kept draft that can no longer be saved: its text, to copy, and how to discard it.
  draft?: string
  discardLabel?: string
  onDiscard?: () => void
}

function getErrorCode(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null

  const error = (payload as { error?: unknown }).error
  return typeof error === 'string' ? error : null
}

async function readResponseJson<T>(response: Response): Promise<T> {
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

function createApiError(code: string) {
  const error = new Error(code) as Error & { code: string }
  error.code = code
  return error
}

export function getApiErrorCode(error: unknown) {
  if (!error || typeof error !== 'object') return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}

async function apiRequest<T>(url: string, init: RequestInit | undefined, onUnauthorized: () => Promise<void>) {
  let response: Response

  try {
    response = await fetch(url, { ...init, credentials: 'include' })
  } catch {
    throw createApiError('network')
  }

  if (response.status === 401) {
    await onUnauthorized()
    throw createApiError('unauthorized')
  }

  if (!response.ok) {
    try {
      const payload = (await response.json()) as unknown
      throw createApiError(getErrorCode(payload) ?? 'generic')
    } catch (error) {
      if (getApiErrorCode(error)) throw error
      throw createApiError('generic')
    }
  }

  return readResponseJson<T>(response)
}

export function useEditableContent<Section extends SiteContentSection>(
  section: Section,
  locale: SupportedLocale,
  fallback: SiteContentMap[Section],
  draftRestoredMessage?: string,
) {
  type Content = SiteContentMap[Section]

  const { user, logout } = useAuth()
  const canEdit = user?.role === 'admin' || user?.role === 'moderator'

  // The page never paints the built-in text and then replaces it with the published one.
  // Until the text is known, `ready` is false and pages hide the editable text (keeping its
  // space); it turns true with the cached copy, the loaded copy, or the fallback after
  // CONTENT_WAIT_MS or an API error, so a failing API never leaves a blank block.
  const contentKey = `${section}:${locale}`
  const [state, setState] = useState<ContentState<Content>>(() => initialContentState(contentKey, section, locale, fallback))
  const [editing, setEditing] = useState(false)
  const [draft, setDraftState] = useState<Content | null>(null)
  // The latest draft, ahead of the next render.
  const latestDraft = useRef<Content | null>(null)
  const setDraft = useCallback((next: Content | null) => {
    latestDraft.current = next
    setDraftState(next)
  }, [])
  // The draft this editor last kept in this browser, so it only ever removes its own.
  const keptDraft = useRef<Content | null>(null)
  const [feedback, setFeedback] = useState<EditableFeedback | null>(null)
  const [saving, setSaving] = useState(false)
  if (state.key !== contentKey) {
    // Another language or section: a draft of the old one is never shown, kept or saved as this one.
    setState(initialContentState(contentKey, section, locale, fallback))
    setEditing(false)
    setDraftState(null)
    setFeedback(null)
    setSaving(false)
  }
  const content = state.content
  const ready = state.ready
  // Every edit, cancel, save and change of language or section starts a new generation. A request
  // started under an older generation, or for another section or language, changes nothing when it ends.
  const generation = useRef(0)
  const liveKey = useRef(contentKey)
  // Edit was asked for before the published text of this visit was known: load it, then start.
  // Cancel, save and leaving the page or language end the wait.
  const editWhenLoaded = useRef(false)
  // The published text and version the open draft started from, and which section and language.
  const draftBase = useRef<{ key: string; version: string; content: Content } | null>(null)
  // A kept draft is waiting to be copied or discarded; it is never replaced until then.
  const conflict = useRef<EditableFeedback | null>(null)
  // The draft of a refused save, held here until it is discarded: the browser's copy may be another tab's.
  const refused = useRef<Content | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    liveKey.current = contentKey
    return () => {
      editWhenLoaded.current = false
      draftBase.current = null
      conflict.current = null
      refused.current = null
      latestDraft.current = null
      keptDraft.current = null
      generation.current += 1
    }
  }, [locale, section, contentKey])

  useEffect(() => {
    let cancelled = false
    const words = getMessages(locale).contentEditor

    function showConflict(kept: Content) {
      const shown: EditableFeedback = {
        kind: 'error',
        text: words.draftConflict,
        draft: draftText(kept as object),
        discardLabel: words.cancel,
        onDiscard: () => {
          clearOwnDraft(section, locale, kept)
          refused.current = null
          conflict.current = null
          setFeedback(null)
        },
      }
      conflict.current = shown
      setFeedback(shown)
    }

    // Returns true when a kept draft was found and could not be opened.
    function restoreDraftBackup(published: { key: string; version: string; content: Content } | null) {
      const backup = canEdit ? draftToOpen(refused.current, readDraftBackup<Content>(section, locale)) : null
      const outcome = draftOutcome(backup, published)
      if (backup && published && outcome === 'restore') {
        conflict.current = null
        generation.current += 1
        draftBase.current = published
        keptDraft.current = backup.draft
        setDraft(backup.draft)
        setEditing(true)
        if (draftRestoredMessage) {
          setFeedback({ kind: 'success', text: draftRestoredMessage })
        }
        return false
      }

      draftBase.current = null
      keptDraft.current = null
      setDraft(null)
      setEditing(false)
      if (backup && outcome === 'conflict') {
        showConflict(backup.draft)
        return true
      }
      conflict.current = null
      return false
    }

    const waitTimer = window.setTimeout(() => {
      if (cancelled) return
      setState(settleOnFallback)
    }, CONTENT_WAIT_MS)

    async function load() {
      if (cancelled) return
      setFeedback(null)

      try {
        const { content: loaded, version } = await apiRequest<{ content: Record<string, string>; version?: string }>(
          `/api/content/${locale}/${section}`,
          undefined,
          logout,
        )
        if (cancelled) return
        window.clearTimeout(waitTimer)
        const drawn = drawnContent(section, locale)
        if (drawn && !sameData(drawn, loaded ?? {})) markDrawingStale()
        writePublicCache(section, locale, loaded ?? {})
        const merged = { ...fallback, ...loaded } as Content
        const published = typeof version === 'string' ? { key: contentKey, version, content: merged } : null
        setState((current) => applyLoadedContent(current, merged, canEdit, published?.version ?? null))
        const blocked = restoreDraftBackup(published)
        const editNow = editWhenLoaded.current && canEdit && !blocked && !editingFromBackup()
        editWhenLoaded.current = false
        if (editNow && published) {
          generation.current += 1
          draftBase.current = published
          setDraft({ ...merged })
          setEditing(true)
        } else if (editNow) {
          setFeedback({ kind: 'error', text: words.loadFailed })
        }
      } catch {
        if (cancelled) return
        window.clearTimeout(waitTimer)
        const wanted = editWhenLoaded.current
        editWhenLoaded.current = false
        setState(settleOnFallback)
        const blocked = restoreDraftBackup(null)
        if (wanted && canEdit && !blocked) setFeedback({ kind: 'error', text: words.loadFailed })
      }
    }

    function editingFromBackup() {
      return draftBase.current !== null
    }

    void load()

    return () => {
      cancelled = true
      window.clearTimeout(waitTimer)
    }
  }, [locale, section, contentKey, fallback, logout, canEdit, draftRestoredMessage, reloadCount, setDraft])

  useEffect(() => {
    if (!editing || !draft) return

    function onBeforeUnload(event: BeforeUnloadEvent) {
      const base = draftBase.current
      const latest = latestDraft.current ?? draft
      if (base && latest && !draftWorthKeeping(latest, base.content)) return
      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [editing, draft])

  function startEditing() {
    // A kept draft that cannot be saved stays until it is copied or discarded.
    if (conflict.current) {
      setFeedback(conflict.current)
      return
    }
    generation.current += 1
    const published = editableCopy(state)
    if (published && state.version) {
      draftBase.current = { key: contentKey, version: state.version, content: published }
      setDraft({ ...published })
      setFeedback(null)
      setEditing(true)
      return
    }
    editWhenLoaded.current = true
    setReloadCount((count) => count + 1)
  }

  function cancelEditing() {
    editWhenLoaded.current = false
    generation.current += 1
    if (editing) clearOwnDraft(section, locale, keptDraft.current)
    keptDraft.current = null
    draftBase.current = null
    setDraft(null)
    setEditing(false)
    setFeedback(conflict.current)
  }

  function updateField(key: keyof Content, value: string) {
    // The fields are read-only while a save is out, so what was sent is all there is to save.
    const current = latestDraft.current
    if (!current || saving) return
    const next = { ...current, [key]: value } as Content
    setDraft(next)
    keptDraft.current = persistDraft(section, locale, next, draftBase.current, keptDraft.current)
  }

  async function save(messages: { saveSuccess: string; saveError: string }) {
    // Runs before any await: a waiting edit ends now, so it cannot open after Save was pressed.
    editWhenLoaded.current = false
    const base = draftBase.current
    const sent = latestDraft.current ?? draft
    const decision = saveDecision(sent, base, contentKey)
    if (decision === 'nothing' || !sent || !base) return
    generation.current += 1
    if (decision === 'unchanged') {
      // Nothing was changed, so nothing is written: the editor closes on the text it showed.
      clearOwnDraft(section, locale, keptDraft.current)
      keptDraft.current = null
      draftBase.current = null
      setDraft(null)
      setEditing(false)
      setFeedback(conflict.current)
      return
    }

    // This save belongs to this section and language and to this edit. If the editor has moved on
    // when it ends (another language, another edit), its result changes nothing on screen.
    const started: EditStamp = { key: contentKey, generation: generation.current }
    const isCurrent = () => completionIsCurrent(started, { key: liveKey.current, generation: generation.current })
    setSaving(true)
    setFeedback(null)

    try {
      const { content: saved, version } = await apiRequest<{ content: Record<string, string>; version?: string }>(
        `/api/content/${locale}/${section}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'If-Match': `"${base.version}"` },
          body: JSON.stringify(sent),
        },
        logout,
      )
      // The saved text is the published text of the section and language it was sent for.
      writePublicCache(section, locale, saved ?? {})
      if (!isCurrent()) {
        clearOwnDraft(section, locale, sent)
        return
      }
      const merged = { ...fallback, ...saved } as Content
      setState((current) => applySavedContent(current, started.key, merged, version ?? null))
      clearOwnDraft(section, locale, sent)
      keptDraft.current = null
      draftBase.current = null
      setDraft(null)
      setEditing(false)
      setFeedback({ kind: 'success', text: messages.saveSuccess })
    } catch (error) {
      // A refused save keeps its draft in this browser for copying (it was kept as it was typed).
      if (!isCurrent()) return
      const code = getApiErrorCode(error)
      if (code === 'content_changed') {
        // Someone saved newer text since this draft started. Keep the draft for copying, show the
        // newer text, and never send this draft again.
        refused.current = sent
        keptDraft.current = null
        draftBase.current = null
        setDraft(null)
        setEditing(false)
        setReloadCount((count) => count + 1)
      } else if (code !== 'unauthorized') {
        setFeedback({ kind: 'error', text: messages.saveError })
      }
    } finally {
      if (isCurrent()) setSaving(false)
    }
  }

  // Class for the element that holds editable text: hides it (keeping its space) until ready.
  const pendingClass = ready ? '' : ' content-pending'

  return { canEdit, content, ready, pendingClass, editing, draft, startEditing, cancelEditing, updateField, save, saving, feedback }
}
