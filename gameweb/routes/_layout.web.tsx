import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '../src/styles/app.css'
import { registerPasskeySigner } from '../src/core/account/passkey-identity.ts'
import { existingUserPubkey, importIdentity } from '../src/core/client/identity.ts'
import { relayHttpBaseUrl } from '../src/core/client/relay-url.ts'
import { loadServerSettings } from '../src/core/client/server-settings.ts'
import { timedFetchStreamed } from '../src/core/client/timed-fetch.ts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Head, Slot } from 'one'
import { useEffect, useState } from 'react'
import { AppNav } from '../components/AppNav'
import { ToastProvider } from '../src/ui/toast'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      networkMode: 'always',
      gcTime: 5 * 60_000,
    },
    mutations: { networkMode: 'always' },
  },
})

/** Read the server settings once before drawing game screens, just as the original app does. */
async function bootstrap(): Promise<void> {
  // The dev server runs on localhost while the relay and Play services live on creaton.io. Use the production relay
  // for this origin (the old app uses same-origin); the production CORS allows the dev origin while we try the port.
  if (typeof window !== 'undefined') {
    const local = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    if (local && !window.localStorage.getItem('buzz.relayUrl')) {
      window.localStorage.setItem('buzz.relayUrl', 'wss://creaton.io')
    }
    // Optional local demo identity: a throwaway member key supplied by .env.local, never committed or bundled for a
    // production host. Lets the localhost port open signed in without a recovery key.
    const demo = process.env.ONE_PUBLIC_GAME_WEB_DEMO_KEY
    if (local && !existingUserPubkey() && demo) {
      try {
        importIdentity(demo)
      } catch {
        // A bad demo key just leaves the visitor signed out.
      }
    }
  }
  await Promise.race([
    registerPasskeySigner().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 3000)),
  ])
  await loadServerSettings(async () => {
    const response = await timedFetchStreamed(`${relayHttpBaseUrl()}/info`, {
      headers: { Accept: 'application/nostr+json' },
      signal: AbortSignal.timeout(3000),
    })
    return response.ok ? response.json() : null
  })
}

export default function RootLayout() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    void bootstrap().finally(() => setReady(true))
  }, [])
  return (
    <html className="retro" lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta content="width=device-width, initial-scale=1, viewport-fit=cover" name="viewport" />
        <meta content="#1e0b37" name="theme-color" />
        <link href="/assets/icons/mark.svg" rel="icon" type="image/svg+xml" />
        <link href="/assets/icons/apple-touch-icon.png" rel="apple-touch-icon" />
        <link href="/assets/manifest.webmanifest" rel="manifest" />
        <title>Creaton</title>
      </head>
      <body>
        <div aria-hidden="true" className="app-bg" />
        {ready ? (
          <QueryClientProvider client={queryClient}>
            <ToastProvider>
              <AppNav />
              <Slot />
            </ToastProvider>
          </QueryClientProvider>
        ) : (
          <main className="screen mx-auto flex min-h-dvh max-w-lg items-center justify-center">
            <p className="text-sm text-muted">Opening Creaton…</p>
          </main>
        )}
      </body>
    </html>
  )
}
