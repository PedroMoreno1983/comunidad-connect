import { defineConfig } from "vitest/config";
import path from "path";

/**
 * CoCo-Bench (src/lib/coco/bench). Fuera de la suite normal: con
 * COCO_BENCH_LIVE=1 llama a la API de Anthropic y cuesta dinero.
 * Ver docs/coco-bench.md.
 */
export default defineConfig({
    test: {
        environment: "node",
        include: ["tests/coco-bench/**/*.coco-bench.ts"],
        testTimeout: 6 * 60 * 60 * 1000,
    },
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
            "server-only": path.resolve(__dirname, "./tests/stubs/server-only.ts"),
        },
    },
});
