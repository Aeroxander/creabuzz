/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly [key: string]: unknown
  readonly VITE_RELAY_URL?: string
  readonly VITE_CREATON_CHAIN_ID?: string
  readonly VITE_CREATON_ITEM_STORE?: string
  readonly VITE_CREATON_ITEM_RPC_URL?: string
  readonly VITE_CREATON_LAUNCHER?: string
  readonly VITE_CREATON_DOLLAR?: string
}

declare namespace NodeJS {
  interface ProcessEnv {
    readonly ONE_PUBLIC_GAME_WEB_DEMO_KEY?: string
  }
}
