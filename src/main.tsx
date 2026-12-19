import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import './pages/home-v5.css'
import './pages/studio-v5.css'
import './pages/atelier-v6.css'
import App from './App.tsx'
import AuthProvider from './components/AuthProvider.tsx'
import CartProvider from './components/CartProvider.tsx'
import LocaleProvider from './components/LocaleProvider.tsx'
import ThemeProvider from './components/ThemeProvider.tsx'
import { isBakedPage, preloadBakedPage } from './bakedPages.ts'

const root = document.getElementById('root')!

const start = () => createRoot(root).render(
  <StrictMode>
    <LocaleProvider>
      <ThemeProvider>
        <AuthProvider>
          <CartProvider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </CartProvider>
        </AuthProvider>
      </ThemeProvider>
    </LocaleProvider>
  </StrictMode>,
)

// A journal, contact or privacy page the build drew into the HTML stays on screen until the app
// can draw the same page, so that page's code is loaded first; if it cannot be loaded, the drawn
// page and its links stay rather than a blank page. Every other visit starts at once.
if (root.firstElementChild && isBakedPage(location.pathname)) {
  void preloadBakedPage(location.pathname).then((ok) => {
    if (ok) start()
  })
} else {
  start()
}
