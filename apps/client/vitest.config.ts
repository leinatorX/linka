import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [vue()],
  test: {
    // 只收集 composables 等目录下的单元测试。
    include: ["src/**/__tests__/**/*.test.ts"],
    // 前端用例自行 stub 了 window / document / sessionStorage，无需 jsdom 环境。
    environment: "node"
  }
});
