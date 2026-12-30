import { app } from "../backend/src/app.js";

const requestHeaderBlocklist = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "transfer-encoding"
]);
const responseHeaderBlocklist = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "transfer-encoding"
]);

export default async function handler(req, res) {
  const backendUrl = process.env.BACKEND_URL;
  if (!backendUrl) return app(req, res);

  try {
    const target = new URL(req.url || "/api", backendUrl);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (!requestHeaderBlocklist.has(name.toLowerCase()) && value !== undefined) {
        headers.set(name, Array.isArray(value) ? value.join(", ") : String(value));
      }
    }
    if (req.headers.host) headers.set("x-forwarded-host", String(req.headers.host));
    headers.set("x-forwarded-proto", "https");

    let body;
    if (req.method !== "GET" && req.method !== "HEAD" && req.body !== undefined) {
      body = typeof req.body === "string" || Buffer.isBuffer(req.body)
        ? req.body
        : JSON.stringify(req.body);
    }

    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: "manual"
    });

    res.statusCode = upstream.status;
    for (const [name, value] of upstream.headers) {
      if (name.toLowerCase() !== "set-cookie" && !responseHeaderBlocklist.has(name.toLowerCase())) {
        res.setHeader(name, value);
      }
    }
    const cookies = upstream.headers.getSetCookie?.() || [];
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    console.error("AttendX backend proxy failed", error);
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      success: false,
      error: { code: "BACKEND_UNAVAILABLE", message: "The AttendX backend is temporarily unavailable." }
    }));
  }
}
