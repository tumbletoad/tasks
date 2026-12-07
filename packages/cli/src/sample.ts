// The generator of the sample space that `install --finish --sample` makes. A release build
// replaces it with undefined (scripts/build/bundle.ts), so a release carries none of its code.
export const loadSample: (() => Promise<typeof import("@ttasks/sample")>) | undefined = () =>
  import("@ttasks/sample");
