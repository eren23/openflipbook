/** Off by default. Next.js writes the value into the bundle when it builds the app. See docs/CREATE_STUDIO.md. */
export function createStudioEnabled() {
  return process.env.NEXT_PUBLIC_CREATE_STUDIO === "1";
}
