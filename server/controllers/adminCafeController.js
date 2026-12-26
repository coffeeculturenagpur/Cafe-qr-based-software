const mongoose = require("mongoose");
const Cafe = require("../models/Cafe");
const Order = require("../models/Order");
const { getCafeIdFromRequest } = require("../utils/tenant");
const { toValidObjectId, sanitizeHttpUrl } = require("../utils/security");

function normalizeImageList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

exports.getCafe = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const cafe = await Cafe.findById(cafeId).lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });
    return res.json(cafe);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.getNonSmokingImages = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const cafe = await Cafe.findById(cafeId).select("showcaseNonSmokingShots").lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    return res.json({
      showcaseNonSmokingShots: normalizeImageList(cafe.showcaseNonSmokingShots),
    });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.getAnalytics = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const parsedDays = Number(req.query.days);
    const days = Math.min(90, Math.max(7, Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : 30));
    const start = new Date();
    start.setDate(start.getDate() - days);
    start.setHours(0, 0, 0, 0);

    const match = {
      cafeId: new mongoose.Types.ObjectId(cafeId),
      createdAt: { $gte: start },
    };

    const byDay = await Order.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          revenue: {
            $sum: {
              $cond: [{ $eq: ["$status", "rejected"] }, 0, "$totalAmount"],
            },
          },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const statusBreakdown = await Order.aggregate([
      { $match: match },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);

    const paidRevenue = await Order.aggregate([
      { $match: { ...match, status: "paid" } },
      { $group: { _id: null, total: { $sum: "$totalAmount" } } },
    ]);

    return res.json({
      byDay,
      statusBreakdown,
      paidRevenueTotal: paidRevenue[0]?.total || 0,
      rangeDays: days,
    });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.updateCafe = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const updates = {};
    if (typeof req.body.name === "string" && req.body.name.trim()) updates.name = req.body.name.trim();
    if (typeof req.body.address === "string") updates.address = req.body.address.trim();
    if (typeof req.body.logoUrl === "string") updates.logoUrl = sanitizeHttpUrl(req.body.logoUrl, { allowRelative: true });
    if (typeof req.body.brandImageUrl === "string") updates.brandImageUrl = sanitizeHttpUrl(req.body.brandImageUrl, { allowRelative: true });
    if (typeof req.body.upiQrUrl === "string") updates.upiQrUrl = sanitizeHttpUrl(req.body.upiQrUrl, { allowRelative: true });
    if (typeof req.body.customerOrderBaseUrl === "string") {
      updates.customerOrderBaseUrl = sanitizeHttpUrl(req.body.customerOrderBaseUrl, { allowRelative: false });
    }
    if (typeof req.body.taxPercent !== "undefined") updates.taxPercent = Math.max(0, Number(req.body.taxPercent || 0));
    if (typeof req.body.discountType === "string" && (req.body.discountType === "percent" || req.body.discountType === "fixed")) {
      updates.discountType = req.body.discountType;
    }
    if (typeof req.body.discountValue !== "undefined") {
      updates.discountValue = Math.max(0, Number(req.body.discountValue || 0));
    } else if (typeof req.body.discountPercent !== "undefined") {
      updates.discountType = "percent";
      updates.discountValue = Math.max(0, Number(req.body.discountPercent || 0));
    }
    if (typeof req.body.latitude !== "undefined") updates.latitude = req.body.latitude === null ? null : Number(req.body.latitude);
    if (typeof req.body.longitude !== "undefined") updates.longitude = req.body.longitude === null ? null : Number(req.body.longitude);
    if (typeof req.body.serviceRadiusMeters !== "undefined") {
      updates.serviceRadiusMeters = Math.max(0, Number(req.body.serviceRadiusMeters || 0));
    }
    if (typeof req.body.primaryColor === "string") updates.primaryColor = req.body.primaryColor;
    if (typeof req.body.accentColor === "string") updates.accentColor = req.body.accentColor;
    if (typeof req.body.venueTimezone === "string") updates.venueTimezone = req.body.venueTimezone;
    if (Array.isArray(req.body.showcaseHighlights)) {
      updates.showcaseHighlights = req.body.showcaseHighlights.map((it = {}) => ({
        name: typeof it.name === "string" ? it.name : "",
        note: typeof it.note === "string" ? it.note : "",
        tag: typeof it.tag === "string" ? it.tag : "",
        price: typeof it.price !== "undefined" ? Math.max(0, Number(it.price || 0)) : 0,
        image: sanitizeHttpUrl(it.image, { allowRelative: true }),
      }));
    }
    if (Array.isArray(req.body.showcaseCommunityNotes)) {
      updates.showcaseCommunityNotes = req.body.showcaseCommunityNotes.map((it = {}) => ({
        quote: typeof it.quote === "string" ? it.quote : "",
        name: typeof it.name === "string" ? it.name : "",
        tag: typeof it.tag === "string" ? it.tag : "",
      }));
    }
    if (Array.isArray(req.body.showcaseCommunityShots)) {
      updates.showcaseCommunityShots = req.body.showcaseCommunityShots
        .filter((s) => typeof s === "string")
        .map((s) => sanitizeHttpUrl(s, { allowRelative: true }))
        .filter(Boolean);
    }
    if (Array.isArray(req.body.quickOrderItemIds)) {
      updates.quickOrderItemIds = req.body.quickOrderItemIds
        .map((id) => String(id || "").trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body.quickOrderCigarette25Ids)) {
      updates.quickOrderCigarette25Ids = req.body.quickOrderCigarette25Ids
        .map((id) => String(id || "").trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body.quickOrderCigarette30Ids)) {
      updates.quickOrderCigarette30Ids = req.body.quickOrderCigarette30Ids
        .map((id) => String(id || "").trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body.quickOrderCategories)) {
      updates.quickOrderCategories = req.body.quickOrderCategories
        .map((c) => String(c || "").trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body.cigaretteCategories)) {
      updates.cigaretteCategories = req.body.cigaretteCategories
        .map((c) => String(c || "").trim())
        .filter(Boolean);
    }

    if (Array.isArray(req.body.showcaseNonSmokingShots)) {
      updates.showcaseNonSmokingShots = normalizeImageList(req.body.showcaseNonSmokingShots)
        .map((s) => sanitizeHttpUrl(s, { allowRelative: true }))
        .filter(Boolean);
    }

    const cafe = await Cafe.findByIdAndUpdate(
      cafeId,
      { $set: updates },
      { new: true, runValidators: true }
    );
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    return res.json(cafe);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.updateNonSmokingImages = async (req, res) => {
  try {
    const cafeId = toValidObjectId(getCafeIdFromRequest(req));
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });

    const showcaseNonSmokingShots = normalizeImageList(req.body.showcaseNonSmokingShots)
      .map((s) => sanitizeHttpUrl(s, { allowRelative: true }))
      .filter(Boolean);

    const cafe = await Cafe.findByIdAndUpdate(
      cafeId,
      { $set: { showcaseNonSmokingShots } },
      { new: true, runValidators: true }
    );
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    return res.json({
      showcaseNonSmokingShots: normalizeImageList(cafe.showcaseNonSmokingShots),
    });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};
