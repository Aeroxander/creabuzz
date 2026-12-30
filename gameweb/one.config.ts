import type { OneProjectOptions } from 'one'

export default {
  app: {
    name: 'Creaton Gameweb',
    scheme: 'creaton-gameweb',
    url: 'https://creaton.io',
  },
  // The port starts as a web app. One/game native targets are the next step once the web flow is complete.
  native: false,
  // The open-air art study authors custom TypeGPU light/wind hooks.
  typegpu: true,
  web: { defaultRenderMode: 'spa' },
} satisfies OneProjectOptions
