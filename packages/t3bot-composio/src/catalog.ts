/** Toolkit catalog: mapping Composio's answer to `Toolkit`, grouping, search, and a cache. */
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

import type { Toolkit, ToolkitCategory, ToolkitConnectMode, ToolkitJson } from "./schemas.ts";

const OAUTH_SCHEMES = new Set(["OAUTH1", "OAUTH2", "DCR_OAUTH", "S2S_OAUTH2"]);

export const connectModeOf = (toolkit: {
  readonly noAuth: boolean;
  readonly authSchemes: ReadonlyArray<string>;
  readonly managedAuthSchemes: ReadonlyArray<string>;
}): ToolkitConnectMode => {
  if (toolkit.noAuth || toolkit.authSchemes.length === 0) return "none";
  if (toolkit.managedAuthSchemes.length > 0) return "oauth";
  if (toolkit.authSchemes.some((scheme) => !OAUTH_SCHEMES.has(scheme.toUpperCase()))) {
    return "credentials";
  }
  return "own-oauth-app";
};

export const toToolkit = (json: ToolkitJson): Toolkit => {
  const authSchemes = json.auth_schemes ?? [];
  const managedAuthSchemes = json.composio_managed_auth_schemes ?? [];
  return {
    slug: json.slug,
    name: json.name,
    description: json.meta?.description ?? "",
    logo: json.meta?.logo ?? null,
    categories: json.meta?.categories ?? [],
    toolsCount: json.meta?.tools_count ?? null,
    authSchemes,
    managedAuthSchemes,
    connectMode: connectModeOf({
      noAuth: json.no_auth === true,
      authSchemes,
      managedAuthSchemes,
    }),
  };
};

export const OTHER_CATEGORY: ToolkitCategory = { id: "other", name: "Other" };

export interface ToolkitGroup {
  readonly category: ToolkitCategory;
  readonly toolkits: ReadonlyArray<Toolkit>;
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name, "en", { sensitivity: "base" });

/** A toolkit sits in every category it lists; uncategorized ones go to "Other", last. */
export const groupToolkitsByCategory = (
  toolkits: ReadonlyArray<Toolkit>,
): ReadonlyArray<ToolkitGroup> => {
  const groups = new Map<string, { category: ToolkitCategory; toolkits: Toolkit[] }>();
  for (const toolkit of toolkits) {
    const categories = toolkit.categories.length > 0 ? toolkit.categories : [OTHER_CATEGORY];
    for (const category of categories) {
      const group = groups.get(category.id) ?? { category, toolkits: [] };
      group.toolkits.push(toolkit);
      groups.set(category.id, group);
    }
  }
  return [...groups.values()]
    .map((group) => ({ category: group.category, toolkits: group.toolkits.toSorted(byName) }))
    .toSorted((left, right) => {
      if (left.category.id === OTHER_CATEGORY.id) return 1;
      if (right.category.id === OTHER_CATEGORY.id) return -1;
      return byName(left.category, right.category);
    });
};

/** Every word must match the name, slug, description, or a category name. */
export const searchToolkits = (
  toolkits: ReadonlyArray<Toolkit>,
  query: string,
): ReadonlyArray<Toolkit> => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return toolkits;
  return toolkits.filter((toolkit) => {
    const haystack = [
      toolkit.name,
      toolkit.slug,
      toolkit.description,
      ...toolkit.categories.map((category) => category.name),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
};

export const DEFAULT_CATALOG_TTL = Duration.hours(6);

export interface CachedValue<A, E> {
  /** Returns the cached value for `cacheKey` while fresh; otherwise runs `load` once. */
  readonly get: (cacheKey: string, load: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  readonly invalidate: Effect.Effect<void>;
}

/**
 * One value per server, keyed by a fingerprint of the API key so a new key never sees the old
 * key's catalog. Concurrent callers share one load; failures are not cached.
 */
export const makeCachedValue = Effect.fn("CachedValue.make")(function* <A, E>(
  ttl: Duration.Input = DEFAULT_CATALOG_TTL,
): Effect.fn.Return<CachedValue<A, E>> {
  const ttlMillis = Duration.toMillis(ttl);
  const state = yield* Ref.make<
    { readonly cacheKey: string; readonly at: number; readonly value: A } | undefined
  >(undefined);
  const loading = yield* Semaphore.make(1);
  const fresh = Effect.fn("CachedValue.fresh")(function* (cacheKey: string) {
    const now = yield* Clock.currentTimeMillis;
    const current = yield* Ref.get(state);
    return current !== undefined && current.cacheKey === cacheKey && now - current.at < ttlMillis
      ? current
      : undefined;
  });
  return {
    get: (cacheKey, load) =>
      fresh(cacheKey).pipe(
        Effect.flatMap((hit) =>
          hit !== undefined
            ? Effect.succeed(hit.value)
            : loading.withPermits(1)(
                fresh(cacheKey).pipe(
                  Effect.flatMap((again) =>
                    again !== undefined
                      ? Effect.succeed(again.value)
                      : load.pipe(
                          Effect.tap((value) =>
                            Clock.currentTimeMillis.pipe(
                              Effect.flatMap((at) => Ref.set(state, { cacheKey, at, value })),
                            ),
                          ),
                        ),
                  ),
                ),
              ),
        ),
      ),
    invalidate: Ref.set(state, undefined),
  };
});
