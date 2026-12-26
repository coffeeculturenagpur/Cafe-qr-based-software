const Cafe = require("../models/Cafe");
const Table = require("../models/Table");
const MenuItem = require("../models/MenuItem");
const Order = require("../models/Order");
const { canAccessCafe, forbiddenTenant } = require("../utils/tenant");
const { toValidObjectId, sanitizeHttpUrl } = require("../utils/security");

const PUBLIC_CAFE_SELECT =
  "-kitchenStockItems -kitchenHiddenStockKeys -kitchenPrincipalBalance -kitchenPreviousDayBalance -kitchenBalanceRolloverDateIst -kitchenEggPerOmelette -kitchenVegetablesPrincipal -cigarettePrincipalBalance -cigarettePreviousDayBalance -cigaretteBalanceRolloverDateIst -__v";

exports.listCafes = async (req, res) => {
  try {
    const cafes = await Cafe.find()
      .select(PUBLIC_CAFE_SELECT)
      .sort({ createdAt: -1 })
      .lean();
    return res.json(cafes);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.getCafeById = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.params.id);
    if (!cafeId) return res.status(400).json({ message: "Invalid cafeId" });
    const cafe = await Cafe.findById(cafeId).select(PUBLIC_CAFE_SELECT).lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });
    const activeTableCount = await Table.countDocuments({
      cafeId: cafe._id,
      isActive: true,
    });
    return res.json({ ...cafe, numberOfTables: activeTableCount });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.createCafe = async (req, res) => {
  try {
    const { name, address, numberOfTables, logoUrl, brandImageUrl, taxPercent, discountType, discountValue, discountPercent, showcaseHighlights, showcaseCommunityNotes, showcaseCommunityShots, showcaseNonSmokingShots, quickOrderItemIds, quickOrderCigarette25Ids, quickOrderCigarette30Ids, quickOrderCategories, cigaretteCategories } = req.body;
    if (!name) return res.status(400).json({ message: "name is required" });

    const safeTaxPercent = typeof taxPercent !== "undefined" ? Math.max(0, Number(taxPercent) || 0) : 0;
    const safeDiscountType = discountType === "fixed" ? "fixed" : "percent";
    const rawDiscountVal =
      typeof discountValue !== "undefined"
        ? Number(discountValue)
        : typeof discountPercent !== "undefined"
          ? Number(discountPercent)
          : 0;
    const safeTableCount = Math.min(200, Math.max(0, Math.floor(Number(numberOfTables || 0))));

    const cafe = await Cafe.create({
      name: String(name).trim(),
      address: typeof address === "string" ? address.trim() : "",
      numberOfTables: safeTableCount,
      logoUrl: sanitizeHttpUrl(logoUrl, { allowRelative: true }),
      brandImageUrl: sanitizeHttpUrl(brandImageUrl, { allowRelative: true }),
      taxPercent: Number.isFinite(safeTaxPercent) ? safeTaxPercent : 0,
      discountType: safeDiscountType,
      discountValue: Number.isFinite(rawDiscountVal) ? Math.max(0, rawDiscountVal) : 0,
      showcaseHighlights: Array.isArray(showcaseHighlights)
        ? showcaseHighlights.map((it = {}) => ({
            name: typeof it.name === "string" ? it.name : "",
            note: typeof it.note === "string" ? it.note : "",
            tag: typeof it.tag === "string" ? it.tag : "",
            price: typeof it.price !== "undefined" ? Math.max(0, Number(it.price || 0)) : 0,
            image: sanitizeHttpUrl(it.image, { allowRelative: true }),
          }))
        : undefined,
      showcaseCommunityNotes: Array.isArray(showcaseCommunityNotes)
        ? showcaseCommunityNotes.map((it = {}) => ({
            quote: typeof it.quote === "string" ? it.quote : "",
            name: typeof it.name === "string" ? it.name : "",
            tag: typeof it.tag === "string" ? it.tag : "",
          }))
        : undefined,
      showcaseCommunityShots: Array.isArray(showcaseCommunityShots)
        ? showcaseCommunityShots.filter((s) => typeof s === "string").map((s) => s)
        : undefined,
      showcaseNonSmokingShots: Array.isArray(showcaseNonSmokingShots)
        ? showcaseNonSmokingShots.filter((s) => typeof s === "string").map((s) => s)
        : undefined,
      quickOrderItemIds: Array.isArray(quickOrderItemIds)
        ? quickOrderItemIds.map((id) => String(id || "").trim()).filter(Boolean)
        : undefined,
      quickOrderCigarette25Ids: Array.isArray(quickOrderCigarette25Ids)
        ? quickOrderCigarette25Ids.map((id) => String(id || "").trim()).filter(Boolean)
        : undefined,
      quickOrderCigarette30Ids: Array.isArray(quickOrderCigarette30Ids)
        ? quickOrderCigarette30Ids.map((id) => String(id || "").trim()).filter(Boolean)
        : undefined,
      quickOrderCategories: Array.isArray(quickOrderCategories)
        ? quickOrderCategories.map((c) => String(c || "").trim()).filter(Boolean)
        : undefined,
      cigaretteCategories: Array.isArray(cigaretteCategories)
        ? cigaretteCategories.map((c) => String(c || "").trim()).filter(Boolean)
        : undefined,
    });

    const tableCount = cafe.numberOfTables || 0;
    if (tableCount > 0) {
      const tables = Array.from({ length: tableCount }, (_, idx) => ({
        cafeId: cafe._id,
        tableNumber: idx + 1,
      }));
      await Table.insertMany(tables);
    }

    return res.status(201).json(cafe);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.resetTableSessions = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.body?.cafeId);
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });
    if (!canAccessCafe(req.user, cafeId)) {
      return forbiddenTenant(res);
    }

    const now = new Date();
    await Table.updateMany({ cafeId }, { $set: { status: "free", sessionResetAt: now } });
    return res.json({ message: "Table sessions reset", sessionResetAt: now });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.updateCafe = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.params.id);
    if (!cafeId) return res.status(400).json({ message: "Invalid cafeId" });
    const { name, address, numberOfTables, logoUrl, brandImageUrl, isActive, taxPercent, discountType, discountValue, discountPercent, showcaseHighlights, showcaseCommunityNotes, showcaseCommunityShots, showcaseNonSmokingShots, quickOrderItemIds, quickOrderCigarette25Ids, quickOrderCigarette30Ids, quickOrderCategories, cigaretteCategories } = req.body;
    const updates = {};
    if (typeof name === "string" && name.trim()) updates.name = name.trim();
    if (typeof address === "string") updates.address = address.trim();
    if (typeof numberOfTables !== "undefined") {
      updates.numberOfTables = Math.min(200, Math.max(0, Math.floor(Number(numberOfTables || 0))));
    }
    if (typeof logoUrl === "string") updates.logoUrl = sanitizeHttpUrl(logoUrl, { allowRelative: true });
    if (typeof brandImageUrl === "string") updates.brandImageUrl = sanitizeHttpUrl(brandImageUrl, { allowRelative: true });
    if (typeof taxPercent !== "undefined") updates.taxPercent = Math.max(0, Number(taxPercent || 0));
    if (typeof discountType === "string" && (discountType === "percent" || discountType === "fixed")) {
      updates.discountType = discountType;
    }
    if (typeof discountValue !== "undefined") {
      updates.discountValue = Math.max(0, Number(discountValue || 0));
    } else if (typeof discountPercent !== "undefined") {
      updates.discountType = "percent";
      updates.discountValue = Math.max(0, Number(discountPercent || 0));
    }
    if (typeof isActive !== "undefined") updates.isActive = Boolean(isActive);
    if (typeof req.body.latitude !== "undefined") updates.latitude = req.body.latitude === null ? null : Number(req.body.latitude);
    if (typeof req.body.longitude !== "undefined") updates.longitude = req.body.longitude === null ? null : Number(req.body.longitude);
    if (typeof req.body.serviceRadiusMeters !== "undefined") {
      updates.serviceRadiusMeters = Math.max(0, Number(req.body.serviceRadiusMeters || 0));
    }
    if (typeof req.body.primaryColor === "string") updates.primaryColor = req.body.primaryColor;
    if (typeof req.body.accentColor === "string") updates.accentColor = req.body.accentColor;
    if (typeof req.body.venueTimezone === "string") updates.venueTimezone = req.body.venueTimezone;
    if (Array.isArray(showcaseHighlights)) {
      updates.showcaseHighlights = showcaseHighlights.map((it = {}) => ({
        name: typeof it.name === "string" ? it.name : "",
        note: typeof it.note === "string" ? it.note : "",
        tag: typeof it.tag === "string" ? it.tag : "",
        price: typeof it.price !== "undefined" ? Math.max(0, Number(it.price || 0)) : 0,
        image: sanitizeHttpUrl(it.image, { allowRelative: true }),
      }));
    }
    if (Array.isArray(showcaseCommunityNotes)) {
      updates.showcaseCommunityNotes = showcaseCommunityNotes.map((it = {}) => ({
        quote: typeof it.quote === "string" ? it.quote : "",
        name: typeof it.name === "string" ? it.name : "",
        tag: typeof it.tag === "string" ? it.tag : "",
      }));
    }
    if (Array.isArray(showcaseCommunityShots)) {
      updates.showcaseCommunityShots = showcaseCommunityShots
        .filter((s) => typeof s === "string")
        .map((s) => sanitizeHttpUrl(s, { allowRelative: true }))
        .filter(Boolean);
    }
    if (Array.isArray(showcaseNonSmokingShots)) {
      updates.showcaseNonSmokingShots = showcaseNonSmokingShots
        .filter((s) => typeof s === "string")
        .map((s) => sanitizeHttpUrl(s, { allowRelative: true }))
        .filter(Boolean);
    }
    if (Array.isArray(quickOrderItemIds)) {
      updates.quickOrderItemIds = quickOrderItemIds.map((id) => String(id || "").trim()).filter(Boolean);
    }
    if (Array.isArray(quickOrderCigarette25Ids)) {
      updates.quickOrderCigarette25Ids = quickOrderCigarette25Ids.map((id) => String(id || "").trim()).filter(Boolean);
    }
    if (Array.isArray(quickOrderCigarette30Ids)) {
      updates.quickOrderCigarette30Ids = quickOrderCigarette30Ids.map((id) => String(id || "").trim()).filter(Boolean);
    }
    if (Array.isArray(quickOrderCategories)) {
      updates.quickOrderCategories = quickOrderCategories.map((c) => String(c || "").trim()).filter(Boolean);
    }
    if (Array.isArray(cigaretteCategories)) {
      updates.cigaretteCategories = cigaretteCategories.map((c) => String(c || "").trim()).filter(Boolean);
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

exports.deleteCafe = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.params.id);
    if (!cafeId) return res.status(400).json({ message: "Invalid cafeId" });
    const cafe = await Cafe.findById(cafeId);
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });

    await Promise.all([
      Table.deleteMany({ cafeId }),
      MenuItem.deleteMany({ cafeId }),
      Order.deleteMany({ cafeId }),
    ]);
    await cafe.deleteOne();

    return res.json({ message: "Cafe deleted" });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

