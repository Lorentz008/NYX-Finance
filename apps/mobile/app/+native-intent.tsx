import { resolveMobileDeepLink } from "../src/lib/deep-links";

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return resolveMobileDeepLink(path).pathname;
}
