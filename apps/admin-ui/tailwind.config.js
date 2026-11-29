/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{ts,tsx,js,jsx}",
    "!./src/**/*.{stories,spec}.{ts,tsx,js,jsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        Poppins: ["var(--font-poppins)"],
      },
      colors: {
        // Ebuy teal, shared with the storefront.
        brand: {
          DEFAULT: "#115061",
          dark: "#0d3f4d",
          light: "#17697d",
        },
      },
    },
  },
  plugins: [],
};
