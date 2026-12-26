const mongoose = require("mongoose");

const cafeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    address: { type: String, default: "", trim: true },
    numberOfTables: { type: Number, default: 0, min: 0 },
    logoUrl: { type: String, default: "", trim: true },
    brandImageUrl: { type: String, default: "", trim: true },
    upiQrUrl: { type: String, default: "", trim: true },
    /** Canonical origin for customer app links in printed table QRs (e.g. https://order.example.com). */
    customerOrderBaseUrl: { type: String, default: "", trim: true },
    taxPercent: { type: Number, default: 0, min: 0 },
    discountType: { type: String, enum: ["percent", "fixed"], default: "percent" },
    discountValue: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    /** Optional geofence: ordering requires client coords within radius (meters) */
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    serviceRadiusMeters: { type: Number, default: 0, min: 0 },
    quickOrderItemIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "MenuItem" }],
      default: [],
    },
    quickOrderCigarette25Ids: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "MenuItem" }],
      default: [],
    },
    quickOrderCigarette30Ids: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "MenuItem" }],
      default: [],
    },
    /**
     * Menu categories treated as cigarettes (counter-only; hidden from QR menu).
     * Empty → defaults to ["Cigarettes"].
     */
    cigaretteCategories: {
      type: [{ type: String, trim: true }],
      default: [],
    },
    /** Current day's cigarette principal float (resets to 0 at 00:00 IST after rollover). */
    cigarettePrincipalBalance: { type: Number, default: 0 },
    /** Read-only carryover from previous day's remaining principal balance; deducted first. */
    cigarettePreviousDayBalance: { type: Number, default: 0 },
    /** YYYY-MM-DD in IST (Asia/Kolkata) marking the latest completed rollover date. */
    cigaretteBalanceRolloverDateIst: { type: String, default: "", trim: true },
    /** Current day's kitchen stocks principal float (resets to 0 at 00:00 IST after rollover). */
    kitchenPrincipalBalance: { type: Number, default: 0 },
    /** Read-only carryover from previous day's remaining kitchen principal; deducted first. */
    kitchenPreviousDayBalance: { type: Number, default: 0 },
    /** YYYY-MM-DD in IST marking the latest completed kitchen stocks rollover date. */
    kitchenBalanceRolloverDateIst: { type: String, default: "", trim: true },
    /** Configurable egg count deducted per omelette order (default 2 eggs). */
    kitchenEggPerOmelette: { type: Number, default: 2, min: 0.5 },
    /** Amount-only daily principal (INR) tracked for Vegetables. */
    kitchenVegetablesPrincipal: { type: Number, default: 0, min: 0 },
    /** Kitchen Stocks inventory (beverages, ingredients, and consumables). */
    kitchenStockItems: {
      type: [
        new mongoose.Schema(
          {
            key: { type: String, required: true, trim: true },
            unitsRemaining: { type: Number, default: 0, min: 0 },
            lowStockThreshold: { type: Number, default: 0, min: 0 },
            friesPackSizeKg: { type: Number, default: 1.5 },
            name: { type: String, default: "", trim: true },
            group: { type: String, default: "consumable", trim: true },
            unitLabel: { type: String, default: "units", trim: true },
            packName: { type: String, default: "unit", trim: true },
            unitsPerPack: { type: Number, default: 1, min: 0.01 },
            isCustom: { type: Boolean, default: false },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    /** Keys of built-in Kitchen Stock catalog items hidden/removed by staff. */
    kitchenHiddenStockKeys: {
      type: [{ type: String, trim: true }],
      default: [],
    },
    /** Admin-managed ordered list of category names shown in the kitchen quick-order grid */
    quickOrderCategories: {
      type: [{ type: String, trim: true }],
      default: [],
    },
    /** Owner-configured theme (applied via CSS variables on customer app) */
    primaryColor: { type: String, default: "", trim: true },
    accentColor: { type: String, default: "", trim: true },
    venueTimezone: { type: String, default: "UTC", trim: true },
    /** Marketing site content */
    showcaseHighlights: [
      {
        name: { type: String, default: "", trim: true },
        note: { type: String, default: "", trim: true },
        tag: { type: String, default: "", trim: true },
        price: { type: Number, default: 0, min: 0 },
        image: { type: String, default: "", trim: true },
      },
    ],
    showcaseCommunityNotes: [
      {
        quote: { type: String, default: "", trim: true },
        name: { type: String, default: "", trim: true },
        tag: { type: String, default: "", trim: true },
      },
    ],
    showcaseCommunityShots: [{ type: String, default: "", trim: true }],
    /** Marketing site: non-smoking area gallery */
    showcaseNonSmokingShots: [{ type: String, default: "", trim: true }],
  },
  { timestamps: true }
);

module.exports = mongoose.model("Cafe", cafeSchema);
