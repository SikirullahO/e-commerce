import { useState } from "react";
import { Controller, useWatch } from "react-hook-form";
import { Plus } from "lucide-react";

const defaultColors = [
  "#ff0000", // Red
  "#00ff00", // Green
  "#0000ff", // Blue
  "#ffff00", // Yellow
  "#00ffff", // Cyan
  "#ff00ff", // Magenta,
  "#000000", // Black
  "#ffffff", // White
];

const ColorSelector = ({ control }: any) => {
  const selected: string[] | undefined = useWatch({ control, name: "colors" });
  // The product's own colours (when it is edited) stay offered even if unticked.
  const [customColors, setCustomColors] = useState<string[]>(() =>
    (selected ?? []).filter((color) => !defaultColors.includes(color)),
  );
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [newColor, setNewColor] = useState("#ffffff");
  return (
    <div className="mt-2">
      <label className="font-semibold text-gray-300">Colors</label>
      <Controller
        name="colors"
        control={control}
        render={({ field }) => (
          <div className="flex flex-wrap gap-3">
            {[...new Set([...defaultColors, ...customColors])].map((color: string) => {
              const isSelected = (field.value || []).includes(color);
              const isLightColor = ["#ffffff", "#ffff00"].includes(color);
              return (
                <button
                  type="button"
                  key={color}
                  onClick={() =>
                    field.onChange(
                      isSelected
                        ? field.value.filter((c: string) => c !== color)
                        : [...(field.value || []), color],
                    )
                  }
                  className={`w-7 h-7 p-2 rounded-md my-1 flex items-center justify-center border-2 transition ${isSelected ? "scale-110 border-white" : "border-transparent"} ${isLightColor ? "border-gray-600" : ""}`}
                  style={{ backgroundColor: color }}
                  aria-label={`Colour ${color}`}
                  aria-pressed={isSelected}
                />
              );
            })}

            {/* Add new color */}
            <button
              type="button"
              className="w-8 h-8 flex items-center justify-center rounded-full border-2 border-gray-500 bg-gray-800 hover:bg-gray-700 transition"
              onClick={() => setShowColorPicker(!showColorPicker)}
              aria-label="Add a colour"
              aria-expanded={showColorPicker}
            >
              <Plus size={16} color="white" aria-hidden />
            </button>

            {/* Color picker */}
            {showColorPicker && (
              <div className="relative flex items-center gap-2">
                <input
                  type="color"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                  aria-label="New colour"
                  className="w-10 h-10 p-0 border-none cursor-pointer"
                />
                <button
                  type="button"
                  className="px-3 py-1 bg-gray-700 text-white rounded-md text-sm"
                  onClick={() => {
                    setCustomColors([...customColors, newColor]);
                    setShowColorPicker(false);
                  }}
                >
                  Add
                </button>
              </div>
            )}
          </div>
        )}
      />
    </div>
  );
};

export default ColorSelector;
