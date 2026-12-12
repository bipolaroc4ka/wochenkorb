import test from "node:test";
import assert from "node:assert/strict";
import { eligibleCounts, info } from "../src/web.ts";

const options = { ...info().defaults, days: 1, meals: ["dinner" as const], minKcal: 1000, maxRepeat: 1 };
const custom = {
  products: [{ id: "custom_test_tofu", name: "Test Tofu", ru: "Тофу тест", category: "Sonstiges", unit: "g" as const, packSize: 400, price: 2.2, kcal: 120, diet: "vegan" as const, allergens: [] }],
  recipes: [{ id: "custom_test_recipe", name: "Тестовое блюдо", meal: "main" as const, servings: 1, minutes: 10, ing: [["custom_test_tofu", 200] as [string, number]], how: "Готовить." }],
};

test("пользовательские продукты и рецепты участвуют в расчёте", () => {
  const base = eligibleCounts(options, {}, {}, {});
  const withCustom = eligibleCounts(options, {}, {}, {}, custom);
  assert.equal(withCustom.main, base.main + 1);
});

test("удалённый пользовательский рецепт исключается из расчёта", () => {
  const base = eligibleCounts(options, {}, {}, {});
  const deleted = eligibleCounts(options, {}, {}, {}, { ...custom, deletedRecipeIds: ["custom_test_recipe"] });
  assert.equal(deleted.main, base.main);
});

test("пользовательский рецепт формирует корзину с пользовательским продуктом", async () => {
  const { plan, info: getInfo } = await import("../src/web.ts");
  const baseRecipes = getInfo().recipes.map((r) => r.id);
  const customProduct = { id: "custom_plan_potato", name: "Plan Potato", ru: "Тестовый картофель", category: "Sonstiges", unit: "g" as const, packSize: 500, price: 1.5, kcal: 900, diet: "vegan" as const, allergens: [] };
  const customRecipe = { id: "custom_plan_recipe", name: "Тестовый рецепт", meal: "main" as const, servings: 1, minutes: 15, ing: [[customProduct.id, 200] as [string, number]], how: "Готовить." };
  const result = plan({ ...options, excludeRecipes: baseRecipes, minKcal: 1000, maxRepeat: 1 }, {}, {}, {}, { products: [customProduct], recipes: [customRecipe] });
  assert.equal(result.slots.length, 1);
  assert.equal(result.slots[0].recipeId, customRecipe.id);
  assert.equal(result.shopping[0].productId, customProduct.id);
});
