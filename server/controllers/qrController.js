const http = require("http");
const https = require("https");
const QRCode = require("qrcode");
const sharp = require("sharp");
const Cafe = require("../models/Cafe");
const Table = require("../models/Table");
const { signTableToken, verifyTableToken } = require("../utils/tableToken");
const { upsertSessionState, getSessionStoreMode } = require("../services/sessionStore");
const { canAccessCafe, forbiddenTenant } = require("../utils/tenant");
const { toValidObjectId, sanitizeHttpUrl, assertSafeExternalUrl } = require("../utils/security");

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 2;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

async function validateTableNumberForCafe(tableNumber, cafe) {
  const parsed = Number(tableNumber);
  if (!Number.isInteger(parsed) || parsed < 1) {
    const error = new Error("tableNumber must be a whole number starting at 1");
    error.status = 400;
    throw error;
  }

  const table = await Table.findOne({
    cafeId: cafe?._id,
    tableNumber: parsed,
    isActive: true,
  }).lean();
  if (!table) {
    const error = new Error("tableNumber does not refer to an active table");
    error.status = 400;
    throw error;
  }
  return parsed;
}

function bufferFromDataUrl(dataUrl) {
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1) return null;
  const meta = dataUrl.slice(0, commaIndex);
  if (!/^data:image\/(png|jpe?g|webp|gif)/i.test(meta)) return null;
  const data = dataUrl.slice(commaIndex + 1);
  const buf = meta.includes(";base64") ? Buffer.from(data, "base64") : Buffer.from(data, "utf8");
  return buf.length <= MAX_LOGO_BYTES ? buf : null;
}

async function fetchImageBuffer(url, redirectsLeft = MAX_REDIRECTS) {
  if (!url || typeof url !== "string") return null;
  if (url.startsWith("data:")) {
    return bufferFromDataUrl(url);
  }

  const parsed = await assertSafeExternalUrl(url);
  if (!parsed) return null;

  return new Promise((resolve) => {
    const client = parsed.protocol === "https:" ? https : http;
    const req = client.get(
      parsed,
      { headers: { "User-Agent": "QRDine-QR" }, timeout: 5000 },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          let nextUrl = "";
          try {
            nextUrl = new URL(res.headers.location, parsed).toString();
          } catch {
            return resolve(null);
          }
          return resolve(fetchImageBuffer(nextUrl, redirectsLeft - 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        const chunks = [];
        let totalBytes = 0;
        res.on("data", (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_LOGO_BYTES) {
            req.destroy();
            resolve(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
      }
    );

    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

exports.tableQr = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.query.cafeId);
    const { tableNumber, size, baseUrl } = req.query;
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });
    let num = Number(tableNumber);
    if (!num || num < 1) return res.status(400).json({ message: "tableNumber must be >= 1" });

    const cafe = await Cafe.findById(cafeId).select("_id logoUrl").lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    try {
      num = await validateTableNumberForCafe(tableNumber, cafe);
    } catch (error) {
      return res.status(error.status || 400).json({ message: error.message });
    }
    const parsedSize = Number(size);
    const qrSize = clamp(Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 260, 120, 1024);
    const originCandidate = String(
      baseUrl || req.get("origin") || process.env.CUSTOMER_BASE_URL || ""
    ).trim();
    const safeOrigin = sanitizeHttpUrl(originCandidate, { allowRelative: false });
    if (!safeOrigin) return res.status(400).json({ message: "Valid http/https baseUrl is required" });
    const token = signTableToken(cafeId, num);
    const tableUrl = `${safeOrigin.replace(/\/$/, "")}/${cafeId}?table=${num}&t=${token}`;

    const qrBuffer = await QRCode.toBuffer(tableUrl, {
      type: "png",
      width: qrSize,
      margin: 1,
      errorCorrectionLevel: "H",
    });

    let output = qrBuffer;
    if (cafe.logoUrl) {
      const logoBuffer = await fetchImageBuffer(cafe.logoUrl);
      if (logoBuffer) {
        const logoSize = Math.round(qrSize * 0.22);
        const logoBgSize = Math.round(qrSize * 0.28);

        const logo = await sharp(logoBuffer)
          .resize(logoSize, logoSize, {
            fit: "contain",
            background: { r: 255, g: 255, b: 255, alpha: 0 },
          })
          .png()
          .toBuffer();

        const logoBg = await sharp({
          create: {
            width: logoBgSize,
            height: logoBgSize,
            channels: 4,
            background: { r: 255, g: 255, b: 255, alpha: 1 },
          },
        })
          .png()
          .toBuffer();

        const leftBg = Math.round((qrSize - logoBgSize) / 2);
        const topBg = leftBg;
        const leftLogo = Math.round((qrSize - logoSize) / 2);
        const topLogo = leftLogo;

        output = await sharp(qrBuffer)
          .composite([
            { input: logoBg, left: leftBg, top: topBg },
            { input: logo, left: leftLogo, top: topLogo },
          ])
          .png()
          .toBuffer();
      }
    }

    res.set("Content-Type", "image/png");
    res.set("Cache-Control", "public, max-age=3600");
    return res.send(output);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.verifyTableToken = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.query.cafeId);
    const { tableNumber, t } = req.query;
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });
    const num = Number(tableNumber);
    if (!num || num < 1) return res.status(400).json({ message: "tableNumber must be >= 1" });
    if (!t) return res.status(400).json({ message: "table token is required" });

    const cafe = await Cafe.findById(cafeId).select("_id").lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });
    let validTable;
    try {
      validTable = await validateTableNumberForCafe(tableNumber, cafe);
    } catch (error) {
      return res.status(error.status || 400).json({ message: error.message });
    }
    const ok = verifyTableToken(cafeId, validTable, t);
    if (!ok) return res.status(400).json({ message: "Invalid table token" });

    await upsertSessionState({
      sessionId: req.sessionId || "",
      cafeId,
      tableNumber: validTable,
    });

    return res.json({ valid: true, sessionStore: getSessionStoreMode() });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.tableToken = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.query.cafeId);
    const { tableNumber } = req.query;
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });
    if (!canAccessCafe(req.user, cafeId)) return forbiddenTenant(res);
    let num = Number(tableNumber);
    if (!num || num < 1) return res.status(400).json({ message: "tableNumber must be >= 1" });

    const cafe = await Cafe.findById(cafeId).select("_id").lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });
    try {
      num = await validateTableNumberForCafe(tableNumber, cafe);
    } catch (error) {
      return res.status(error.status || 400).json({ message: error.message });
    }

    return res.json({ token: signTableToken(cafeId, num) });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};
