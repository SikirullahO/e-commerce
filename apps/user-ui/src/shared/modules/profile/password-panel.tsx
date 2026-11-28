"use client";

import React, { FormEvent, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { apiErrorMessage, changePassword } from "apps/user-ui/src/api/commerce";

const MIN_PASSWORD_LENGTH = 6;

const EMPTY = { current: "", next: "", confirm: "" };

/** Change password, checked against the current one on the server. */
const PasswordPanel = () => {
  const [fields, setFields] = useState(EMPTY);
  const [visible, setVisible] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () =>
      changePassword({ currentPassword: fields.current, newPassword: fields.next }),
    onSuccess: () => setFields(EMPTY),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (change.isPending) return;
    setFormError(null);
    change.reset();
    if (fields.next.length < MIN_PASSWORD_LENGTH) {
      setFormError(`Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (fields.next !== fields.confirm) {
      setFormError("The new passwords do not match.");
      return;
    }
    change.mutate();
  };

  const input = (key: keyof typeof EMPTY, label: string, autoComplete: string) => (
    <div>
      <label htmlFor={`password-${key}`} className="block text-sm text-gray-700 mb-1">
        {label}
      </label>
      <input
        id={`password-${key}`}
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        required
        value={fields[key]}
        onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 outline-none focus:border-brand"
      />
    </div>
  );

  const error =
    formError ??
    (change.isError ? apiErrorMessage(change.error, "Your password could not be changed.") : null);

  return (
    <section aria-labelledby="password-heading" className="max-w-md">
      <h2 id="password-heading" className="text-lg font-semibold mb-4">
        Change password
      </h2>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {input("current", "Current password", "current-password")}
        {input("next", "New password", "new-password")}
        {input("confirm", "Confirm new password", "new-password")}
        <button
          type="button"
          onClick={() => setVisible((shown) => !shown)}
          className="inline-flex items-center gap-1 text-sm text-gray-600 hover:underline"
          aria-pressed={visible}
        >
          {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          {visible ? "Hide passwords" : "Show passwords"}
        </button>

        {error && (
          <p role="alert" className="p-3 bg-red-50 text-red-700 rounded-lg text-sm">
            {error}
          </p>
        )}
        {change.isSuccess && (
          <p role="status" className="p-3 bg-green-50 text-green-800 rounded-lg text-sm">
            {change.data.message}
          </p>
        )}

        <button
          type="submit"
          disabled={change.isPending}
          className="w-full bg-brand hover:bg-brand-dark text-white rounded-lg py-2 font-medium disabled:opacity-60"
        >
          {change.isPending ? "Saving…" : "Change password"}
        </button>
      </form>
    </section>
  );
};

export default PasswordPanel;
