import * as React from "react";

export const AccountsIcon = (props: any) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    width={24}
    height={24}
    fill="currentColor"
    {...props}
  >
    {/* two user silhouettes to suggest accounts/group */}
    <circle cx="8" cy="8" r="3" />
    <path d="M2 21v-2a4 4 0 014-4h4a4 4 0 014 4v2" stroke="currentColor" strokeWidth="2" fill="none" />
    <circle cx="16" cy="16" r="3" />
    <path d="M12 21v-2a4 4 0 014-4h2" stroke="currentColor" strokeWidth="2" fill="none" />
  </svg>
);
