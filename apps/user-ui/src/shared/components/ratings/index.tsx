import HalfStar from "apps/user-ui/src/assets/svgs/half-star";
import StarFilled from "apps/user-ui/src/assets/svgs/star-filled";
import StarOutline from "apps/user-ui/src/assets/svgs/star-outline";
import React, { FC } from "react";

type Props = {
  rating: number;
};

const Ratings: FC<Props> = ({ rating }) => {
  const stars = [];
  const hasFraction = Number.isFinite(rating) && rating % 1 !== 0;
  const roundedUp = Math.ceil(rating);

  for (let i = 1; i <= 5; i++) {
    if (i <= Math.floor(rating)) {
      stars.push(<StarFilled key={`star-${i}`} />);
    } else if (hasFraction && i === roundedUp) {
      stars.push(<HalfStar key={`half-${i}`} />);
    } else {
      stars.push(<StarOutline key={`empty-${i}`} />);
    }
  }
  return <div className="flex gap-1"> {stars}</div>;
};

export default Ratings;
