/**
 * What a video in a post needs to know about the page: whether it is near the screen (to start reading its list),
 * whether most of it is on screen (to play or pause it), and whether the person asked for less motion.
 */

import { useEffect, useState } from "react";

/** Near the screen: within this of the viewport, so the list is read just before it is needed. */
const NEAR_MARGIN = "400px";
/** On screen: at least this share of the player is visible. */
const IN_VIEW_SHARE = 0.5;

/** The nearest ancestor of `element` that scrolls up and down by itself, or null when the page itself scrolls. */
function scrollerOf(element: Element): Element | null {
  for (let up = element.parentElement; up; up = up.parentElement) {
    const { overflowY } = getComputedStyle(up);
    if (overflowY === "auto" || overflowY === "scroll") return up;
  }
  return null;
}

/**
 * True once `element` has come within `margin` (a CSS margin; by default `NEAR_MARGIN`) of the screen; stays true. True
 * at once where the browser cannot tell.
 *
 * A margin reaches past the edge of the page, not past the edge of a box the page scrolls inside: an element below the
 * fold of such a box is clipped by it, however large the margin. With `inScroller`, the margin is measured from the
 * edges of the nearest scrolling ancestor instead, so the app's own feed (which scrolls inside the page) reaches ahead too.
 */
export function useNearScreen(
  element: Element | null,
  options: { margin?: string; inScroller?: boolean } = {},
): boolean {
  const { margin = NEAR_MARGIN, inScroller = false } = options;
  const [near, setNear] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (near || !element) return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some((entry) => entry.isIntersecting)) setNear(true);
      },
      {
        rootMargin: margin,
        ...(inScroller ? { root: scrollerOf(element) } : {}),
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, element, margin, inScroller]);
  return near;
}

/** Whether at least half of `element` is on screen now. False where the browser cannot tell, so nothing plays by itself. */
export function useInView(element: Element | null): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (seen) => {
        const last = seen[seen.length - 1];
        if (last)
          setInView(
            last.isIntersecting && last.intersectionRatio >= IN_VIEW_SHARE,
          );
      },
      { threshold: [0, IN_VIEW_SHARE] },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return inView;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Whether the person asked their device for less motion, following changes while the page is open. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () =>
      typeof matchMedia === "function" && matchMedia(REDUCED_MOTION).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(REDUCED_MOTION);
    const changed = () => setReduced(query.matches);
    changed();
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  return reduced;
}
