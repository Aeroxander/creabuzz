// deno-lint-ignore-file
/* eslint-disable */
// biome-ignore: needed import
import type { OneRouter } from 'one'

declare module 'one' {
  export namespace OneRouter {
    export interface __routes<T extends string = string> extends Record<string, unknown> {
      StaticRoutes:
        | `/`
        | `/hosting`
        | `/lab/assets`
        | `/lab/blender`
        | `/lab/engine`
        | `/lab/gallery`
        | `/lab/moderation`
        | `/lab/one-game`
        | `/lab/play`
        | `/lab/town`
        | `/lab/vale`
        | `/lab/world`
        | `/make`
        | `/play`
        | `/studio`
        | `/welcome`
        | `/you`
      DynamicRoutes:
        | `/g/${OneRouter.SingleRoutePart<T>}`
        | `/post/${OneRouter.SingleRoutePart<T>}`
        | `/room/${OneRouter.SingleRoutePart<T>}`
        | `/u/${OneRouter.SingleRoutePart<T>}`
      DynamicRouteTemplate:
        | `/g/[ref]`
        | `/post/[id]`
        | `/room/[id]`
        | `/u/[pubkey]`
      IsTyped: true
      RouteTypes: {
        "/g/[ref]": RouteInfo<{ "ref": string }, "/g/[ref]">
        "/post/[id]": RouteInfo<{ "id": string }, "/post/[id]">
        "/room/[id]": RouteInfo<{ "id": string }, "/room/[id]">
        "/u/[pubkey]": RouteInfo<{ "pubkey": string }, "/u/[pubkey]">
      }
    }
  }
}

type RouteInfo<Params extends object, Path extends string> = {
  Params: Params
  LoaderProps: import('one').LoaderProps<Params, OneRouter.LoaderSearchParams<Path>>
}