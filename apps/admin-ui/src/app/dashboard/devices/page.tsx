"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Loader2, Monitor } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";

/**
 * The devices this admin's account is signed in on, with sign-out for one
 * device or all the others. Signing out takes effect on that device's next
 * request.
 */

interface Device {
  id: string;
  device: string;
  signedInAt: string;
  lastActiveAt: string;
  current: boolean;
}

const KEY = ["admin-sessions"];
const URL = "/api/admin/sessions";
const errorMessage = (error: unknown, fallback: string) => (error instanceof AxiosError && error.response?.data?.message) || fallback;
const when = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(iso));

const DevicesPage = () => {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: KEY, queryFn: async () => (await axiosInstance.get<{ sessions: Device[] }>(URL)).data.sessions });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const one = useMutation({ mutationFn: (id: string) => axiosInstance.delete(`${URL}/${encodeURIComponent(id)}`), onSettled: refresh });
  const others = useMutation({
    mutationFn: async () => (await axiosInstance.post<{ signedOut: number }>(`${URL}/sign-out-others`)).data.signedOut,
    onSettled: refresh,
  });
  const busy = one.isPending || others.isPending;
  const error = one.error ?? others.error;

  if (sessions.isError) return <p role="alert" className="text-red-400">{errorMessage(sessions.error, "Your devices could not be loaded.")}</p>;
  if (!sessions.data) return <Loader2 className="animate-spin" aria-label="Loading your devices" />;
  const otherCount = sessions.data.filter((session) => !session.current).length;

  return (
    <section aria-labelledby="devices-heading" className="max-w-3xl rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
      <h1 id="devices-heading" className="flex items-center gap-2 text-2xl font-semibold">
        <Monitor size={22} aria-hidden /> Signed-in devices
      </h1>
      <p className="mt-1 text-slate-400">
        Where your admin account is signed in now. If you see a device you don&apos;t recognise, sign it out and ask another admin with team rights to check your account.
      </p>

      <ul className="mt-4 divide-y divide-slate-800 rounded-lg border border-slate-800">
        {sessions.data.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div>
              <p className="font-medium text-white">
                {session.device}
                {session.current && <span className="ml-2 rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-normal text-emerald-300">This device</span>}
              </p>
              <p className="text-slate-400">
                Signed in {when(session.signedInAt)} · Last active {when(session.lastActiveAt)}
              </p>
            </div>
            {!session.current && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  others.reset();
                  one.mutate(session.id);
                }}
                aria-label={`Sign out ${session.device}, signed in ${when(session.signedInAt)}`}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-50"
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
          className="mt-4 rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
        >
          {others.isPending ? "Signing out…" : "Sign out all other devices"}
        </button>
      )}
      <p role="status" className="mt-2 text-emerald-300">
        {others.isSuccess ? `Signed out ${others.data === 1 ? "1 device" : `${others.data} devices`}.` : one.isSuccess ? "That device was signed out." : ""}
      </p>
      {error && <p role="alert" className="mt-2 text-red-400">{errorMessage(error, "That device could not be signed out.")}</p>}
    </section>
  );
};

export default DevicesPage;
