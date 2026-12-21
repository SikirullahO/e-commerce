import HalfStar from "apps/user-ui/src/assets/svgs/half-star";
import StarFilled from "apps/user-ui/src/assets/svgs/star-filled";
import React, { FC } from "react";

type Props = {
  /** Average rating from 0 to 5; 0 means not rated yet. */
  rating: number | null | undefined;
  /** Star size in pixels. */
  size?: number;
  /** Show the number (or "No ratings yet") next to the stars. */
  showValue?: boolean;
};

const Ratings: FC<Props> = ({ rating, size = 16, showValue = false }) => {
  const value = Number.isFinite(rating) ? Math.min(Math.max(Number(rating), 0), 5) : 0;
  // Nearest half star, so 4.3 shows four and a half.
  const halves = Math.round(value * 2);
  const label = value > 0 ? `Rated ${value.toFixed(1)} out of 5` : "No ratings yet";

  return (
    <div className="flex items-center gap-1.5" role="img" aria-label={label}>
      <div className="flex gap-0.5" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => {
          const position = (index + 1) * 2;
          const dimensions = { width: size, height: size };
          if (halves >= position) {
            return <StarFilled key={index} {...dimensions} className="text-amber-400" />;
          }
          if (halves === position - 1) {
            return <HalfStar key={index} {...dimensions} className="text-amber-400" />;
          }
          return <StarFilled key={index} {...dimensions} className="text-gray-200" />;
        })}
      </div>
      {showValue && (
        <span className="text-xs text-gray-500" aria-hidden="true">
          {value > 0 ? value.toFixed(1) : "No ratings yet"}
        </span>
      )}
    </div>
  );
};

export default Ratings;
