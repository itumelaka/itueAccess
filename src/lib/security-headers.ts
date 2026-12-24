const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

export function contentSecurityPolicy(isDevelopment = false) {
  // Next.js menyuntik inline script tanpa nonce, jadi 'unsafe-inline' masih perlu.
  const script = ["'self'", "'unsafe-inline'", TURNSTILE_ORIGIN];
  const connect = ["'self'", "https://*.supabase.co", "wss://*.supabase.co"];
  if (isDevelopment) {
    script.push("'unsafe-eval'");
    connect.push("ws://localhost:*", "http://127.0.0.1:*", "ws://127.0.0.1:*");
  }

  return [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function securityHeaders(isDevelopment = false) {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(isDevelopment) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
    { key: "Strict-Transport-Security", value: "max-age=31536000" },
  ];
}
