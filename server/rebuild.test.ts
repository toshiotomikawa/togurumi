import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import express from 'express'
import app from './index.js'
import { rebuildAfterSuccess, requestRebuild } from './rebuild.js'

const HOOK = 'https://hooks.example/deploy/secret-token-123'

test('without VERCEL_DEPLOY_HOOK_URL nothing is sent', async () => {
  const calls: unknown[] = []
  const result = requestRebuild({}, async (...args: unknown[]) => { calls.push(args); return new Response(null) })
  await result
  assert.equal(calls.length, 0)
})

test('with the variable set, one POST goes to that address', async () => {
  const calls: { url: string; method?: string }[] = []
  await requestRebuild({ VERCEL_DEPLOY_HOOK_URL: HOOK }, async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method })
    return new Response('{}', { status: 201 })
  })
  assert.deepEqual(calls, [{ url: HOOK, method: 'POST' }])
})

test('a failing hook is logged without its address and never throws', async () => {
  const logged: string[] = []
  const log = (...parts: unknown[]) => { logged.push(parts.map(String).join(' ')) }
  await requestRebuild({ VERCEL_DEPLOY_HOOK_URL: HOOK }, async () => { throw new TypeError(`fetch failed for ${HOOK}`, { cause: { code: 'ENOTFOUND' } }) }, log)
  await requestRebuild({ VERCEL_DEPLOY_HOOK_URL: HOOK }, async () => new Response(`bad ${HOOK}`, { status: 500 }), log)
  assert.equal(logged.length, 2)
  for (const line of logged) {
    assert.ok(!line.includes('hooks.example') && !line.includes('secret-token'), line)
  }
  assert.match(logged[0], /ENOTFOUND/)
  assert.match(logged[1], /500/)
})

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}`
}

const close = (server: http.Server) => new Promise<void>((resolve) => server.close(() => resolve()))

test('a successful save asks for a rebuild after replying, a failed save does not, and a slow hook never delays the reply', async () => {
  const hits: number[] = []
  const hook = http.createServer((_req, res) => {
    hits.push(Date.now())
    setTimeout(() => res.end('{}'), 1500)
  })
  const hookUrl = await listen(hook)
  const site = express()
  site.put('/ok', rebuildAfterSuccess, (_req, res) => { res.json({ saved: true }) })
  site.put('/fail', rebuildAfterSuccess, (_req, res) => { res.status(400).json({ error: 'invalid_content' }) })
  const server = http.createServer(site)
  const base = await listen(server)
  const before = process.env.VERCEL_DEPLOY_HOOK_URL
  process.env.VERCEL_DEPLOY_HOOK_URL = hookUrl + '/hook'
  try {
    const failed = await fetch(base + '/fail', { method: 'PUT' })
    assert.equal(failed.status, 400)
    const started = Date.now()
    const saved = await fetch(base + '/ok', { method: 'PUT' })
    assert.equal(saved.status, 200)
    assert.deepEqual(await saved.json(), { saved: true })
    assert.ok(Date.now() - started < 1000, 'the reply does not wait for the hook')
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(hits.length, 1, 'only the successful save asked for a rebuild')
  } finally {
    if (before === undefined) delete process.env.VERCEL_DEPLOY_HOOK_URL
    else process.env.VERCEL_DEPLOY_HOOK_URL = before
    await close(server)
    hook.closeAllConnections()
    await close(hook)
  }
})

type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } }

test('every change to journal posts or site texts asks for a rebuild, and reads do not', () => {
  const stack = (app as unknown as { router: { stack: Layer[] } }).router.stack
  const routes = stack.filter((layer) => layer.route).map((layer) => layer.route!)
  const usesRebuild = (path: string, method: string) => {
    const route = routes.find((candidate) => candidate.path === path && candidate.methods[method])
    assert.ok(route, `${method} ${path} exists`)
    return route.stack.some((step) => step.handle === rebuildAfterSuccess)
  }
  for (const [method, path] of [
    ['post', '/api/journal'],
    ['put', '/api/journal/:id'],
    ['delete', '/api/journal/:id'],
    ['patch', '/api/journal/:id/archive'],
    ['put', '/api/content/:locale/:section'],
  ]) assert.ok(usesRebuild(path, method), `${method} ${path}`)
  for (const [method, path] of [
    ['get', '/api/content/:locale/:section'],
    ['get', '/api/public/journal'],
    ['put', '/api/faq/:locale'],
  ]) assert.ok(!usesRebuild(path, method), `${method} ${path}`)
})
