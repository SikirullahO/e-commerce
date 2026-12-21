"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Monitor } from "lucide-react";
import {
  apiErrorMessage,
  fetchSessions,
  signOutDevice,
  signOutOtherDevices,
} from "apps/user-ui/src/api/commerce";

const KEY = ["signed-in-devices"];
const when = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(iso));

/**
 * The devices this account is signed in on. Signing a device out takes
 * effect on its next request; changing the password signs out the others.
 */
const DevicesPanel = () => {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: KEY, queryFn: fetchSessions });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const one = useMutation({ mutationFn: signOutDevice, onSettled: refresh });
  const others = useMutation({ mutationFn: signOutOtherDevices, onSettled: refresh });
  const busy = one.isPending || others.isPending;
  const error = one.error ?? others.error;

  if (sessions.isError) {
    return <p role="alert" className="text-red-600">{apiErrorMessage(sessions.error, "Your devices could not be loaded.")}</p>;
  }
  if (!sessions.data) return <Loader2 className="animate-spin" aria-label="Loading your devices" />;
  const otherCount = sessions.data.filter((session) => !session.current).length;

  return (
    <section aria-labelledby="devices-heading" className="space-y-4">
      <div>
        <h2 id="devices-heading" className="text-lg font-semibold">
          Signed-in devices
        </h2>
        <p className="text-sm text-gray-600">
          Where your account is signed in now. If you see a device you don&apos;t recognise, sign it out and change your password.
        </p>
      </div>

      <ul className="divide-y rounded-lg border">
        {sessions.data.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex items-start gap-3">
              <Monitor size={20} className="mt-0.5 text-gray-500" aria-hidden />
              <div>
                <p className="font-medium">
                  {session.device}
                  {session.current && (
                    <span className="ml-2 rounded bg-green-100 px-2 py-0.5 text-xs font-normal text-green-800">This device</span>
                  )}
                </p>
                <p className="text-sm text-gray-600">
                  Signed in {when(session.signedInAt)} · Last active {when(session.lastActiveAt)}
                </p>
              </div>
            </div>
            {!session.current && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  others.reset();
                  one.mutate(session.id);
                }}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-60"
                aria-label={`Sign out ${session.device}, signed in ${when(session.signedInAt)}`}
              >
                Sign out
              </button>
            )}
          </li>
        ))}
      </ul>

      {otherCount > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (!window.confirm(`Sign out ${otherCount === 1 ? "the other device" : `all ${otherCount} other devices`}?`)) return;
            one.reset();
            others.mutate();
          }}
          className="rounded-lg bg-[#010f1c] px-4 py-2 text-sm text-white hover:bg-[#0989FF] disabled:opacity-60"
        >
          {others.isPending ? "Signing out…" : "Sign out all other devices"}
        </button>
      )}
      <p role="status" className="text-sm text-green-700">
        {others.isSuccess ? `Signed out ${others.data === 1 ? "1 device" : `${others.data} devices`}.` : one.isSuccess ? "That device was signed out." : ""}
      </p>
      {error && <p role="alert" className="text-sm text-red-600">{apiErrorMessage(error, "That device could not be signed out.")}</p>}
    </section>
  );
};

export default DevicesPanel;
