import * as React from "react";

export const Logo = (props: any) => {
  const dotRadius = 1.5;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      width={30}
      height={30}
      id="nested-dots-logo"
      {...props}
    >
      {/* Outer box - 5 dots per side */}
      {/* Top */}
      <circle cx="10" cy="10" r={dotRadius} fill="#6772e5" />
      <circle cx="30" cy="10" r={dotRadius} fill="#6772e5" />
      <circle cx="50" cy="10" r={dotRadius} fill="#6772e5" />
      <circle cx="70" cy="10" r={dotRadius} fill="#6772e5" />
      <circle cx="90" cy="10" r={dotRadius} fill="#6772e5" />

      {/* Right */}
      <circle cx="90" cy="30" r={dotRadius} fill="#6772e5" />
      <circle cx="90" cy="50" r={dotRadius} fill="#6772e5" />
      <circle cx="90" cy="70" r={dotRadius} fill="#6772e5" />
      <circle cx="90" cy="90" r={dotRadius} fill="#6772e5" />

      {/* Bottom */}
      <circle cx="70" cy="90" r={dotRadius} fill="#6772e5" />
      <circle cx="50" cy="90" r={dotRadius} fill="#6772e5" />
      <circle cx="30" cy="90" r={dotRadius} fill="#6772e5" />
      <circle cx="10" cy="90" r={dotRadius} fill="#6772e5" />

      {/* Left */}
      <circle cx="10" cy="70" r={dotRadius} fill="#6772e5" />
      <circle cx="10" cy="50" r={dotRadius} fill="#6772e5" />
      <circle cx="10" cy="30" r={dotRadius} fill="#6772e5" />

      {/* Middle box - 3 dots per side */}
      {/* Top */}
      <circle cx="25" cy="25" r={dotRadius} fill="#8c9aeb" />
      <circle cx="50" cy="25" r={dotRadius} fill="#8c9aeb" />
      <circle cx="75" cy="25" r={dotRadius} fill="#8c9aeb" />

      {/* Right */}
      <circle cx="75" cy="50" r={dotRadius} fill="#8c9aeb" />
      <circle cx="75" cy="75" r={dotRadius} fill="#8c9aeb" />

      {/* Bottom */}
      <circle cx="50" cy="75" r={dotRadius} fill="#8c9aeb" />
      <circle cx="25" cy="75" r={dotRadius} fill="#8c9aeb" />

      {/* Left */}
      <circle cx="25" cy="50" r={dotRadius} fill="#8c9aeb" />

      {/* Inner box - 2 dots per side */}
      {/* Top */}
      <circle cx="35" cy="35" r={dotRadius} fill="#b3baec" />
      <circle cx="65" cy="35" r={dotRadius} fill="#b3baec" />

      {/* Right */}
      <circle cx="65" cy="65" r={dotRadius} fill="#b3baec" />

      {/* Bottom */}
      <circle cx="35" cy="65" r={dotRadius} fill="#b3baec" />

      {/* Center dot */}
      <circle cx="50" cy="50" r={dotRadius} fill="#6772e5" />
    </svg>
  );
};
