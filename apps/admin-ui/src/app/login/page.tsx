"use client";

import { useRouter } from "next/navigation";
import React, { FormEvent, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import LogoMark from "apps/admin-ui/src/shared/logo-mark";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import { ADMIN_QUERY_KEY } from "apps/admin-ui/src/hooks/useAdmin";

/** Admin sign-in. Admin accounts are created by another admin or the setup script. */
const LoginPage = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);

  const login = useMutation({
    mutationFn: async () => (await axiosInstance.post("/api/login-admin", { email, password })).data,
    onSuccess: () => {
      // Forget any "not signed in" answer from before.
      queryClient.removeQueries({ queryKey: ADMIN_QUERY_KEY });
      router.push("/dashboard");
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!login.isPending) login.mutate();
  };

  const error = login.isError
    ? (login.error instanceof AxiosError && login.error.response?.data?.message) ||
      "Sign-in failed. Please try again."
    : null;

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-8">
        <div className="text-center">
          <span className="flex justify-center">
            <LogoMark size={48} />
          </span>
          <h1 className="mt-3 font-Poppins text-xl font-semibold">Ebuy Admin</h1>
          <p className="mt-1 text-sm text-slate-400">Sign in with your admin account.</p>
        </div>
        <div>
          <label htmlFor="email" className="mb-1 block text-sm text-slate-300">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="w-full rounded-md border border-slate-700 bg-slate-950 text-white px-3 py-2 outline-none focus:border-sky-500"
          />
        </div>
        <div>
          <label htmlFor="password" className="mb-1 block text-sm text-slate-300">Password</label>
          <div className="relative">
            <input
              id="password"
              type={visible ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-md border border-slate-700 bg-slate-950 text-white px-3 py-2 pr-10 outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => setVisible((shown) => !shown)}
              className="absolute inset-y-0 right-2 flex items-center text-slate-400"
              aria-label={visible ? "Hide password" : "Show password"}
            >
              {visible ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>
        {error && <p role="alert" className="rounded-md bg-red-950 p-3 text-sm text-red-200">{error}</p>}
        <button
          type="submit"
          disabled={login.isPending || !email || !password}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-sky-600 py-2.5 font-medium text-white hover:bg-sky-500 disabled:opacity-60"
        >
          {login.isPending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          {login.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
};

export default LoginPage;
