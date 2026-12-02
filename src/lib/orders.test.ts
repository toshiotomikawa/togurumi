import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readHidden, saveHidden } from './orders'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  } as unknown as Storage
}

test('customer names start hidden and the choice is kept for the tab', () => {
  const storage = memoryStorage()
  assert.equal(readHidden(() => storage), true, 'a fresh tab hides names')
  saveHidden(false, () => storage)
  assert.equal(readHidden(() => storage), false)
  saveHidden(true, () => storage)
  assert.equal(readHidden(() => storage), true)
})

test('blocked storage still hides names and never throws', () => {
  const blocked = () => {
    throw new Error('SecurityError')
  }
  assert.equal(readHidden(blocked), true)
  assert.doesNotThrow(() => saveHidden(false, blocked))
})
