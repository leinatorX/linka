// ESLint 扁平配置（flat config）。
//
// 规则取向：先保证「零 error 可通过」，warning 级别留给后续逐步收紧，
// 避免一次性引入大量历史告警阻塞提交。详细风格由 Prettier 负责，ESLint 不做格式检查。

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";
import vueParser from "vue-eslint-parser";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/data/**", "**/coverage/**", "apps/client/public/**"]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs["flat/recommended"],
  {
    // Vue 单文件组件：使用 vue-eslint-parser 解析 <script setup>。
    files: ["**/*.vue"],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: "latest",
        sourceType: "module",
        extraFileExtensions: [".vue"]
      },
      globals: {
        ...globals.browser
      }
    },
    rules: {
      // 组件命名限制在本项目不适用，页面与弹窗均为多词命名。
      "vue/multi-word-component-names": "off",
      "vue/no-unused-vars": "warn",
      // 直接修改 props 传入的对象是本项目既有写法，改造为 emit / 本地副本
      // 涉及 7 个设置类组件，属于独立重构任务，暂降级为警告不阻塞提交。
      "vue/no-mutating-props": "warn"
    }
  },
  {
    files: ["apps/server/src/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.node
      }
    }
  },
  {
    files: ["apps/client/src/**/*.ts", "apps/client/src/**/*.vue"],
    languageOptions: {
      globals: {
        ...globals.browser
      }
    }
  },
  {
    rules: {
      // 显式 any 用于 Zod 与 JSON Schema 桥接，暂不作为错误处理。
      "@typescript-eslint/no-explicit-any": "off",
      // 未使用变量由 TypeScript 的 noUnusedLocals 兜底，ESLint 仅提示。
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // 空函数在测试 mock 与接口桩代码中常见。
      "@typescript-eslint/no-empty-function": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      eqeqeq: ["error", "smart"],
      "prefer-const": "error",
      "no-var": "error"
    }
  },
  // 必须放在最后：关闭所有与 Prettier 冲突的格式规则。
  prettier
);
