// bun's mock.module replaces a module for every test file that runs after it in the same process. A mock of
// @tauri-apps/api/core with only isTauri and invoke broke the files run later that load the real
// @tauri-apps/api/event, which imports transformCallback from core. So each mock keeps core's other exports
import * as core from "@tauri-apps/api/core";

const real = { ...core };

/** @tauri-apps/api/core with the given exports replaced, for mock.module */
export const coreWith = (overrides: Record<string, unknown>) => ({ ...real, ...overrides });
