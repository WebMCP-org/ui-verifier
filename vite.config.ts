import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: { options: { typeAware: true, typeCheck: true } },
  fmt: { ignorePatterns: ["pnpm-lock.yaml", "artifacts/**"] },
});
