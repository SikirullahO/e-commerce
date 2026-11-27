import type { SVGProps } from "react";

export default function HalfStar(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <path
        d="M12 2.5l3.09 6.26 6.91 1.01-5 4.87 1.18 6.88L12 17.77V2.5z"
        fill="currentColor"
      />
      <path
        d="M12 2.5v15.27l-4.18 2.18 1.18-6.88-5-4.87 6.91-1.01L12 2.5z"
        fill="currentColor"
        fillOpacity="0.3"
      />
    </svg>
  );
}
