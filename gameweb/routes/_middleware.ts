import { createMiddleware, setResponseHeaders } from 'one'

/** Match the relay's app headers: the Godot/WASM iframe needs SharedArrayBuffer and cross-origin isolation. */
export default createMiddleware(async ({ next }) => {
  setResponseHeaders((headers) => {
    headers.set('Cross-Origin-Opener-Policy', 'same-origin')
    headers.set('Cross-Origin-Embedder-Policy', 'credentialless')
  })
  return await next()
})
