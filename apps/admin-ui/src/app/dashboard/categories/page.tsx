"use client";

import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage } from "apps/admin-ui/src/shared/format";

interface Subcategory {
  id: string;
  name: string;
  productCount: number;
}

interface Category extends Subcategory {
  subcategories: Subcategory[];
}

interface UnlistedPair {
  category: string;
  subCategory: string;
  productCount: number;
}

const QUERY_KEY = ["admin-categories"];
const MAX_NAME = 60;
const products = (count: number) => `${count} ${count === 1 ? "product" : "products"}`;

/** Every change reloads the list, also on failure: another admin may have changed it. */
const useCategoryChange = <T,>(request: (input: T) => Promise<unknown>, onSuccess?: () => void) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess,
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });
};

/** A one-field form for adding or renaming. */
const NameForm = ({
  label,
  initial = "",
  submitText,
  onSubmit,
  onCancel,
  pending,
}: {
  label: string;
  initial?: string;
  submitText: string;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
  pending: boolean;
}) => {
  const [name, setName] = useState(initial);
  const [id] = useState(() => `name-${Math.random().toString(36).slice(2)}`);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (pending || !trimmed) return;
    onSubmit(trimmed);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <input
        id={id}
        value={name}
        maxLength={MAX_NAME}
        placeholder={label}
        onChange={(event) => setName(event.target.value)}
        className="w-56 rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white outline-none focus:border-sky-500"
      />
      <button type="submit" disabled={pending || !name.trim()}
        className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
        {pending ? "Saving…" : submitText}
      </button>
      {onCancel && <button type="button" onClick={onCancel} className="text-sm text-slate-400 underline">Cancel</button>}
    </form>
  );
};

/** One category or subcategory row: rename and delete. */
const EntryRow = ({ entry, parentName, hasSubcategories }: { entry: Subcategory; parentName?: string; hasSubcategories?: boolean }) => {
  const [renaming, setRenaming] = useState(false);
  const rename = useCategoryChange(
    (name: string) => axiosInstance.put(`/product/api/admin/categories/${entry.id}`, { name }),
    () => setRenaming(false),
  );
  const remove = useCategoryChange(() => axiosInstance.delete(`/product/api/admin/categories/${entry.id}`));
  const blockedReason =
    entry.productCount > 0 ? `${products(entry.productCount)} use it` : hasSubcategories ? "It has subcategories" : null;
  const error = rename.error ?? remove.error;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {renaming ? (
          <NameForm
            label={`New name for ${entry.name}`}
            initial={entry.name}
            submitText="Rename"
            pending={rename.isPending}
            onSubmit={(name) => {
              const count = entry.productCount;
              if (count === 0 || window.confirm(`Rename "${entry.name}" to "${name}"? ${products(count)} will move with it.`)) {
                rename.mutate(name);
              }
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <p className={parentName ? "text-sm" : "font-semibold"}>
            {entry.name} <span className="text-xs font-normal text-slate-400">· {products(entry.productCount)}</span>
          </p>
        )}
        {!renaming && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setRenaming(true)} aria-label={`Rename ${entry.name}`}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
              <Pencil size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={Boolean(blockedReason) || remove.isPending}
              title={blockedReason ? `Cannot delete: ${blockedReason}` : undefined}
              aria-label={blockedReason ? `Cannot delete ${entry.name}: ${blockedReason}` : `Delete ${entry.name}`}
              onClick={() => {
                if (!remove.isPending && window.confirm(`Delete "${entry.name}"${parentName ? ` from ${parentName}` : ""}?`)) {
                  remove.mutate(undefined);
                }
              }}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-red-300 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400"
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-400">{errorMessage(error, "That could not be saved.")}</p>}
    </div>
  );
};

const CategoryCard = ({ category }: { category: Category }) => {
  const [adding, setAdding] = useState(false);
  const add = useCategoryChange(
    (name: string) => axiosInstance.post("/product/api/admin/categories", { name, parentId: category.id }),
    () => setAdding(false),
  );
  return (
    <article className="rounded-lg border border-slate-800 bg-slate-900 p-5">
      <EntryRow entry={category} hasSubcategories={category.subcategories.length > 0} />
      <ul className="mt-3 space-y-2 border-l border-slate-800 pl-4">
        {category.subcategories.map((sub) => (
          <li key={sub.id}><EntryRow entry={sub} parentName={category.name} /></li>
        ))}
        {category.subcategories.length === 0 && (
          <li className="text-sm text-slate-400">No subcategories yet. Sellers need at least one to list products here.</li>
        )}
      </ul>
      <div className="mt-3 pl-4">
        {adding ? (
          <NameForm label={`New subcategory in ${category.name}`} submitText="Add" pending={add.isPending}
            onSubmit={(name) => add.mutate(name)} onCancel={() => setAdding(false)} />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-sm text-sky-400 hover:underline">
            <Plus size={14} aria-hidden="true" /> Add subcategory
          </button>
        )}
        {add.isError && <p role="alert" className="mt-1 text-xs text-red-400">{errorMessage(add.error, "It could not be added.")}</p>}
      </div>
    </article>
  );
};

/** Products in a category pair that is not on the list; moved to a listed subcategory. */
const UnlistedRow = ({ pair, categories }: { pair: UnlistedPair; categories: Category[] }) => {
  const [target, setTarget] = useState("");
  const move = useCategoryChange(
    (toSubcategoryId: string) =>
      axiosInstance.post("/product/api/admin/categories/move", {
        category: pair.category,
        subCategory: pair.subCategory,
        toSubcategoryId,
      }),
    () => setTarget(""),
  );
  const selectId = `move-${pair.category}-${pair.subCategory}`.replace(/[^A-Za-z0-9-]/g, "_");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!target || move.isPending) return;
    move.mutate(target);
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <p className="text-sm">
        {pair.category} / {pair.subCategory} <span className="text-slate-400">· {products(pair.productCount)}</span>
      </p>
      <form onSubmit={submit} className="flex items-center gap-2">
        <label htmlFor={selectId} className="text-sm text-slate-400">Move to</label>
        <select id={selectId} value={target} onChange={(event) => setTarget(event.target.value)}
          className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white">
          <option value="">Choose…</option>
          {categories.map((category) => (
            <optgroup key={category.id} label={category.name}>
              {category.subcategories.map((sub) => (
                <option key={sub.id} value={sub.id}>{category.name} / {sub.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <button type="submit" disabled={!target || move.isPending}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
          {move.isPending ? "Moving…" : "Move"}
        </button>
      </form>
      {move.isError && <p role="alert" className="w-full text-xs text-red-400">{errorMessage(move.error, "They could not be moved.")}</p>}
    </li>
  );
};

/** The categories sellers choose from and buyers browse by. */
const CategoriesPage = () => {
  const { can } = useAdmin();
  const data = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () =>
      (await axiosInstance.get<{ categories: Category[]; unlisted: UnlistedPair[] }>("/product/api/admin/categories")).data,
    enabled: can("manage_categories"),
  });
  const addTop = useCategoryChange((name: string) =>
    axiosInstance.post("/product/api/admin/categories", { name, parentId: null }),
  );
  const [formKey, setFormKey] = useState(0);

  if (!can("manage_categories")) return <p className="text-slate-300">Your role does not include categories.</p>;

  return (
    <div>
      <h1 className="text-2xl font-semibold">Categories</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Sellers choose a category and subcategory for every product, and buyers browse by them. Renaming one moves its
        products with it. A category can only be deleted when no product uses it.
      </p>

      <section aria-label="Add a category" className="mt-6">
        <NameForm
          key={formKey}
          label="New category name"
          submitText="Add category"
          pending={addTop.isPending}
          onSubmit={(name) => addTop.mutate(name, { onSuccess: () => setFormKey((k) => k + 1) })}
        />
        {addTop.isError && <p role="alert" className="mt-1 text-sm text-red-400">{errorMessage(addTop.error, "It could not be added.")}</p>}
      </section>

      {data.isError ? (
        <p role="alert" className="mt-6 text-red-400">{errorMessage(data.error, "Categories could not be loaded.")}</p>
      ) : !data.data ? (
        <Loader2 className="mt-6 animate-spin text-slate-400" aria-label="Loading categories" />
      ) : (
        <>
          {data.data.unlisted.length > 0 && (
            <section aria-labelledby="unlisted-heading" className="mt-6 rounded-lg border border-amber-900 bg-amber-950/30 p-5">
              <h2 id="unlisted-heading" className="flex items-center gap-2 font-semibold text-amber-200">
                <TriangleAlert size={16} aria-hidden="true" /> Products in categories that are not on the list
              </h2>
              <p className="mt-1 text-sm text-slate-300">
                These come from before categories were checked. Buyers browsing by category will not find them until
                they are moved.
              </p>
              <ul className="mt-2 divide-y divide-amber-900/50">
                {data.data.unlisted.map((pair) => (
                  <UnlistedRow key={`${pair.category}\u0000${pair.subCategory}`} pair={pair} categories={data.data.categories} />
                ))}
              </ul>
            </section>
          )}
          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            {data.data.categories.map((category) => (
              <CategoryCard key={category.id} category={category} />
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default CategoriesPage;
