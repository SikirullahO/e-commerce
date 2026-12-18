import React from "react";
import { X } from "lucide-react";

const DeleteDiscountCodeModal = ({
  discount,
  onClose,
  onConfirm,
  pending = false,
}: {
  discount: { public_name: string; discountCode: string };
  onClose: () => void;
  onConfirm: () => void;
  pending?: boolean;
}) => {
  return (
    <div
      className="fixed top-0 left-0 w-full h-full bg-black bg-opacity-50 flex items-center justify-center z-50"
      onKeyDown={(event) => event.key === "Escape" && !pending && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-discount-title"
        className="bg-gray-800 p-6 rounded-lg w-[450px] shadow-lg"
      >
        <div className="flex justify-between items-center border-b border-gray-700 pb-3">
          <h3 id="delete-discount-title" className="text-xl text-white">Delete Discount Code</h3>
          <button type="button" onClick={onClose} disabled={pending} aria-label="Close" className="text-gray-400 hover:text-white">
            <X size={22} aria-hidden />
          </button>
        </div>

        <p className="text-gray-300 mt-4">
          Delete <span className="font-semibold text-white">{discount.public_name}</span> (
          {discount.discountCode})? Buyers can no longer use it, and this cannot be undone.
        </p>

        <div className="flex justify-end gap-3 mt-6">
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="bg-gray-600 hover:bg-gray-700 px-4 py-2 rounded-md text-white transition"
          >
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            disabled={pending}
            className="bg-red-600 hover:bg-red-700 px-4 py-2 rounded-md text-white font-semibold transition disabled:opacity-50"
          >
            {pending ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeleteDiscountCodeModal;
