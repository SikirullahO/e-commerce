// Lint rules that catch real bugs, not style (formatting is left alone).
//   npm run lint
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/.next/**", "**/next-env.d.ts", "tmp/**", "**/*.config.{js,cjs,mjs}", "**/swagger*.js"],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    plugins: { "react-hooks": reactHooks },
    rules: {
      // Hooks called conditionally break React at run time.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-debugger": "error",
      "no-console": "off",
      // Unused code is reported, but `_name` marks it as deliberate.
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_", ignoreRestSiblings: true }],
      // The code base types loosely in places (untyped API responses); tightened over time.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      // Express's request type is extended with `declare global { namespace Express }`.
      "@typescript-eslint/no-namespace": ["error", { allowDeclarations: true }],
    },
  },
);
