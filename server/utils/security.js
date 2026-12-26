const dns = require("dns").promises;
const net = require("net");
const mongoose = require("mongoose");

function toValidObjectId(value) {
  if (!value) return null;
  const str = String(value).trim();
  if (!mongoose.Types.ObjectId.isValid(str)) return null;
  return str;
}

function assertNoOperatorKeys(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoOperatorKeys(item, depth + 1);
    }
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k.startsWith("$") || k.includes(".")) {
      const err = new Error("Invalid field key in request payload");
      err.status = 400;
      throw err;
    }
    assertNoOperatorKeys(v, depth + 1);
  }
}

function sanitizeHttpUrl(raw, { allowRelative = false } = {}) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/[\u0000-\u001F\u007F]/.test(val)) return "";
  if (allowRelative && val.startsWith("/") && !val.startsWith("//")) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

function isBlockedIpAddress(ip) {
  const addr = String(ip || "").trim().toLowerCase();
  if (!addr) return true;
  if (net.isIPv4(addr)) {
    const parts = addr.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(addr)) {
    if (addr === "::" || addr === "::1") return true;
    if (addr.startsWith("fc") || addr.startsWith("fd") || addr.startsWith("fe80")) {
      return true;
    }
    if (addr.startsWith("::ffff:")) {
      return isBlockedIpAddress(addr.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl) {
  const safe = sanitizeHttpUrl(rawUrl, { allowRelative: false });
  if (!safe) return null;
  const parsed = new URL(safe);
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return null;
  }
  if (net.isIP(host)) {
    return isBlockedIpAddress(host) ? null : parsed;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isBlockedIpAddress(r.address))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function createRateLimiter({
  windowMs = 60 * 1000,
  max = 60,
  keyPrefix = "rl",
  message = "Too many requests. Please try again shortly.",
} = {}) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of hits.entries()) {
      if (entry.resetAt <= now) hits.delete(k);
    }
  }, Math.max(30 * 1000, windowMs));
  if (typeof timer.unref === "function") timer.unref();

  return (req, res, next) => {
    const ip =
      String(req.ip || req.headers["x-forwarded-for"] || "unknown")
        .split(",")[0]
        .trim();
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ message });
    }
    return next();
  };
}

module.exports = {
  toValidObjectId,
  assertNoOperatorKeys,
  sanitizeHttpUrl,
  isBlockedIpAddress,
  assertSafeExternalUrl,
  createRateLimiter,
};
