/**
 * What a video in a post needs to know about the page: whether it is near the screen (to start reading its list),
 * whether most of it is on screen (to play or pause it), and whether the person asked for less motion.
 */

import { useEffect, useState } from "react";

/** Near the screen: within this of the viewport, so the list is read just before it is needed. */
const NEAR_MARGIN = "400px";
/** On screen: at least this share of the player is visible. */
const IN_VIEW_SHARE = 0.5;

/**
 * True once `element` has come within a margin of the screen; stays true. True at once where the browser cannot
 * tell.
 */
export function useNearScreen(element: Element | null): boolean {
  const [near, setNear] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (near || !element) return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: NEAR_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, element]);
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
