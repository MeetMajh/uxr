import { defineConfig } from "vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
export default defineConfig({ build: { rollupOptions: { input: { main: resolve(root, "index.html"), deviceBridge: resolve(root, "device-bridge.html"), host: resolve(root, "host.html") } } }, server: { host: "0.0.0.0", port: 5173 }, preview: { host: "0.0.0.0", port: 4173 } });
