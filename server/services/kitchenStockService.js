const Cafe = require("../models/Cafe");
const MenuItem = require("../models/MenuItem");
const { buildCigaretteCategorySet, isCigaretteMenuItem } = require("../utils/cigarettes");
const { createBalanceLedger } = require("./balanceRolloverService");

const kitchenLedger = createBalanceLedger({
  principalField: "kitchenPrincipalBalance",
  previousDayField: "kitchenPreviousDayBalance",
  rolloverDateField: "kitchenBalanceRolloverDateIst",
  logPrefix: "[kitchen-rollover]",
});

const SYRUP_FLAVORS = [
  "Orange",
  "Mango",
  "Bubblegum",
  "Green Apple",
  "Hazelnut",
  "Blueberry",
  "Cranberry",
  "Watermelon",
  "Vanilla",
  "Caramel",
  "Strawberry",
];

const SYRUP_STOCK_ITEMS = SYRUP_FLAVORS.map((flavor) => ({
  key: `syrup_${flavor.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
  name: `${flavor} Syrup`,
  group: "syrup",
  unitLabel: "bottles",
  packName: "bottle",
  unitsPerPack: 1,
  packDescription: "Syrup · 1 unit = 1 bottle",
  defaultLowThreshold: 1,
}));

const KITCHEN_STOCK_CATALOG = [
  // Beverages & direct 1:1 items
  { key: "water_bottles", name: "Water Bottles", group: "beverage", unitLabel: "bottles", packName: "bag", unitsPerPack: 25, packDescription: "1 bag = 25 bottles", defaultLowThreshold: 5 },
  { key: "diet_coke", name: "Diet Coke", group: "beverage", unitLabel: "cans", packName: "can", unitsPerPack: 1, packDescription: "1 unit = 1 can/bottle", defaultLowThreshold: 5 },
  { key: "monster", name: "Monster", group: "beverage", unitLabel: "cans", packName: "can", unitsPerPack: 1, packDescription: "1 unit = 1 can", defaultLowThreshold: 3 },
  { key: "red_bull", name: "Red Bull", group: "beverage", unitLabel: "cans", packName: "can", unitsPerPack: 1, packDescription: "1 unit = 1 can", defaultLowThreshold: 3 },
  { key: "ginger_ale", name: "Ginger Ale", group: "beverage", unitLabel: "bottles", packName: "bottle", unitsPerPack: 1, packDescription: "1 unit = 1 bottle", defaultLowThreshold: 3 },
  { key: "tonic_water", name: "Tonic Water", group: "beverage", unitLabel: "bottles", packName: "bottle", unitsPerPack: 1, packDescription: "1 unit = 1 bottle", defaultLowThreshold: 3 },
  { key: "cake_pastry", name: "Cake / Pastry", group: "beverage", unitLabel: "pcs", packName: "pc", unitsPerPack: 1, packDescription: "1 unit = 1 piece", defaultLowThreshold: 3 },
  { key: "kitkat", name: "KitKat", group: "beverage", unitLabel: "units", packName: "unit", unitsPerPack: 1, packDescription: "1 unit per KitKat drink ordered", defaultLowThreshold: 3 },

  // Ingredients & pack-to-unit conversions
  { key: "sandwich_bread", name: "Sandwich Bread", group: "ingredient", unitLabel: "slices", packName: "pkt", unitsPerPack: 18, packDescription: "1 pkt = 9 sandwiches (18 slices)", defaultLowThreshold: 18 },
  { key: "burger_bun", name: "Burger Bun", group: "ingredient", unitLabel: "buns", packName: "pkt", unitsPerPack: 2, packDescription: "1 pkt = 2 burgers", defaultLowThreshold: 4 },
  { key: "multigrain_bread", name: "Multigrain Bread", group: "ingredient", unitLabel: "servings", packName: "pkt", unitsPerPack: 1, packDescription: "1 pkt = 1 serving", defaultLowThreshold: 2 },
  { key: "cheese_slice", name: "Cheese Slice", group: "ingredient", unitLabel: "pcs", packName: "pkt", unitsPerPack: 10, packDescription: "1 pkt = 10 pieces", defaultLowThreshold: 10 },
  { key: "cheese_cube", name: "Cheese Cube", group: "ingredient", unitLabel: "pcs", packName: "pkt", unitsPerPack: 8, packDescription: "1 pkt = 8 pieces", defaultLowThreshold: 4 },
  { key: "patty", name: "Patty", group: "ingredient", unitLabel: "pcs", packName: "pkt", unitsPerPack: 6, packDescription: "1 pkt = 6 pieces", defaultLowThreshold: 6 },
  { key: "maggi", name: "Maggi", group: "ingredient", unitLabel: "slabs", packName: "pkt", unitsPerPack: 12, packDescription: "1 pkt = 12 pieces/slabs (1.5 slabs/plate)", defaultLowThreshold: 6 },
  { key: "fries", name: "Fries", group: "ingredient", unitLabel: "g", packName: "pkt", unitsPerPack: 1500, packDescription: "1.5 kg (1500 g) / 2.5 kg (2500 g) · 180 g/plate", defaultLowThreshold: 720, supportsFriesPackSizes: true },
  { key: "brownie", name: "Brownie", group: "ingredient", unitLabel: "pcs", packName: "pkt", unitsPerPack: 3, packDescription: "1 pkt = 3 pieces (1 pc/order)", defaultLowThreshold: 3 },
  { key: "egg", name: "Egg", group: "ingredient", unitLabel: "eggs", packName: "tray", unitsPerPack: 12, packDescription: "1 tray/pkt = 12 pieces", defaultLowThreshold: 6 },
  { key: "paneer", name: "Paneer", group: "ingredient", unitLabel: "g", packName: "pkt", unitsPerPack: 200, packDescription: "200 g per pkt", defaultLowThreshold: 200 },
  { key: "butter", name: "Butter", group: "ingredient", unitLabel: "g", packName: "pkt", unitsPerPack: 250, packDescription: "250 g per pkt", defaultLowThreshold: 250 },
  { key: "nutella", name: "Nutella", group: "ingredient", unitLabel: "g", packName: "pack", unitsPerPack: 20, packDescription: "20 g per pack", defaultLowThreshold: 40 },
  { key: "cold_brew_beans", name: "Cold Brew Beans", group: "ingredient", unitLabel: "kg", packName: "pkt", unitsPerPack: 1, packDescription: "1 kg per pkt", defaultLowThreshold: 1 },
  { key: "coffee_beans", name: "Coffee Beans", group: "ingredient", unitLabel: "kg", packName: "pkt", unitsPerPack: 3, packDescription: "3 kg per pkt", defaultLowThreshold: 3 },

  // Other consumables
  { key: "sugar_bag", name: "Sugar Bag", group: "consumable", unitLabel: "kg", packName: "bag", unitsPerPack: 1, packDescription: "1 kg per bag", defaultLowThreshold: 1 },
  { key: "ice_tea_powder", name: "Ice Tea Powder", group: "consumable", unitLabel: "pkts", packName: "pkt", unitsPerPack: 1, packDescription: "1 pkt", defaultLowThreshold: 1 },
  { key: "chocolate_powder", name: "Chocolate Powder", group: "consumable", unitLabel: "pkts", packName: "pkt", unitsPerPack: 1, packDescription: "1 pkt", defaultLowThreshold: 1 },
  { key: "milk", name: "Milk", group: "consumable", unitLabel: "units", packName: "unit", unitsPerPack: 1, packDescription: "Standard unit", defaultLowThreshold: 2 },
  { key: "oil", name: "Oil", group: "consumable", unitLabel: "units", packName: "unit", unitsPerPack: 1, packDescription: "Standard unit", defaultLowThreshold: 1 },
  { key: "whipped_cream", name: "Whipped Cream", group: "consumable", unitLabel: "pkts", packName: "pkt", unitsPerPack: 1, packDescription: "1 pkt / unit", defaultLowThreshold: 1 },
  { key: "white_sugar", name: "White Sugar", group: "consumable", unitLabel: "pkts", packName: "pkt", unitsPerPack: 1, packDescription: "1 pkt / unit", defaultLowThreshold: 1 },
  { key: "brown_sugar", name: "Brown Sugar", group: "consumable", unitLabel: "pkts", packName: "pkt", unitsPerPack: 1, packDescription: "1 pkt / unit", defaultLowThreshold: 1 },
  { key: "condensed_milk", name: "Condensed Milk", group: "consumable", unitLabel: "tins", packName: "tin", unitsPerPack: 1, packDescription: "1 tin / pkt", defaultLowThreshold: 1 },

  // Individual Syrup Flavors
  ...SYRUP_STOCK_ITEMS,
];

const CATALOG_BY_KEY = new Map(KITCHEN_STOCK_CATALOG.map((item) => [item.key, item]));

function resolveUnitsPerPack(catalogItem, storedItem) {
  if (catalogItem.key === "fries") {
    return Number(storedItem?.friesPackSizeKg) === 2.5 ? 2500 : 1500;
  }
  return catalogItem.unitsPerPack;
}

function hydrateStockItems(cafe) {
  const hiddenSet = new Set(
    (Array.isArray(cafe?.kitchenHiddenStockKeys) ? cafe.kitchenHiddenStockKeys : []).map((k) =>
      String(k)
    )
  );
  const storedList = Array.isArray(cafe?.kitchenStockItems) ? cafe.kitchenStockItems : [];
  const storedMap = new Map(
    storedList
      .filter((it) => it && it.key)
      .map((it) => [String(it.key), it])
  );

  const catalogItems = KITCHEN_STOCK_CATALOG.filter((def) => !hiddenSet.has(def.key)).map((def) => {
    const stored = storedMap.get(def.key);
    const friesPackSizeKg = def.key === "fries" && Number(stored?.friesPackSizeKg) === 2.5 ? 2.5 : 1.5;
    const unitsPerPack = resolveUnitsPerPack(def, { friesPackSizeKg });
    const unitsRemaining = Math.max(0, Number(Number(stored?.unitsRemaining ?? 0).toFixed(2)));
    const lowStockThreshold = stored && Number.isFinite(Number(stored.lowStockThreshold))
      ? Math.max(0, Number(stored.lowStockThreshold))
      : def.defaultLowThreshold;
    const packsRemaining = Number((unitsRemaining / unitsPerPack).toFixed(2));
    const isLowStock = unitsRemaining <= lowStockThreshold;

    return {
      key: def.key,
      name: def.name,
      group: def.group,
      unitLabel: def.unitLabel,
      packName: def.packName,
      unitsPerPack,
      packDescription: def.packDescription,
      supportsFriesPackSizes: Boolean(def.supportsFriesPackSizes),
      friesPackSizeKg: def.key === "fries" ? friesPackSizeKg : undefined,
      unitsRemaining,
      packsRemaining,
      lowStockThreshold,
      isLowStock,
      isCustom: false,
    };
  });

  const customItems = storedList
    .filter((it) => it && it.key && !CATALOG_BY_KEY.has(String(it.key)) && !hiddenSet.has(String(it.key)))
    .map((stored) => {
      const unitsPerPack = Math.max(0.01, Number(stored.unitsPerPack || 1));
      const unitsRemaining = Math.max(0, Number(Number(stored.unitsRemaining ?? 0).toFixed(2)));
      const lowStockThreshold = Number.isFinite(Number(stored.lowStockThreshold))
        ? Math.max(0, Number(stored.lowStockThreshold))
        : 0;
      const packsRemaining = Number((unitsRemaining / unitsPerPack).toFixed(2));
      const unitLabel = String(stored.unitLabel || "units").trim() || "units";
      const packName = String(stored.packName || "unit").trim() || "unit";

      return {
        key: String(stored.key),
        name: String(stored.name || stored.key).trim(),
        group: String(stored.group || "consumable"),
        unitLabel,
        packName,
        unitsPerPack,
        packDescription: `Custom item (1 ${packName} = ${unitsPerPack} ${unitLabel})`,
        supportsFriesPackSizes: false,
        friesPackSizeKg: undefined,
        unitsRemaining,
        packsRemaining,
        lowStockThreshold,
        isLowStock: unitsRemaining <= lowStockThreshold,
        isCustom: true,
      };
    });

  return [...catalogItems, ...customItems];
}

function serializeStockItems(items) {
  return (Array.isArray(items) ? items : []).map((it) => {
    const base = {
      key: it.key,
      unitsRemaining: it.unitsRemaining,
      lowStockThreshold: it.lowStockThreshold,
      friesPackSizeKg: it.friesPackSizeKg || 1.5,
    };
    if (it.isCustom) {
      base.name = it.name;
      base.group = it.group;
      base.unitLabel = it.unitLabel;
      base.packName = it.packName;
      base.unitsPerPack = it.unitsPerPack;
      base.isCustom = true;
    }
    return base;
  });
}

function buildCustomStockKey(name, existingKeys) {
  const slug = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "item";
  const baseKey = `custom_${slug}`;
  if (!existingKeys.has(baseKey)) return baseKey;
  let suffix = 2;
  while (existingKeys.has(`${baseKey}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseKey}_${suffix}`;
}

function buildLowStockReminders(stockItems) {
  return (Array.isArray(stockItems) ? stockItems : [])
    .filter((item) => item.isLowStock)
    .map((item) => ({
      key: item.key,
      name: item.name,
      unitsRemaining: item.unitsRemaining,
      packsRemaining: item.packsRemaining,
      unitLabel: item.unitLabel,
      lowStockThreshold: item.lowStockThreshold,
      message: `Low Stock: ${item.name} needs a refill`,
    }));
}

function buildKitchenStocksResponse(cafe, balanceSnapshot) {
  const items = hydrateStockItems(cafe);
  const lowStockReminders = buildLowStockReminders(items);
  return {
    ...balanceSnapshot,
    eggPerOmelette: Number(cafe?.kitchenEggPerOmelette || 2),
    vegetablesPrincipal: Number(Number(cafe?.kitchenVegetablesPrincipal || 0).toFixed(2)),
    items,
    lowStockReminders,
  };
}

/**
 * Pure recipe mapper returning Map<stockKey, unitsToDeduct> for an order's items.
 */
function computeOrderIngredientDeductions(
  items,
  { menuMap = new Map(), categorySet = new Set(), eggPerOmelette = 2 } = {}
) {
  const deductions = new Map();
  const addDeduction = (key, qty) => {
    const val = Number(qty || 0);
    if (!key || val <= 0) return;
    deductions.set(key, Number(((deductions.get(key) || 0) + val).toFixed(4)));
  };

  for (const line of Array.isArray(items) ? items : []) {
    const qty = Math.max(0, Number(line?.qty || 0));
    if (!qty) continue;
    const menuDoc = menuMap.get(String(line?.menuItemId || ""));
    if (isCigaretteMenuItem(menuDoc || line, categorySet)) continue;

    const name = String(line?.name || menuDoc?.name || "").trim().toLowerCase();
    const category = String(line?.category || menuDoc?.category || "").trim().toLowerCase();

    if (name.includes("sandwich")) {
      addDeduction("sandwich_bread", 2 * qty);
      addDeduction("cheese_cube", 0.5 * qty);
      addDeduction("cheese_slice", 1 * qty);
      addDeduction("patty", 1 * qty);
    } else if (name.includes("burger")) {
      addDeduction("burger_bun", 1 * qty);
      addDeduction("cheese_slice", 1 * qty);
      addDeduction("patty", 1 * qty);
    } else if (name.includes("maggi")) {
      addDeduction("maggi", 1.5 * qty);
      if (name.includes("cheese")) {
        addDeduction("cheese_cube", 0.5 * qty);
        addDeduction("cheese_slice", 1 * qty);
      }
    } else if (name.includes("multigrain")) {
      addDeduction("multigrain_bread", 1 * qty);
      addDeduction("cheese_slice", 1 * qty);
    } else if (name.includes("fries")) {
      addDeduction("fries", 180 * qty);
    } else if (name.includes("omelette") || name.includes("omelet")) {
      addDeduction("egg", Math.max(0.5, Number(eggPerOmelette || 2)) * qty);
    } else if (name.includes("brownie")) {
      addDeduction("brownie", 1 * qty);
    } else if (
      name.includes("pastry") ||
      category.includes("pastry") ||
      name.includes("cake") ||
      name.includes("tiramisu")
    ) {
      addDeduction("cake_pastry", 1 * qty);
    }

    // 1:1 beverage deductions (also covers Diet Coke Espresso / Ginger Ale Espresso)
    if (name.includes("water")) {
      if (name.includes("tonic")) addDeduction("tonic_water", 1 * qty);
      else addDeduction("water_bottles", 1 * qty);
    } else if (name.includes("diet coke")) {
      addDeduction("diet_coke", 1 * qty);
    } else if (name.includes("monster")) {
      addDeduction("monster", 1 * qty);
    } else if (name.includes("red bull") || name.includes("redbull")) {
      addDeduction("red_bull", 1 * qty);
    } else if (name.includes("ginger ale")) {
      addDeduction("ginger_ale", 1 * qty);
    } else if (name.includes("tonic")) {
      addDeduction("tonic_water", 1 * qty);
    } else if (name.includes("kitkat") || name.includes("kit kat")) {
      addDeduction("kitkat", 1 * qty);
    }
  }

  return deductions;
}

const KITCHEN_CAFE_SELECT =
  "kitchenPrincipalBalance kitchenPreviousDayBalance kitchenBalanceRolloverDateIst kitchenEggPerOmelette kitchenVegetablesPrincipal kitchenStockItems kitchenHiddenStockKeys";

async function getKitchenStocksSnapshot(cafeId, now = new Date()) {
  const [balanceSnapshot, cafe] = await Promise.all([
    kitchenLedger.ensureRolloverForCafe(cafeId, now),
    Cafe.findById(cafeId).select(KITCHEN_CAFE_SELECT).lean(),
  ]);
  if (!cafe || !balanceSnapshot) return null;
  return buildKitchenStocksResponse(cafe, balanceSnapshot);
}

async function addCustomKitchenStockItem(cafeId, { name, quantity } = {}) {
  const cleanName = String(name || "").trim();
  if (!cleanName) {
    const err = new Error("Stock item name is required");
    err.status = 400;
    throw err;
  }

  const parsedQuantity =
    quantity === undefined || quantity === null || String(quantity).trim() === ""
      ? Number.NaN
      : Number(quantity);
  if (!Number.isFinite(parsedQuantity) || parsedQuantity < 0) {
    const err = new Error("Valid non-negative quantity is required");
    err.status = 400;
    throw err;
  }

  const cafe = await Cafe.findById(cafeId).select(KITCHEN_CAFE_SELECT).lean();
  if (!cafe) return null;

  const hydrated = hydrateStockItems(cafe);
  const duplicate = hydrated.find(
    (item) => item.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) {
    const err = new Error(`Stock item "${duplicate.name}" already exists`);
    err.status = 400;
    throw err;
  }

  const hiddenKeys = new Set(
    (Array.isArray(cafe.kitchenHiddenStockKeys) ? cafe.kitchenHiddenStockKeys : []).map((k) =>
      String(k)
    )
  );
  const hiddenCatalogMatch = KITCHEN_STOCK_CATALOG.find(
    (def) => hiddenKeys.has(def.key) && def.name.trim().toLowerCase() === cleanName.toLowerCase()
  );

  let nextList;
  if (hiddenCatalogMatch) {
    hiddenKeys.delete(hiddenCatalogMatch.key);
    const restoredUnits = Number(parsedQuantity.toFixed(2));
    nextList = serializeStockItems([
      ...hydrated.filter((it) => it.key !== hiddenCatalogMatch.key),
      {
        key: hiddenCatalogMatch.key,
        unitsRemaining: restoredUnits,
        lowStockThreshold: hiddenCatalogMatch.defaultLowThreshold,
        friesPackSizeKg: 1.5,
        isCustom: false,
      },
    ]);
  } else {
    const existingKeys = new Set(hydrated.map((item) => item.key));
    const newItem = {
      key: buildCustomStockKey(cleanName, existingKeys),
      name: cleanName,
      group: "consumable",
      unitLabel: "units",
      packName: "unit",
      unitsPerPack: 1,
      unitsRemaining: Number(parsedQuantity.toFixed(2)),
      lowStockThreshold: 0,
      friesPackSizeKg: 1.5,
      isCustom: true,
    };
    nextList = [...serializeStockItems(hydrated), newItem];
  }

  const updatedCafe = await Cafe.findByIdAndUpdate(
    cafeId,
    {
      $set: {
        kitchenStockItems: nextList,
        kitchenHiddenStockKeys: [...hiddenKeys],
      },
    },
    { new: true }
  )
    .select(KITCHEN_CAFE_SELECT)
    .lean();

  const balanceSnapshot = await kitchenLedger.ensureRolloverForCafe(cafeId);
  return buildKitchenStocksResponse(
    updatedCafe || {
      ...cafe,
      kitchenStockItems: nextList,
      kitchenHiddenStockKeys: [...hiddenKeys],
    },
    balanceSnapshot
  );
}

async function deleteKitchenStockEntry(cafeId, key) {
  const targetKey = String(key || "").trim();
  if (!targetKey) {
    const err = new Error("Stock item key is required");
    err.status = 400;
    throw err;
  }

  const cafe = await Cafe.findById(cafeId).select(KITCHEN_CAFE_SELECT).lean();
  if (!cafe) return null;

  const hydrated = hydrateStockItems(cafe);
  const existing = hydrated.find((item) => item.key === targetKey);
  if (!existing) {
    const err = new Error("Stock item not found");
    err.status = 404;
    throw err;
  }

  const nextList = serializeStockItems(hydrated.filter((item) => item.key !== targetKey));
  const nextHiddenKeys = new Set(
    (Array.isArray(cafe.kitchenHiddenStockKeys) ? cafe.kitchenHiddenStockKeys : []).map((k) =>
      String(k)
    )
  );
  if (CATALOG_BY_KEY.has(targetKey)) {
    nextHiddenKeys.add(targetKey);
  }

  const updatedCafe = await Cafe.findByIdAndUpdate(
    cafeId,
    {
      $set: {
        kitchenStockItems: nextList,
        kitchenHiddenStockKeys: [...nextHiddenKeys],
      },
    },
    { new: true }
  )
    .select(KITCHEN_CAFE_SELECT)
    .lean();

  const balanceSnapshot = await kitchenLedger.ensureRolloverForCafe(cafeId);
  return buildKitchenStocksResponse(
    updatedCafe || {
      ...cafe,
      kitchenStockItems: nextList,
      kitchenHiddenStockKeys: [...nextHiddenKeys],
    },
    balanceSnapshot
  );
}

async function updateKitchenStockEntry(
  cafeId,
  {
    key,
    addPacks = 0,
    setPacks = null,
    setUnits = null,
    deductUnits = null,
    lowStockThreshold = null,
    friesPackSizeKg = null,
  }
) {
  const targetKey = String(key || "").trim();
  const cafe = await Cafe.findById(cafeId).select(KITCHEN_CAFE_SELECT).lean();
  if (!cafe) return null;

  const hydrated = hydrateStockItems(cafe);
  const current = hydrated.find((item) => item.key === targetKey);
  if (!current) {
    const err = new Error("Unknown kitchen stock item key");
    err.status = 400;
    throw err;
  }

  const def = CATALOG_BY_KEY.get(targetKey);
  let nextFriesSize = targetKey === "fries" ? current.friesPackSizeKg : 1.5;
  if (targetKey === "fries" && (Number(friesPackSizeKg) === 1.5 || Number(friesPackSizeKg) === 2.5)) {
    nextFriesSize = Number(friesPackSizeKg);
  }
  const unitsPerPack = def
    ? resolveUnitsPerPack(def, { friesPackSizeKg: nextFriesSize })
    : Math.max(0.01, Number(current.unitsPerPack || 1));

  let nextUnits = current.unitsRemaining;
  if (deductUnits !== null && deductUnits !== undefined && String(deductUnits).trim() !== "") {
    const parsedDeduct = Number(deductUnits);
    if (!Number.isFinite(parsedDeduct) || parsedDeduct <= 0) {
      const err = new Error("Units to remove must be a positive number");
      err.status = 400;
      throw err;
    }
    nextUnits = Math.max(0, Number((nextUnits - parsedDeduct).toFixed(2)));
  } else if (setUnits !== null && setUnits !== undefined && setUnits !== "") {
    const parsedUnits = Number(setUnits);
    if (!Number.isFinite(parsedUnits) || parsedUnits < 0) {
      const err = new Error("Units must be non-negative");
      err.status = 400;
      throw err;
    }
    nextUnits = Number(parsedUnits.toFixed(2));
  } else if (setPacks !== null && setPacks !== undefined && setPacks !== "") {
    const parsedPacks = Number(setPacks);
    if (!Number.isFinite(parsedPacks) || parsedPacks < 0) {
      const err = new Error("Packets must be non-negative");
      err.status = 400;
      throw err;
    }
    nextUnits = Number((parsedPacks * unitsPerPack).toFixed(2));
  } else if (Number(addPacks) !== 0) {
    const deltaPacks = Number(addPacks);
    if (!Number.isFinite(deltaPacks)) {
      const err = new Error("Invalid packet adjustment");
      err.status = 400;
      throw err;
    }
    nextUnits = Math.max(0, Number((nextUnits + deltaPacks * unitsPerPack).toFixed(2)));
  }

  let nextThreshold = current.lowStockThreshold;
  if (lowStockThreshold !== null && lowStockThreshold !== undefined && lowStockThreshold !== "") {
    const parsedThresh = Number(lowStockThreshold);
    if (!Number.isFinite(parsedThresh) || parsedThresh < 0) {
      const err = new Error("Low-stock threshold must be non-negative");
      err.status = 400;
      throw err;
    }
    nextThreshold = Number(parsedThresh.toFixed(2));
  }

  const nextList = serializeStockItems(
    hydrated.map((it) => {
      if (it.key !== targetKey) return it;
      return {
        ...it,
        unitsRemaining: nextUnits,
        lowStockThreshold: nextThreshold,
        friesPackSizeKg: targetKey === "fries" ? nextFriesSize : it.friesPackSizeKg,
      };
    })
  );

  const updatedCafe = await Cafe.findByIdAndUpdate(
    cafeId,
    { $set: { kitchenStockItems: nextList } },
    { new: true }
  )
    .select(KITCHEN_CAFE_SELECT)
    .lean();

  const balanceSnapshot = await kitchenLedger.ensureRolloverForCafe(cafeId);
  return buildKitchenStocksResponse(updatedCafe || { ...cafe, kitchenStockItems: nextList }, balanceSnapshot);
}

/**
 * Deducts recipe-based kitchen ingredients from cafe.kitchenStockItems for an order.
 */
async function deductKitchenStockForOrder(cafeId, items) {
  const list = Array.isArray(items) ? items : [];
  if (!cafeId || list.length === 0) return null;

  const menuIds = list.map((line) => line?.menuItemId).filter(Boolean);
  const [cafe, menuDocs] = await Promise.all([
    Cafe.findById(cafeId).select(`cigaretteCategories ${KITCHEN_CAFE_SELECT}`).lean(),
    menuIds.length > 0
      ? MenuItem.find({ _id: { $in: menuIds }, cafeId }).select("_id name category").lean()
      : Promise.resolve([]),
  ]);
  if (!cafe) return null;

  const categorySet = buildCigaretteCategorySet(cafe);
  const menuMap = new Map(menuDocs.map((doc) => [String(doc._id), doc]));
  const deductions = computeOrderIngredientDeductions(list, {
    menuMap,
    categorySet,
    eggPerOmelette: Number(cafe.kitchenEggPerOmelette || 2),
  });

  if (deductions.size === 0) return null;

  const hydrated = hydrateStockItems(cafe);
  const nextStockItems = serializeStockItems(
    hydrated.map((item) => {
      const deduct = deductions.get(item.key) || 0;
      return {
        ...item,
        unitsRemaining: Math.max(0, Number((item.unitsRemaining - deduct).toFixed(2))),
      };
    })
  );

  const updatedCafe = await Cafe.findByIdAndUpdate(
    cafeId,
    { $set: { kitchenStockItems: nextStockItems } },
    { new: true }
  )
    .select(KITCHEN_CAFE_SELECT)
    .lean();

  const balanceSnapshot = await kitchenLedger.ensureRolloverForCafe(cafeId);
  return buildKitchenStocksResponse(updatedCafe || { ...cafe, kitchenStockItems: nextStockItems }, balanceSnapshot);
}

async function resetAllKitchenStockCounts(cafeId) {
  const cafe = await Cafe.findById(cafeId).select(KITCHEN_CAFE_SELECT).lean();
  if (!cafe) return null;

  const hydrated = hydrateStockItems(cafe);
  const resetList = serializeStockItems(
    hydrated.map((it) => ({
      ...it,
      unitsRemaining: 0,
    }))
  );

  const updatedCafe = await Cafe.findByIdAndUpdate(
    cafeId,
    { $set: { kitchenStockItems: resetList } },
    { new: true }
  )
    .select(KITCHEN_CAFE_SELECT)
    .lean();

  const balanceSnapshot = await kitchenLedger.ensureRolloverForCafe(cafeId);
  return buildKitchenStocksResponse(
    updatedCafe || { ...cafe, kitchenStockItems: resetList },
    balanceSnapshot
  );
}

module.exports = {
  KITCHEN_STOCK_CATALOG,
  CATALOG_BY_KEY,
  hydrateStockItems,
  buildLowStockReminders,
  computeOrderIngredientDeductions,
  getKitchenStocksSnapshot,
  addCustomKitchenStockItem,
  updateKitchenStockEntry,
  deleteKitchenStockEntry,
  resetAllKitchenStockCounts,
  deductKitchenStockForOrder,
  ensureKitchenBalanceRolloverForCafe: kitchenLedger.ensureRolloverForCafe,
  rolloverAllKitchenBalancesAtMidnightIst: kitchenLedger.rolloverAllCafes,
  deductFromKitchenBalances: kitchenLedger.deductFromBalances,
  startDailyKitchenRolloverJob: kitchenLedger.startDailyRolloverJob,
};
