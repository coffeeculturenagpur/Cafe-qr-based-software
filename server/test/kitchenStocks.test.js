const test = require("node:test");
const assert = require("node:assert/strict");

const Cafe = require("../models/Cafe");
const {
  KITCHEN_STOCK_CATALOG,
  hydrateStockItems,
  buildLowStockReminders,
  computeOrderIngredientDeductions,
  deductFromKitchenBalances,
  addCustomKitchenStockItem,
  updateKitchenStockEntry,
  deleteKitchenStockEntry,
  resetAllKitchenStockCounts,
} = require("../services/kitchenStockService");

test("Kitchen Stock catalog covers all required items and pack conversions", () => {
  const hydrated = hydrateStockItems({
    kitchenStockItems: [
      { key: "sandwich_bread", unitsRemaining: 18, lowStockThreshold: 18 },
      { key: "fries", unitsRemaining: 2500, lowStockThreshold: 720, friesPackSizeKg: 2.5 },
      { key: "water_bottles", unitsRemaining: 25, lowStockThreshold: 5 },
      { key: "maggi", unitsRemaining: 12, lowStockThreshold: 6 },
      { key: "cheese_slice", unitsRemaining: 8, lowStockThreshold: 10 },
    ],
  });

  assert.ok(KITCHEN_STOCK_CATALOG.length >= 43);
  const bread = hydrated.find((i) => i.key === "sandwich_bread");
  assert.equal(bread.unitsPerPack, 18);
  assert.equal(bread.packsRemaining, 1);
  assert.equal(bread.isLowStock, true);

  const fries = hydrated.find((i) => i.key === "fries");
  assert.equal(fries.unitsPerPack, 2500);
  assert.equal(fries.packsRemaining, 1);
  assert.equal(fries.isLowStock, false);

  const water = hydrated.find((i) => i.key === "water_bottles");
  assert.equal(water.unitsPerPack, 25);
  assert.equal(water.packsRemaining, 1);

  const maggi = hydrated.find((i) => i.key === "maggi");
  assert.equal(maggi.unitsPerPack, 12);
  assert.equal(maggi.packsRemaining, 1);

  assert.equal(hydrated.filter((i) => i.group === "syrup").length, 11);
  assert.ok(hydrated.find((i) => i.key === "kitkat"));
  assert.ok(hydrated.find((i) => i.key === "paneer" && i.unitsPerPack === 200));
  assert.ok(hydrated.find((i) => i.key === "butter" && i.unitsPerPack === 250));
  assert.ok(hydrated.find((i) => i.key === "nutella" && i.unitsPerPack === 20));
  assert.ok(hydrated.find((i) => i.key === "sugar_bag" && i.unitsPerPack === 1));

  const reminders = buildLowStockReminders(hydrated);
  const cheeseReminder = reminders.find((r) => r.key === "cheese_slice");
  assert.equal(cheeseReminder.message, "Low Stock: Cheese Slice needs a refill");
});

test("computeOrderIngredientDeductions applies exact recipe conversions and ignores cigarettes", () => {
  const categorySet = new Set(["cigarettes", "cigarette"]);
  const deductions = computeOrderIngredientDeductions(
    [
      { name: "Club sandwich", qty: 2, category: "Sandwiches & Burger" },
      { name: "Veg cheese burger", qty: 1, category: "Sandwiches & Burger" },
      { name: "Cheese Maggi", qty: 1, category: "Sides" },
      { name: "Multigrain Exotic Panini", qty: 1, category: "Panini" },
      { name: "Peri peri fries", qty: 1, category: "Sides" },
      { name: "Cheese Omelette", qty: 1, category: "Sides" },
      { name: "Yummy Brownie", qty: 1, category: "So Sweet" },
      { name: "Belgium Pastry", qty: 1, category: "Pastry" },
      { name: "Diet Coke", qty: 1, category: "Regulars" },
      { name: "Water (500ml)", qty: 1, category: "Regulars" },
      { name: "KitKat Shake", qty: 1, category: "Shakes" },
      { name: "Advance", qty: 2, category: "Cigarettes" },
    ],
    { categorySet, eggPerOmelette: 3 }
  );

  assert.equal(deductions.get("sandwich_bread"), 4);
  assert.equal(deductions.get("burger_bun"), 1);
  assert.equal(deductions.get("multigrain_bread"), 1);
  assert.equal(deductions.get("cheese_slice"), 5); // 2 + 1 + 1 + 1
  assert.equal(deductions.get("cheese_cube"), 1.5); // 1 + 0.5
  assert.equal(deductions.get("patty"), 3); // 2 + 1
  assert.equal(deductions.get("maggi"), 1.5);
  assert.equal(deductions.get("fries"), 180);
  assert.equal(deductions.get("egg"), 3);
  assert.equal(deductions.get("brownie"), 1);
  assert.equal(deductions.get("cake_pastry"), 1);
  assert.equal(deductions.get("diet_coke"), 1);
  assert.equal(deductions.get("water_bottles"), 1);
  assert.equal(deductions.get("kitkat"), 1);
});

test("deductFromKitchenBalances deducts Previous Day Amount first then Principal", async () => {
  const originalFindById = Cafe.findById;
  const originalFindOneAndUpdate = Cafe.findOneAndUpdate;

  const state = {
    _id: "cafe-k1",
    kitchenPrincipalBalance: 1500,
    kitchenPreviousDayBalance: 200,
    kitchenBalanceRolloverDateIst: "2026-12-25",
  };

  Cafe.findById = () => ({
    select: () => ({ lean: async () => ({ ...state }) }),
  });
  Cafe.findOneAndUpdate = (filter, update) => ({
    select: () => ({
      lean: async () => {
        if (filter.kitchenPreviousDayBalance !== state.kitchenPreviousDayBalance) return null;
        if (update.$set && typeof update.$set.kitchenPreviousDayBalance === "number") {
          state.kitchenPreviousDayBalance = update.$set.kitchenPreviousDayBalance;
        }
        if (update.$inc && typeof update.$inc.kitchenPrincipalBalance === "number") {
          state.kitchenPrincipalBalance = Number(
            (state.kitchenPrincipalBalance + update.$inc.kitchenPrincipalBalance).toFixed(2)
          );
        }
        return { ...state };
      },
    }),
  });

  try {
    const fixedNow = new Date("2026-12-25T10:00:00.000Z");
    const after = await deductFromKitchenBalances("cafe-k1", 350, fixedNow);
    assert.equal(after.previousDayBalance, 0);
    assert.equal(after.principalBalance, 1350);
  } finally {
    Cafe.findById = originalFindById;
    Cafe.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test("addCustomKitchenStockItem persists custom items and updateKitchenStockEntry preserves/updates them", async () => {
  const originalFindById = Cafe.findById;
  const originalFindByIdAndUpdate = Cafe.findByIdAndUpdate;
  const originalFindOneAndUpdate = Cafe.findOneAndUpdate;

    const state = {
    _id: "cafe-custom",
    kitchenPrincipalBalance: 0,
    kitchenPreviousDayBalance: 0,
    kitchenBalanceRolloverDateIst: "2026-12-25",
    kitchenEggPerOmelette: 2,
    kitchenStockItems: [],
    kitchenHiddenStockKeys: [],
  };

  Cafe.findById = () => ({
    select: () => ({
      lean: async () => ({
        ...state,
        kitchenStockItems: [...state.kitchenStockItems],
        kitchenHiddenStockKeys: [...state.kitchenHiddenStockKeys],
      }),
    }),
  });
  Cafe.findByIdAndUpdate = (_id, update) => ({
    select: () => ({
      lean: async () => {
        if (update.$set && Array.isArray(update.$set.kitchenStockItems)) {
          state.kitchenStockItems = update.$set.kitchenStockItems;
        }
        if (update.$set && Array.isArray(update.$set.kitchenHiddenStockKeys)) {
          state.kitchenHiddenStockKeys = update.$set.kitchenHiddenStockKeys;
        }
        return {
          ...state,
          kitchenStockItems: [...state.kitchenStockItems],
          kitchenHiddenStockKeys: [...state.kitchenHiddenStockKeys],
        };
      },
    }),
  });
  Cafe.findOneAndUpdate = () => ({
    select: () => ({ lean: async () => ({ ...state }) }),
  });

  try {
    const created = await addCustomKitchenStockItem("cafe-custom", { name: "Oat Milk", quantity: 12 });
    const oatMilk = created.items.find((i) => i.name === "Oat Milk");
    assert.ok(oatMilk);
    assert.equal(oatMilk.key, "custom_oat_milk");
    assert.equal(oatMilk.unitsRemaining, 12);
    assert.equal(oatMilk.isCustom, true);

    await assert.rejects(
      () => addCustomKitchenStockItem("cafe-custom", { name: "oat milk", quantity: 5 }),
      /already exists/
    );

    const updated = await updateKitchenStockEntry("cafe-custom", {
      key: "custom_oat_milk",
      addPacks: 3,
    });
    const oatMilkAfter = updated.items.find((i) => i.key === "custom_oat_milk");
    assert.equal(oatMilkAfter.unitsRemaining, 15);

    const afterReset = await resetAllKitchenStockCounts("cafe-custom");
    const resetOatMilk = afterReset.items.find((i) => i.key === "custom_oat_milk");
    assert.ok(resetOatMilk);
    assert.equal(resetOatMilk.unitsRemaining, 0);

    const partialDeduct = await updateKitchenStockEntry("cafe-custom", {
      key: "custom_oat_milk",
      addPacks: 15,
    });
    assert.equal(
      partialDeduct.items.find((i) => i.key === "custom_oat_milk").unitsRemaining,
      15
    );

    const deducted = await updateKitchenStockEntry("cafe-custom", {
      key: "custom_oat_milk",
      deductUnits: 4,
    });
    assert.equal(
      deducted.items.find((i) => i.key === "custom_oat_milk").unitsRemaining,
      11
    );

    const clampedDeduct = await updateKitchenStockEntry("cafe-custom", {
      key: "custom_oat_milk",
      deductUnits: 99,
    });
    assert.equal(
      clampedDeduct.items.find((i) => i.key === "custom_oat_milk").unitsRemaining,
      0
    );

    await assert.rejects(
      () =>
        updateKitchenStockEntry("cafe-custom", {
          key: "custom_oat_milk",
          deductUnits: 0,
        }),
      /positive number/
    );

    const afterDeleteCustom = await deleteKitchenStockEntry("cafe-custom", "custom_oat_milk");
    assert.equal(afterDeleteCustom.items.some((i) => i.key === "custom_oat_milk"), false);

    const afterDeleteBuiltIn = await deleteKitchenStockEntry("cafe-custom", "diet_coke");
    assert.equal(afterDeleteBuiltIn.items.some((i) => i.key === "diet_coke"), false);

    const restoredBuiltIn = await addCustomKitchenStockItem("cafe-custom", {
      name: "Diet Coke",
      quantity: 7,
    });
    const dietCoke = restoredBuiltIn.items.find((i) => i.key === "diet_coke");
    assert.equal(dietCoke.unitsRemaining, 7);
  } finally {
    Cafe.findById = originalFindById;
    Cafe.findByIdAndUpdate = originalFindByIdAndUpdate;
    Cafe.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
