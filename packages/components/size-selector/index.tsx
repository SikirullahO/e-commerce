import { useState } from "react";
import { Controller, useWatch } from "react-hook-form";

const sizes = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];

const SizeSelector = ({ control, errors }: any) => {
  const selected: string[] | undefined = useWatch({ control, name: "sizes" });
  // A product's own sizes outside the usual list (e.g. shoe sizes) stay offered, so they can be unticked and back.
  const [extraSizes] = useState<string[]>(() => (selected ?? []).filter((size) => !sizes.includes(size)));
  return (
    <div className="mt-2">
      <label className="block text-gray-300 mb-1">Sizes</label>
      <Controller
        name="sizes"
        control={control}
        render={({ field }) => (
          <div className="flex gap-2 flex-wrap">
            {[...sizes, ...extraSizes].map((size: string) => {
              const isSelected = (field.value || []).includes(size);

              return (
                <button
                  type="button"
                  key={size}
                  aria-pressed={isSelected}
                  onClick={() =>
                    field.onChange(
                      isSelected
                        ? field.value.filter((s: string) => s !== size)
                        : [...(field.value || []), size],
                    )
                  }
                  className={`px-3 py-1 rounded-lg font-Poppins transition-colors ${isSelected ? "bg-gray-700 text-white border border-[#ffffff6b]" : "bg-gray-800 text-gray-300"}`}
                >
                  {size}
                </button>
              );
            })}
          </div>
        )}
      />
      {errors.sizes && (
        <p className="text-red-500 text-xs mt-1">
          {errors.sizes.message as string}
        </p>
      )}
    </div>
  );
};

export default SizeSelector;
