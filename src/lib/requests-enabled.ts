// Bun 1.5 also sets DEV in tests. Only Vite's development client should collect requests.
export const REQUESTS_ENABLED: boolean = import.meta.env.DEV === true && import.meta.env.SSR === false;
