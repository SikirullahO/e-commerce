import React from "react";
import { Star } from "lucide-react";

const LABELS = ["Poor", "Fair", "Good", "Very good", "Excellent"];

/**
 * A 1–5 star picker built from radio buttons, so it works with the keyboard
 * (arrow keys) and screen readers.
 */
const StarInput = ({
  value,
  onChange,
  name,
}: {
  value: number;
  onChange: (rating: number) => void;
  name: string;
}) => (
  <fieldset>
    <legend className="text-sm text-gray-700 mb-1">Your rating</legend>
    <div className="flex items-center gap-1">
      {LABELS.map((label, index) => {
        const rating = index + 1;
        const filled = rating <= value;
        return (
          <label key={rating} className="cursor-pointer">
            <input
              type="radio"
              name={name}
              value={rating}
              checked={value === rating}
              onChange={() => onChange(rating)}
              className="peer sr-only"
            />
            <span className="sr-only">
              {rating} {rating === 1 ? "star" : "stars"}, {label}
            </span>
            <Star
              size={28}
              aria-hidden="true"
              className={`rounded peer-focus-visible:ring-2 peer-focus-visible:ring-brand ${
                filled ? "fill-amber-400 text-amber-400" : "text-gray-300"
              }`}
            />
          </label>
        );
      })}
      <span className="ml-2 text-sm text-gray-600" aria-hidden="true">
        {value > 0 ? LABELS[value - 1] : ""}
      </span>
    </div>
  </fieldset>
);

export default StarInput;
