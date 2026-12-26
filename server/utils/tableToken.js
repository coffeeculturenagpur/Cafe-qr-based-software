const crypto = require("crypto");

let ephemeralSecret = null;

function getSecret() {
  const configured = process.env.TABLE_QR_SECRET || process.env.JWT_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("TABLE_QR_SECRET or JWT_SECRET must be set in production");
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralSecret;
}

function base64Url(buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function signTableToken(cafeId, tableNumber) {
  const payload = `${cafeId}:${Number(tableNumber)}`;
  const hmac = crypto.createHmac("sha256", getSecret()).update(payload).digest();
  return base64Url(hmac);
}

function verifyTableToken(cafeId, tableNumber, token) {
  if (!token) return false;
  const expected = signTableToken(cafeId, tableNumber);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(token));
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

module.exports = { signTableToken, verifyTableToken };
