import { existsSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
const localEnv = resolve(process.cwd(), ".env");
const rootEnv = resolve(process.cwd(), "../../.env");
dotenv.config({ path: existsSync(localEnv) ? localEnv : rootEnv });
await import("./index.js");
