// Lets tests import components that import images and other files the way Vite does:
// each such import becomes its file name instead of a module Node cannot load.
import { register } from 'node:module'

const hook = `
export async function load(url, context, next) {
  if (/\\.(avif|gif|jpe?g|mp4|png|svg|webm|webp|woff2)$/.test(url)) {
    return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(new URL(url).pathname.split('/').pop()) }
  }
  return next(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(hook))
