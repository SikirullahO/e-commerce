import * as React from "react";
export const StripeLogo = (props: any) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    width={25}
    height={25}
    id="stripe"
    {...props}
  >
    <rect width="48" height="48" rx="4" fill="#6772e5" />
    <text
      x="24"
      y="32"
      fontSize="28"
      fontWeight="bold"
      fill="white"
      textAnchor="middle"
      fontFamily="Arial, sans-serif"
    >
      S
    </text>
  </svg>
);
