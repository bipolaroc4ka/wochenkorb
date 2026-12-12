import { test } from "node:test";
import assert from "node:assert/strict";
import { Catalog, dietRank } from "../src/catalog.ts";
import { loadCatalog } from "../src/node-catalog.ts";
import { validateRealPricesImport } from "../src/offer-import.ts";
import { eligibleRecipes, planMenu, priceBasket, DEFAULT_OPTIONS } from "../src/planner.ts";
import type { Plan } from "../src/types.ts";

const TODAY = "2026-12-11";
const catalog = loadCatalog(undefined, TODAY);
const FAST = { restarts: 2 };

/** Независимый пересчёт стоимости плана: суммируем ингредиенты и считаем упаковки заново. */
function recomputeTotal(plan: Plan, c: Catalog): number {
  const need = new Map<string, number>();
  for (const s of plan.slots) {
    const r = c.recipes.find((x) => x.id === s.recipeId)!;
    for (const [pid, qty] of r.ing) {
      need.set(pid, (need.get(pid) ?? 0) + (qty * plan.options.people) / r.servings);
    }
  }
  let total = 0;
  for (const [pid, qty] of need) {
    const p = c.product(pid);
    const left = Math.max(0, qty - (plan.options.pantry[pid] ?? 0));
    const price = c.packPrice(plan.options.store, pid);
    total += p.staple ? (left / p.packSize) * price : Math.ceil(left / p.packSize - 1e-9) * price;
  }
  return total;
}

test("данные согласованы: все ингредиенты есть в каталоге, 7 магазинов", () => {
  assert.equal(catalog.stores.size, 7);
  assert.ok(catalog.recipes.length >= 30);
  for (const r of catalog.recipes) {
    for (const [pid] of r.ing) assert.ok(catalog.products.has(pid), `${r.id}: ${pid}`);
  }
});

test("стоимость в плане совпадает с независимым пересчётом", () => {
  for (const store of ["lidl", "rewe"]) {
    const plan = planMenu(catalog, { store, people: 3, days: 5, ...FAST });
    assert.ok(Math.abs(plan.total - recomputeTotal(plan, catalog)) < 0.005, store);
    const itemsSum = plan.shopping.reduce((s, i) => s + i.cost, 0);
    assert.ok(Math.abs(plan.total - itemsSum) < 0.005);
  }
});

test("детерминизм: один seed — один план", () => {
  const a = planMenu(catalog, { seed: 7, ...FAST });
  const b = planMenu(catalog, { seed: 7, ...FAST });
  assert.deepEqual(a.slots.map((s) => s.recipeId), b.slots.map((s) => s.recipeId));
  assert.equal(a.total, b.total);
});

test("количество слотов = дни × приёмы пищи, завтраки только из завтраков", () => {
  const plan = planMenu(catalog, { days: 4, meals: ["breakfast", "dinner"], ...FAST });
  assert.equal(plan.slots.length, 8);
  for (const s of plan.slots) {
    const r = catalog.recipes.find((x) => x.id === s.recipeId)!;
    assert.equal(r.meal, s.meal === "breakfast" ? "breakfast" : "main");
  }
});

test("лимит повторов соблюдается", () => {
  const plan = planMenu(catalog, { maxRepeat: 1, days: 3, ...FAST });
  const ids = plan.slots.map((s) => s.recipeId);
  assert.equal(new Set(ids).size, ids.length);
});

test("веганская диета: ни одного невеганского блюда", () => {
  const plan = planMenu(catalog, { diet: "vegan", maxRepeat: 3, ...FAST });
  for (const s of plan.slots) {
    const r = catalog.recipes.find((x) => x.id === s.recipeId)!;
    assert.equal(dietRank(catalog.recipeDiet(r)), 0, r.id);
  }
});

test("аллергены исключаются", () => {
  const plan = planMenu(catalog, { excludeAllergens: ["gluten", "lactose"], maxRepeat: 3, ...FAST });
  for (const s of plan.slots) {
    const r = catalog.recipes.find((x) => x.id === s.recipeId)!;
    const al = catalog.recipeAllergens(r);
    assert.ok(!al.has("gluten") && !al.has("lactose"), r.id);
  }
});

test("ограничение по времени готовки", () => {
  const plan = planMenu(catalog, { maxMinutes: 20, maxRepeat: 3, ...FAST });
  for (const s of plan.slots) assert.ok(s.minutes <= 20);
});

test("продукт, которого нет в магазине, не попадает в план", () => {
  const custom = loadCatalog(undefined, TODAY);
  custom.prices.unavailable["lidl"] = ["hackfleisch", "haehnchenbrust"];
  const plan = planMenu(custom, { store: "lidl", ...FAST });
  assert.ok(!plan.shopping.some((i) => i.productId === "hackfleisch" || i.productId === "haehnchenbrust"));
  const rest = eligibleRecipes(custom, { ...DEFAULT_OPTIONS, store: "lidl" });
  assert.ok(rest.every((r) => !r.ing.some(([p]) => p === "hackfleisch")));
});

test("домашние запасы уменьшают стоимость и не покупаются", () => {
  const base = planMenu(catalog, { seed: 3, ...FAST });
  const withPantry = planMenu(catalog, { seed: 3, pantry: { reis: 5000, spaghetti: 5000, kartoffeln: 5000 }, ...FAST });
  assert.ok(withPantry.total < base.total);
  for (const id of ["reis", "spaghetti", "kartoffeln"]) {
    const item = withPantry.shopping.find((i) => i.productId === id);
    if (item) assert.equal(item.packs, 0);
  }
});

test("реальная цена (override) учитывается", () => {
  const custom = loadCatalog(undefined, TODAY);
  const before = custom.packPrice("aldi", "reis");
  custom.setPrice("aldi", "reis", 0.99);
  assert.equal(custom.packPrice("aldi", "reis"), 0.99);
  assert.notEqual(before, 0.99);
});

test("оптимизированное меню не дороже случайного и укладывается в калории", () => {
  const plan = planMenu(catalog, { ...DEFAULT_OPTIONS, people: 2, seed: 5 });
  assert.ok(plan.total < plan.randomBaselineCost);
  assert.ok(plan.kcalPerPersonPerDay >= DEFAULT_OPTIONS.minKcal * 0.95, `ккал: ${plan.kcalPerPersonPerDay}`);
});

test("дорогой магазин даёт более дорогой план, чем дискаунтер", () => {
  const cheap = planMenu(catalog, { store: "aldi", seed: 2, ...FAST });
  const pricey = planMenu(catalog, { store: "rewe", seed: 2, ...FAST });
  assert.ok(pricey.total > cheap.total);
});

test("слишком жёсткие ограничения дают понятную ошибку", () => {
  assert.throws(() => planMenu(catalog, { maxRepeat: 1, days: 14, ...FAST }), /max-repeat|повтор/i);
  assert.throws(() => planMenu(catalog, { store: "nope" }), /Неизвестный магазин/);
  assert.throws(() => planMenu(catalog, { people: 0 }), /people/);
});

test("предупреждение о бюджете", () => {
  const plan = planMenu(catalog, { budget: 5, ...FAST });
  assert.ok(plan.warnings.some((w) => w.includes("Бюджет")));
});

test("одна и та же корзина: цена в своём магазине равна итогу плана, в дорогом выше", () => {
  const plan = planMenu(catalog, { store: "lidl", people: 2, seed: 4, ...FAST });
  const ids = plan.slots.map((s) => s.recipeId);
  const own = priceBasket(catalog, plan.options, ids, "lidl");
  assert.ok(Math.abs(own.total - plan.total) < 0.005);
  assert.ok(priceBasket(catalog, plan.options, ids, "rewe").total > own.total);
  assert.ok(priceBasket(catalog, plan.options, ids, "aldi").total <= own.total + 1e-9);
});

test("в сравнении корзины отмечаются продукты, которых нет в магазине", () => {
  const custom = loadCatalog(undefined, TODAY);
  const plan = planMenu(custom, { store: "lidl", seed: 4, ...FAST });
  const used = plan.shopping.find((i) => !i.staple)!.productId;
  custom.prices.unavailable["penny"] = [used];
  const r = priceBasket(custom, plan.options, plan.slots.map((s) => s.recipeId), "penny");
  assert.deepEqual(r.missing, [used]);
});


test("оценочные цены, пользовательские цены и архив Aldi Süd разделены", () => {
  // Исторические цены Aldi Süd вынесены из активного каталога.
  assert.equal(catalog.priceSource("aldi", "spaghetti"), "estimate");
  assert.equal(catalog.priceSource("aldi", "apfel"), "estimate");
  assert.equal(catalog.priceSource("lidl", "spaghetti"), "estimate");

  // Пользовательская цена имеет приоритет над оценкой.
  const mine = loadCatalog(undefined, TODAY);
  mine.setPrice("aldi", "spaghetti", 0.49);
  assert.equal(mine.priceSource("aldi", "spaghetti"), "user");
  assert.equal(mine.packPrice("aldi", "spaghetti"), 0.49);
});

test("цены аналогов не считаются точным покрытием корзины", () => {
  const plan = planMenu(catalog, { store: "aldi", people: 1, days: 7, seed: 1, ...FAST });
  assert.ok(plan.shopping.some((item) => item.priceSource === "analog"));
  assert.equal(plan.realShare, 0);
});

test("акция не применяется до даты начала", () => {
  const beforeOffer = loadCatalog(undefined, "2026-12-06");
  assert.equal(beforeOffer.priceSource("aldi", "butter"), "estimate");
});

test("в каталоге есть проверенные предложения Aldi Nord с источником и сроком действия", () => {
  const butter = catalog.realPrice("aldi", "butter");
  assert.ok(butter);
  assert.equal(butter.price, 0.99);
  assert.equal(butter.exact, false); // брендированный товар — аналог общей позиции Butter
  assert.equal(butter.validFrom, "2026-12-07");
  assert.equal(butter.until, "2026-12-12");
  assert.equal(catalog.priceSource("aldi", "butter"), "analog");
  assert.equal(catalog.packPrice("aldi", "butter"), 0.99);
  assert.equal(catalog.priceSource("aldi", "banane"), "analog");
  assert.equal(catalog.priceSource("aldi", "zwiebeln"), "analog");

  const afterOffer = loadCatalog(undefined, "2026-12-13");
  assert.equal(afterOffer.priceSource("aldi", "butter"), "estimate");
  assert.equal(afterOffer.realPrice("aldi", "butter"), undefined);

  // Исторические цены Aldi Süd не используются: это отдельный архивный файл.
  assert.equal(catalog.real.aldi_sued, undefined);
});


test("импорт каталога предложений сохраняет источник, точность и сроки действия", () => {
  const imported = validateRealPricesImport({
    schemaVersion: 2,
    catalogs: {
      aldi: {
        label: "ALDI Nord test",
        asOf: TODAY,
        source: "https://www.aldi-nord.de/angebote.html",
        items: {
          butter: {
            price: 0.88, packSize: 250, item: "Butter 250 g",
            url: "https://www.aldi-nord.de/produkt/butter.html",
            exact: true, validFrom: TODAY, until: "2026-12-20", offer: true,
          },
        },
      },
    },
  }, [...catalog.products.values()], [...catalog.stores.values()]);
  const c = new Catalog(
    [...catalog.products.values()], [...catalog.stores.values()], catalog.recipes,
    catalog.prices, imported, TODAY,
  );
  assert.equal(c.packPrice("aldi", "butter"), 0.88);
  assert.equal(c.priceSource("aldi", "butter"), "real");
});

test("импорт каталога отклоняет несовместимую упаковку и некорректный источник", () => {
  const base = {
    label: "test", asOf: TODAY, source: "https://example.com/offers",
    items: { butter: { price: 0.88, packSize: 500, item: "Butter", url: "https://example.com/butter", exact: true } },
  };
  assert.throws(() => validateRealPricesImport({ aldi: base }, [...catalog.products.values()], [...catalog.stores.values()]), /размер упаковки/);
  assert.throws(() => validateRealPricesImport({ aldi: { ...base, source: "not-a-url" } }, [...catalog.products.values()], [...catalog.stores.values()]), /HTTP\(S\)/);
});
