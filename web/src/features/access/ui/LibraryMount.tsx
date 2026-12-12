/**
 * Where "My library" joins the portfolio page. This file is in the page's first load, so it stays light: it decides whether
 * the library is offered at all (the build names a sales contract on the pot's network) and loads its own chunk only then.
 */

import { lazy, Suspense } from "react";

import { accessSalesNetwork } from "../lib/access-network";

const Library = lazy(() => import("./Library"));

/** Whether this build offers the library: nothing is loaded for any other build. */
export function libraryOffered(): boolean {
  return accessSalesNetwork() !== null;
}

/** The library, loaded on first use; nothing is drawn while it loads. */
export function LibraryMount() {
  return (
    <Suspense fallback={null}>
      <Library />
    </Suspense>
  );
}
