import { X } from "lucide-react";
import React from "react";

const formatWhen = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
};

/** Confirms deleting a product, or restoring one that is waiting to be removed. */
const DeleteConfirmationModal = ({
  product,
  onClose,
  onConfirm,
  onRestore,
  pending = false,
}: {
  product: { title: string; isDeleted?: boolean; deletedAt?: string | null };
  onClose: () => void;
  onConfirm: () => void;
  onRestore: () => void;
  pending?: boolean;
}) => {
  const restoring = Boolean(product?.isDeleted);
  const removedOn = formatWhen(product?.deletedAt);

  return (
    <div
      className="fixed top-0 left-0 w-full h-full bg-black bg-opacity-50 flex items-center justify-center z-50"
      onKeyDown={(event) => event.key === "Escape" && !pending && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-delete-title"
        className="bg-gray-800 p-6 rounded-lg md:w-[450px] shadow-lg"
      >
        <div className="flex justify-between items-center border-b border-gray-700 pb-3">
          <h3 id="product-delete-title" className="text-xl text-white">
            {restoring ? "Restore Product" : "Delete Product"}
          </h3>
          <button type="button" onClick={onClose} disabled={pending} aria-label="Close" className="text-gray-400 hover:text-white">
            <X size={18} aria-hidden />
          </button>
        </div>

        {restoring ? (
          <p className="text-gray-300 my-4">
            Restore <span className="font-semibold text-white">{product.title}</span>? Buyers will see it in
            your shop again.
            {removedOn && <> Otherwise it is removed for good on {removedOn}.</>}
          </p>
        ) : (
          <p className="text-gray-300 my-4">
            Delete <span className="font-semibold text-white">{product.title}</span>? Buyers stop seeing it
            straight away, and it is removed for good after 24 hours. You can restore it until then.
          </p>
        )}

        <div className="flex justify-end mt-6 gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="bg-gray-600 hover:bg-gray-700 text-white py-2 px-4 rounded-md transition"
          >
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            onClick={restoring ? onRestore : onConfirm}
            disabled={pending}
            className={`${restoring ? "bg-green-600 hover:bg-green-700" : "bg-red-600 hover:bg-red-700"} font-semibold text-white py-2 px-4 rounded-md transition disabled:opacity-50`}
          >
            {pending ? (restoring ? "Restoring…" : "Deleting…") : restoring ? "Restore" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeleteConfirmationModal;
