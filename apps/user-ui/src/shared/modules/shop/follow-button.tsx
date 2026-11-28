"use client";

import Link from "next/link";
import React from "react";
import { Heart, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchFollowState, setFollowing, Shop } from "apps/user-ui/src/api/shops";
import useUser from "apps/user-ui/src/hooks/useUser";

/** Follow/unfollow for signed-in buyers; visitors are offered sign-in instead. */
const FollowButton = ({ shop }: { shop: Shop }) => {
  const { user, isLoading: userLoading } = useUser();
  const queryClient = useQueryClient();
  const queryKey = ["shop-follow", shop.id];

  const state = useQuery({
    queryKey,
    queryFn: () => fetchFollowState(shop.id),
    enabled: Boolean(user),
  });

  const toggle = useMutation({
    mutationFn: (follow: boolean) => setFollowing(shop.id, follow),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKey, next);
      queryClient.setQueryData<Shop>(["shop", shop.id], (current) =>
        current ? { ...current, followerCount: next.followerCount } : current,
      );
    },
  });

  if (userLoading) return null;
  if (!user) {
    return (
      <Link
        href="/login"
        className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
      >
        <Heart size={16} aria-hidden="true" /> Sign in to follow
      </Link>
    );
  }

  const following = state.data?.following ?? false;
  const busy = state.isLoading || toggle.isPending;
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        aria-pressed={following}
        disabled={busy}
        onClick={() => toggle.mutate(!following)}
        className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition disabled:opacity-60 ${
          following
            ? "border border-blue-600 text-blue-700 bg-white hover:bg-blue-50"
            : "bg-blue-600 text-white hover:bg-blue-700"
        }`}
      >
        {toggle.isPending ? (
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        ) : (
          <Heart size={16} fill={following ? "currentColor" : "none"} aria-hidden="true" />
        )}
        {following ? "Following" : "Follow"}
      </button>
      {toggle.isError && (
        <p role="alert" className="text-xs text-red-600">
          That did not work. Please try again.
        </p>
      )}
    </div>
  );
};

export default FollowButton;
