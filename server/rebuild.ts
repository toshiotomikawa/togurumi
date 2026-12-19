import type express from 'express'

/**
 * Asks Vercel for a new build, so pages drawn at build time (build/bakeShell.mjs) show what was
 * just published to first-time visitors too. Sends one POST to VERCEL_DEPLOY_HOOK_URL, and does
 * nothing without it. No queue is needed: Vercel cancels earlier builds started by the same hook.
 * A failure is logged without the address (it works as a secret) and never reaches the caller.
 */
export function requestRebuild(
  env: Record<string, string | undefined> = process.env,
  send: typeof fetch = fetch,
  log: (...parts: unknown[]) => void = console.warn,
): Promise<void> {
  const hook = env.VERCEL_DEPLOY_HOOK_URL?.trim()
  if (!hook) return Promise.resolve()
  return Promise.resolve()
    .then(() => send(hook, { method: 'POST', signal: AbortSignal.timeout(10_000) }))
    .then((response) => {
      if (!response.ok) log(`rebuild request failed: status ${response.status}`)
    })
    .catch((error: unknown) => {
      const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code
      const name = error instanceof Error ? error.name : 'Error'
      log(`rebuild request failed: ${typeof cause === 'string' ? cause : name}`)
    })
}

// On Vercel a function may be paused once it has replied; this keeps it running until the
// request is sent, the same hook @vercel/functions' waitUntil uses. Elsewhere it does nothing.
function keepAlive(work: Promise<void>) {
  const context = (globalThis as Record<symbol, { get?: () => { waitUntil?: (promise: Promise<unknown>) => void } } | undefined>)[
    Symbol.for('@vercel/request-context')
  ]
  context?.get?.()?.waitUntil?.(work)
}

/** Route step: once a change has been saved and answered (2xx), ask for a rebuild. */
export function rebuildAfterSuccess(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.on('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 300) keepAlive(requestRebuild())
  })
  next()
}
