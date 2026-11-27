import type { SVGProps } from "react";

export default function TitleBorder(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="30%"
      height="30%"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      {...props}
    >
      <path
        d="M0,5 Q50,10 100,5"
        stroke="currentColor"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  );
}
