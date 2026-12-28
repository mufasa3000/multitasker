import eslint from "@eslint/js";
import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/**", "docs/**", "data/**", "claude/**"] },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    ignores: ["src/sources/linear/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@linear/sdk",
              message: "@linear/sdk may only be imported inside src/sources/linear/.",
            },
          ],
          patterns: [
            {
              group: ["@linear/sdk/*"],
              message: "@linear/sdk may only be imported inside src/sources/linear/.",
            },
          ],
        },
      ],
    },
  },
  prettier,
);
