import "server-only";

/** Server-side config. The backend URL never reaches the browser bundle. */
export const env = {
  apiUrl: process.env.API_URL ?? "http://localhost:8000",
} as const;
