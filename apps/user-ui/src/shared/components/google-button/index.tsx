import React from "react";

type GoogleButtonProps = {
  onClick?: () => void;
  disabled?: boolean;
};

const GoogleButton: React.FC<GoogleButtonProps> = ({
  onClick,
  disabled = false,
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center h-[46px] justify-center gap-2  w-full border border-gray-300 rounded-[4px] px-2 my-2 py-2 bg-[rgba(210,227,252,0.3)] text-gray-700 font-medium hover:bg-gray-50 active:bg-gray-100 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 48 48"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.14 0 5.95 1.08 8.16 2.85l6.1-6.1C34.56 2.52 29.7 0 24 0 14.64 0 6.64 5.38 2.68 13.22l7.24 5.62C11.7 13.53 17.4 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.5 24.5c0-1.6-.14-3.14-.4-4.64H24v9.28h12.72c-.55 2.98-2.22 5.5-4.72 7.2l7.24 5.62c4.22-3.9 6.26-9.64 6.26-17.46z"
        />
        <path
          fill="#FBBC05"
          d="M9.92 28.84A14.5 14.5 0 019.5 24c0-1.68.3-3.3.82-4.84L3.08 13.54A23.97 23.97 0 000 24c0 3.86.92 7.5 2.56 10.78l7.36-5.94z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.92-2.14 15.9-5.82l-7.24-5.62c-2.02 1.36-4.6 2.16-8.66 2.16-6.6 0-12.3-4.04-14.08-9.34l-7.36 5.94C6.6 42.6 14.64 48 24 48z"
        />
      </svg>

      <span>Continue with Google</span>
    </button>
  );
};

export default GoogleButton;
