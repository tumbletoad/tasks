// The platforms a version folder is built for, and each release has an archive for: linux-x64,
// linux-arm64, win-x64 and darwin-arm64. glibc only on Linux, no musl. The names live in the product
// (packages/service/src/version/release.ts), whose updater reads what the build writes.
export {
  ARCHIVE_NAME,
  archiveName,
  hostPlatform,
  isPlatform,
  osOf,
  PLATFORMS,
  type Platform,
} from "../../packages/service/src/version/release.ts";
