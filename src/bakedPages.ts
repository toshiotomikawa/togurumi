import { createElement, lazy, type ComponentType } from 'react'

/**
 * Pages the build also draws into the HTML (build/bakeShell.mjs). Each loads on demand like any
 * other page, but once its code is in, it renders at once instead of suspending, so the app can
 * take over a drawn page without blanking it while the page's code arrives.
 */
export function bakedPage(load: () => Promise<{ default: ComponentType }>) {
  let loaded: ComponentType | undefined
  const loadOnce = () => load().then((module) => {
    loaded = module.default
    return module
  })
  const Lazy = lazy(loadOnce)
  const Page = () => createElement(loaded ?? Lazy)
  // True once the code is in; one retry covers a dropped connection.
  const preload = () => loadOnce().catch(loadOnce).then(() => true, () => false)
  return { Page, preload }
}

const journal = bakedPage(() => import('./pages/JournalPage'))
const contact = bakedPage(() => import('./pages/ContactPage'))
const privacy = bakedPage(() => import('./pages/PrivacyPolicyPage'))

export const JournalPage = journal.Page
export const ContactPage = contact.Page
export const PrivacyPolicyPage = privacy.Page

const byPath: Record<string, () => Promise<boolean>> = {
  '/journal': journal.preload,
  '/contact': contact.preload,
  '/privacy': privacy.preload,
}

export function isBakedPage(path: string) {
  return Object.hasOwn(byPath, path)
}

/**
 * Loads the code of the drawn page at this path, if it is one; anything else resolves at once.
 * False when the code could not be loaded.
 */
export function preloadBakedPage(path: string): Promise<boolean> {
  return byPath[path]?.() ?? Promise.resolve(true)
}
