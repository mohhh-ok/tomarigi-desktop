export type HostPlatform = "mac" | "windows" | "linux" | "other";

export interface NavigatorLike {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

/** WKWebView and WebKitGTK have no userAgentData; WebView2 has it. navigator.platform is deprecated, so the user agent
 * is the last resort */
export function hostPlatform(nav: NavigatorLike): HostPlatform {
  const said = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  if (/mac/i.test(said)) return "mac";
  if (/win/i.test(said)) return "windows";
  if (/linux|x11/i.test(said)) return "linux";
  return "other";
}
