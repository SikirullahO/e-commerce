"use client";

import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Loader2, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin, { AdminPermission } from "apps/admin-ui/src/hooks/useAdmin";

interface TeamMember {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

interface Role {
  id: string;
  name: string;
  description: string | null;
  isBuiltin: boolean;
  permissions: AdminPermission[];
  adminCount: number;
}

interface Permission {
  code: AdminPermission;
  description: string;
}

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

const formatDate = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(
        new Date(iso),
      )
    : "Never";

const useTeamData = () => {
  const admins = useQuery({
    queryKey: ["team-admins"],
    queryFn: async () => (await axiosInstance.get<{ admins: TeamMember[] }>("/api/admin/admins")).data.admins,
  });
  const roles = useQuery({
    queryKey: ["team-roles"],
    queryFn: async () => (await axiosInstance.get<{ roles: Role[] }>("/api/admin/roles")).data.roles,
  });
  const permissions = useQuery({
    queryKey: ["team-permissions"],
    queryFn: async () =>
      (await axiosInstance.get<{ permissions: Permission[] }>("/api/admin/permissions")).data.permissions,
    staleTime: Infinity,
  });
  return { admins, roles, permissions };
};

/** Admins: change a role or turn access off. Your own row cannot be changed. */
const AdminsTable = ({ admins, roles }: { admins: TeamMember[]; roles: Role[] }) => {
  const queryClient = useQueryClient();
  const { admin: me } = useAdmin();
  const [error, setError] = useState<string | null>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["team-admins"] });
    queryClient.invalidateQueries({ queryKey: ["team-roles"] });
  };
  const changeRole = useMutation({
    mutationFn: ({ id, roleId }: { id: string; roleId: string }) =>
      axiosInstance.put(`/api/admin/admins/${id}/role`, { roleId }),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => setError(errorMessage(err, "The role could not be changed.")),
  });
  const changeStatus = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      axiosInstance.put(`/api/admin/admins/${id}/status`, { active }),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => setError(errorMessage(err, "Access could not be changed.")),
  });
  const busy = changeRole.isPending || changeStatus.isPending;

  return (
    <section aria-labelledby="admins-heading" className="rounded-lg border border-slate-800 bg-slate-900">
      <div className="border-b border-slate-800 p-4">
        <h2 id="admins-heading" className="font-semibold">Admins</h2>
        <p className="text-sm text-slate-400">
          New admins are added with <code className="rounded bg-slate-800 px-1">npm run admin:create</code> for now.
        </p>
      </div>
      {error && <p role="alert" className="m-4 rounded-md bg-red-950 p-3 text-sm text-red-200">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-400">
            <tr>
              <th scope="col" className="p-4 font-medium">Name</th>
              <th scope="col" className="p-4 font-medium">Role</th>
              <th scope="col" className="p-4 font-medium">Last sign-in</th>
              <th scope="col" className="p-4 font-medium">Access</th>
            </tr>
          </thead>
          <tbody>
            {admins.map((member) => {
              const self = member.id === me?.id;
              return (
                <tr key={member.id} className={`border-t border-slate-800 ${member.isActive ? "" : "text-slate-400"}`}>
                  <td className="p-4">
                    <span className="block font-medium">{member.name}{self && " (you)"}</span>
                    <span className="block text-xs text-slate-400">{member.email}</span>
                  </td>
                  <td className="p-4">
                    <label className="sr-only" htmlFor={`role-${member.id}`}>Role for {member.name}</label>
                    <select
                      id={`role-${member.id}`}
                      value={member.roleId}
                      disabled={self || busy}
                      onChange={(event) => changeRole.mutate({ id: member.id, roleId: event.target.value })}
                      className="rounded-md border border-slate-700 bg-slate-950 text-white px-2 py-1 disabled:opacity-60"
                    >
                      {roles.map((role) => (
                        <option key={role.id} value={role.id}>{role.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-4">{formatDate(member.lastLoginAt)}</td>
                  <td className="p-4">
                    {self ? (
                      <span className="text-slate-400">Active</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const verb = member.isActive ? "Turn off" : "Turn on";
                          if (window.confirm(`${verb} access for ${member.name}?`)) {
                            changeStatus.mutate({ id: member.id, active: !member.isActive });
                          }
                        }}
                        className={`rounded-md border px-3 py-1 text-xs disabled:opacity-60 ${
                          member.isActive ? "border-red-900 text-red-300 hover:bg-red-950" : "border-slate-700 hover:bg-slate-800"
                        }`}
                      >
                        {member.isActive ? "Turn off access" : "Turn on access"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

/** Create or edit a role: name, description and permission checkboxes. */
const RoleForm = ({
  role,
  permissions,
  onDone,
}: {
  role: Role | null;
  permissions: Permission[];
  onDone: () => void;
}) => {
  const queryClient = useQueryClient();
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [chosen, setChosen] = useState<Set<AdminPermission>>(new Set(role?.permissions ?? []));
  const save = useMutation({
    mutationFn: () => {
      const body = { name, description, permissions: [...chosen] };
      return role ? axiosInstance.put(`/api/admin/roles/${role.id}`, body) : axiosInstance.post("/api/admin/roles", body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["team-roles"] });
      queryClient.invalidateQueries({ queryKey: ["team-admins"] });
      // Your own permissions may have changed.
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      onDone();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending) save.mutate();
  };
  const toggle = (code: AdminPermission) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-sky-900 bg-sky-500/5 p-4">
      <h3 className="font-semibold">{role ? `Edit ${role.name}` : "New role"}</h3>
      <div>
        <label htmlFor="role-name" className="mb-1 block text-sm text-slate-300">Name</label>
        <input id="role-name" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-slate-700 bg-slate-950 text-white px-3 py-2 text-sm" />
      </div>
      <div>
        <label htmlFor="role-description" className="mb-1 block text-sm text-slate-300">Description (optional)</label>
        <input id="role-description" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded-md border border-slate-700 bg-slate-950 text-white px-3 py-2 text-sm" />
      </div>
      <fieldset>
        <legend className="mb-1 text-sm text-slate-300">Permissions</legend>
        <ul className="grid gap-1 sm:grid-cols-2">
          {permissions.map((permission) => (
            <li key={permission.code}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={chosen.has(permission.code)} onChange={() => toggle(permission.code)} />
                <span>{permission.description}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {save.isError && (
        <p role="alert" className="rounded-md bg-red-950 p-3 text-sm text-red-200">
          {errorMessage(save.error, "The role could not be saved.")}
        </p>
      )}
      <div className="flex gap-3">
        <button type="submit" disabled={save.isPending || !name.trim()}
          className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-60">
          {save.isPending ? "Saving…" : role ? "Save role" : "Create role"}
        </button>
        <button type="button" onClick={onDone} className="text-sm underline">Cancel</button>
      </div>
    </form>
  );
};

const RolesSection = ({ roles, permissions }: { roles: Role[]; permissions: Permission[] }) => {
  const queryClient = useQueryClient();
  // null: no form; "new": create; otherwise the role being edited.
  const [editing, setEditing] = useState<Role | "new" | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => axiosInstance.delete(`/api/admin/roles/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["team-roles"] }),
  });
  const describe = (codes: AdminPermission[]) =>
    codes.length === 0
      ? "No permissions"
      : codes.map((code) => permissions.find((p) => p.code === code)?.description ?? code).join(" · ");

  return (
    <section aria-labelledby="roles-heading" className="rounded-lg border border-slate-800 bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-800 p-4">
        <h2 id="roles-heading" className="font-semibold">Roles</h2>
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")}
            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500">
            <Plus size={15} aria-hidden="true" /> New role
          </button>
        )}
      </div>
      <div className="space-y-3 p-4">
        {editing !== null && (
          <RoleForm role={editing === "new" ? null : editing} permissions={permissions} onDone={() => setEditing(null)} />
        )}
        {remove.isError && (
          <p role="alert" className="rounded-md bg-red-950 p-3 text-sm text-red-200">
            {errorMessage(remove.error, "The role could not be deleted.")}
          </p>
        )}
        <ul className="divide-y divide-slate-800">
          {roles.map((role) => (
            <li key={role.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-medium">
                  {role.name}
                  {role.isBuiltin && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 text-xs text-slate-400">
                      <Lock size={11} aria-hidden="true" /> Built-in
                    </span>
                  )}
                  <span className="text-xs font-normal text-slate-400">
                    {role.adminCount} {role.adminCount === 1 ? "admin" : "admins"}
                  </span>
                </p>
                {role.description && <p className="text-sm text-slate-300">{role.description}</p>}
                <p className="mt-1 text-xs text-slate-400">{describe(role.permissions)}</p>
              </div>
              {!role.isBuiltin && (
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditing(role)} className="rounded-md border border-slate-700 bg-slate-950 text-white p-1.5 hover:bg-slate-800">
                    <Pencil size={14} aria-hidden="true" />
                    <span className="sr-only">Edit {role.name}</span>
                  </button>
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete the ${role.name} role?`)) remove.mutate(role.id);
                    }}
                    className="rounded-md border border-red-900 p-1.5 text-red-300 hover:bg-red-950 disabled:opacity-60"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span className="sr-only">Delete {role.name}</span>
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
};

/** Team & roles, for admins with the "manage admins" permission. */
const TeamPage = () => {
  const { can } = useAdmin();
  const { admins, roles, permissions } = useTeamData();

  if (!can("manage_admins")) {
    return <p className="text-slate-300">Your role does not include managing admins.</p>;
  }
  const failed = admins.isError || roles.isError || permissions.isError;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Team & roles</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every change here is recorded in the audit log. At least one active admin must always be able to manage admins.
        </p>
      </div>
      {failed ? (
        <p role="alert" className="text-red-400">The team could not be loaded.</p>
      ) : !admins.data || !roles.data || !permissions.data ? (
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading team" />
      ) : (
        <>
          <AdminsTable admins={admins.data} roles={roles.data} />
          <RolesSection roles={roles.data} permissions={permissions.data} />
        </>
      )}
    </div>
  );
};

export default TeamPage;
