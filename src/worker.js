import { isPublishable } from "../.local/reader/publication-check.ts";
import validate from "../dist/validate.cjs";
import { guideSchema } from "./reader.js";
import { destinationZone, expiration } from "./expiry.js";

const maxBytes = 512 * 1024;
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
const json = (data, status = 200, extra = {}) =>
  Response.json(data, { status, headers: { ...headers, ...extra } });
const fail = (status, error, retry) => json({ error }, status, retry ? { "Retry-After": String(retry) } : {});

async function digest(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
}

async function publication(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return fail(415, "JSON_REQUIRED");
  if (Number(request.headers.get("content-length")) > maxBytes) return fail(413, "TOO_LARGE");
  if (!request.body) return fail(400, "INVALID_JSON");
  let input;
  try {
    let size = 0,
      text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > maxBytes) return fail(413, "TOO_LARGE");
      text += decoder.decode(chunk, { stream: true });
    }
    input = JSON.parse(text + decoder.decode());
  } catch {
    return fail(400, "INVALID_JSON");
  }
  if (input?.guide?.schemaVersion !== 3) return fail(422, "UNSUPPORTED_SCHEMA");
  // Bound the route and selection algorithms before replaying the reader's semantic checks.
  const { guide } = input;
  if (!validate(input) || !isPublishable(guide) || !guideSchema.safeParse(guide).success)
    return fail(422, "INVALID_GUIDE");

  const { version, ...data } = guide;
  if ((await digest(JSON.stringify(data))) !== version) return fail(422, "VERSION_MISMATCH");
  const timeZone = destinationZone(guide, input.timeZone);
  if (!timeZone) return fail(422, "INVALID_TIME_ZONE");
  return { guide, timeZone };
}

const iso = (time) => new Date(time).toISOString();
async function save(kv, id, record, expires) {
  // Native KV expiration is in seconds and must be at least 60 seconds away.
  // Always enforce the exact logical expiry on reads as well.
  await kv.put(id, JSON.stringify(record), {
    expiration: Math.ceil(Math.max(expires, Date.now() + 61_000) / 1000),
  });
}

async function api(request, env, url, id) {
  const method = request.method;
  if (!id && method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  if (id && !["GET", "PUT", "DELETE"].includes(method)) return fail(405, "METHOD_NOT_ALLOWED");
  if (method === "POST" && env.PUBLISH_PAUSED === "true") return fail(503, "PUBLISH_PAUSED", 60);
  if (method !== "GET") {
    const key = request.headers.get("CF-Connecting-IP") || "local";
    if (!(await env.PUBLISH_LIMITER.limit({ key })).success) return fail(429, "RATE_LIMITED", 60);
  }

  // The trusted deployment sets the PR number. Ignore request headers, path
  // parameters and user-provided keys when choosing the preview's prefix.
  const prefix = env.TRIP_GUIDE_PREVIEW ? env.TRIP_GUIDE_PREVIEW + ":" : "";
  const store = env.TRIPS;
  if (method === "POST") {
    // The Loom sends a fresh private 256-bit random value per publication.
    // Domain separation lets us replay a lost response without persisting either secret.
    const nonce = request.headers.get("Idempotency-Key");
    if (!nonce || !/^[a-f0-9]{64}$/.test(nonce)) return fail(400, "INVALID_IDEMPOTENCY_KEY");
    const input = await publication(request);
    if (input instanceof Response) return input;
    const { guide, timeZone } = input;
    const tripId = (await digest("trip:" + nonce)).slice(0, 32);
    const managementToken = await digest("manage:" + nonce);
    const existing = await store.get(prefix + tripId, "json");
    const now = Date.now();
    const initial = guide.version + "/" + timeZone;
    if (existing) {
      if (existing.deleted || Date.parse(existing.meta.expiresAt) <= now) return fail(410, "UNAVAILABLE");
      if (existing.initial !== initial) return fail(409, "IDEMPOTENCY_CONFLICT");
      return json({ ...existing.meta, url: url.origin + "/t/" + tripId, managementToken });
    }
    const expires = expiration(now, guide.groups.at(-1).date, timeZone);
    if (expires <= now) return fail(422, "TRIP_EXPIRED");
    const meta = {
      id: tripId,
      schemaVersion: guide.schemaVersion,
      createdAt: iso(now),
      updatedAt: iso(now),
      expiresAt: iso(expires),
      timeZone,
    };
    await save(store, prefix + tripId, { meta, initial, guide, tokenHash: await digest(managementToken) }, expires);
    return json({ ...meta, url: url.origin + "/t/" + tripId, managementToken }, 201);
  }

  const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (method !== "GET" && !token) return fail(401, "TOKEN_REQUIRED");
  const record = await store.get(prefix + id, "json");
  if (!record) return fail(404, "NOT_FOUND", 5);
  if (record.deleted) {
    // A previous 204 may have been lost in transit.
    if (method === "DELETE" && (await digest(token)) === record.tokenHash)
      return new Response(null, { status: 204, headers });
    return fail(410, "UNAVAILABLE");
  }
  if (Date.parse(record.meta.expiresAt) <= Date.now()) return fail(410, "UNAVAILABLE");
  const { meta } = record;
  const link = url.origin + "/t/" + id;
  if (method === "GET") return json({ ...meta, url: link, guide: record.guide });
  if ((await digest(token)) !== record.tokenHash) return fail(403, "INVALID_TOKEN");
  const expires = Date.parse(meta.expiresAt);
  if (method === "DELETE") {
    // Only the digest survives until expiry. A delayed create retry cannot revive this link.
    await save(store, prefix + id, { deleted: true, tokenHash: record.tokenHash }, expires);
    return new Response(null, { status: 204, headers });
  }
  const input = await publication(request);
  if (input instanceof Response) return input;
  if (record.guide.version !== input.guide.version || meta.timeZone !== input.timeZone) {
    meta.updatedAt = iso(Date.now());
    meta.timeZone = input.timeZone;
    await save(store, prefix + id, { ...record, guide: input.guide }, expires);
  }
  return json({ ...meta, url: link });
}

export default {
  async fetch(request, env) {
    // The fixed preview parent must never serve guides or accept publications.
    if ((env.TRIP_GUIDE_PREVIEW !== undefined || env.TRIP_GUIDE_OWNER?.endsWith("/trip-guide-h5-preview")) &&
      !/^pr-[1-9]\d{0,7}$/.test(env.TRIP_GUIDE_PREVIEW ?? "")) return fail(404, "NOT_FOUND");
    const url = new URL(request.url);
    if (url.pathname.startsWith("/t/") && request.method === "GET") {
      const shell = await env.ASSETS.fetch(new URL("/", url));
      const response = new Response(shell.body, shell);
      for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      response.headers.append("Cache-Control", "no-transform");
      return response;
    }
    const match = /^\/api\/trips(?:\/([a-f0-9]{32}))?$/.exec(url.pathname);
    if (!match) return fail(404, "NOT_FOUND");
    let result;
    try {
      result = await api(request, env, url, match[1]);
    } catch {
      result = fail(503, "SERVICE_UNAVAILABLE", 2);
    }
    console.log({ operation: request.method, status: result.status });
    return result;
  },
};
