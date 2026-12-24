import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, securityHeaders } from "./security-headers";

describe("security headers", () => {
  it("blocks framing and allows only the services the app uses", () => {
    const csp = contentSecurityPolicy();
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com");
    expect(csp).toContain("https://*.supabase.co");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("127.0.0.1");
  });

  it("sets the baseline hardening headers", () => {
    const keys = securityHeaders().map(({ key }) => key);
    expect(keys).toEqual(expect.arrayContaining([
      "X-Frame-Options",
      "X-Content-Type-Options",
      "Referrer-Policy",
      "Strict-Transport-Security",
    ]));
  });
});
