import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  buySealedPost,
  getSealedConfig,
  getSealedPostStatus,
  getSealedPosts,
  publishSealedPost,
  type SealedConfig,
  type SealedPost,
  type SealedPostStatus,
  unlockSealedPost,
} from "@/shared/api/sealed";

// creabuzz: React Query hooks for sealed (paid) posts.

export const sealedQueryKeys = {
  config: ["sealed-config"] as const,
  posts: ["sealed-posts"] as const,
  status: (eventId: string) => ["sealed-status", eventId] as const,
  unlocked: (eventId: string) => ["sealed-unlocked", eventId] as const,
};

export function useSealedConfigQuery() {
  return useQuery<SealedConfig>({
    queryKey: sealedQueryKeys.config,
    queryFn: getSealedConfig,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useSealedPostsQuery(enabled: boolean) {
  return useQuery<SealedPost[]>({
    queryKey: sealedQueryKeys.posts,
    queryFn: () => getSealedPosts({ limit: 50 }),
    enabled,
    staleTime: 15_000,
    refetchInterval: enabled ? 60_000 : false,
  });
}

/**
 * Listing and access for one post. While a payment is settling (paid at
 * `latest` but not yet at `safe`, which key servers read), polls every 10s.
 */
export function useSealedStatusQuery(eventId: string, enabled: boolean) {
  return useQuery<SealedPostStatus>({
    queryKey: sealedQueryKeys.status(eventId),
    queryFn: () => getSealedPostStatus(eventId),
    enabled,
    staleTime: 30_000,
    retry: 1,
    refetchInterval: (query) => {
      const s = query.state.data;
      return s?.access_latest && !s.access_safe && !s.unlocked ? 10_000 : false;
    },
  });
}

export function useSealedBuyMutation(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (maxPrice: string) => buySealedPost(eventId, maxPrice),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: sealedQueryKeys.status(eventId),
      }),
  });
}

export function useSealedUnlockMutation(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unlockSealedPost(eventId),
    onSuccess: (result) => {
      queryClient.setQueryData(sealedQueryKeys.unlocked(eventId), result);
    },
  });
}

export function useSealedPublishMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: publishSealedPost,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: sealedQueryKeys.posts }),
  });
}
