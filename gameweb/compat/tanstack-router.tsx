/**
 * Small TanStack Router -> One router shim for the ported Creaton screens. The original screens keep their routing
 * calls; this maps paths, params and search onto One's Link/useRouter so the UI code can move without a second router.
 */
import {
  Link as OneLink,
  Slot,
  useParams as useOneParams,
  usePathname,
  useRouter as useOneRouter,
  useSearchParams,
} from "one";
import type { ComponentType, ReactNode } from "react";

type NavigateOptions = {
  to: string;
  params?: Record<string, unknown>;
  search?: Record<string, unknown>;
  replace?: boolean;
};

function encodeSearch(search: Record<string, unknown> | undefined): string {
  if (!search) return "";
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null || value === false) continue;
    if (Array.isArray(value)) {
      for (const item of value) out.append(key, String(item));
    } else out.set(key, String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : "";
}

export function hrefFor(
  to: string,
  params?: Record<string, unknown>,
  search?: Record<string, unknown>,
): string {
  let path = to;
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      path = path.replace(`$${key}`, encodeURIComponent(String(value)));
      path = path.replace(`[${key}]`, encodeURIComponent(String(value)));
    }
  }
  return `${path}${encodeSearch(search)}`;
}

export function Link({
  to,
  params,
  search,
  children,
  ...rest
}: {
  to: string;
  params?: Record<string, unknown>;
  search?: Record<string, unknown>;
  children?: ReactNode;
  [key: string]: unknown;
}) {
  return (
    <OneLink href={hrefFor(to, params, search) as never} {...rest}>
      {children as ReactNode}
    </OneLink>
  );
}

export function useNavigate() {
  const router = useOneRouter();
  return (options: string | NavigateOptions) => {
    if (typeof options === "string") return router.push(options);
    const href = hrefFor(options.to, options.params, options.search);
    return options.replace ? router.replace(href) : router.push(href);
  };
}

export function useRouter() {
  const router = useOneRouter();
  return {
    navigate: (options: string | NavigateOptions) => {
      if (typeof options === "string") return router.push(options);
      const href = hrefFor(options.to, options.params, options.search);
      return options.replace ? router.replace(href) : router.navigate(href);
    },
    history: { back: () => router.back() },
    push: router.push,
    replace: router.replace,
    back: router.back,
  };
}

export function useRouterState<T = string>({
  select,
}: {
  select?: (state: {
    location: { pathname: string; searchStr: string };
  }) => T;
} = {}): T {
  const pathname = usePathname();
  const params = useSearchParams();
  const searchStr = params.toString();
  const state = { location: { pathname, searchStr } };
  return (select ? select(state) : pathname) as T;
}

export function useParams<T extends Record<string, string>>(): T {
  return useOneParams() as T;
}

export function useSearch<T = Record<string, string>>(): T {
  const params = useSearchParams();
  return Object.fromEntries(params.entries()) as T;
}

export function Outlet() {
  return <Slot />;
}

/** TanStack's createLink for custom anchor components. The ported ButtonLink accepts an href and renders an anchor. */
export function createLink<P extends object>(Component: ComponentType<P>) {
  return function CompatLink({
    to,
    params,
    search,
    ...rest
  }: {
    to: string;
    params?: Record<string, unknown>;
    search?: Record<string, unknown>;
  } & P) {
    return (
      <Component
        {...(rest as P)}
        href={hrefFor(to, params, search)}
      />
    );
  };
}
