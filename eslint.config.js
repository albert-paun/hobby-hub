import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  { ignores: [".agents/", "dist/", "node_modules/", "src-tauri/target/", "src-tauri/templates/", "src-tauri/gen/"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      // TypeScript already checks for undefined identifiers, including DOM globals.
      "no-undef": "off",
    },
  },
);
