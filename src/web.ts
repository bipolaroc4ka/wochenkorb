// Браузерная точка входа: тот же планировщик, что и в CLI, но с данными внутри бандла.
// Собирается esbuild в web/planner.js. Страница использует его на главном потоке (справочники)
// и в Web Worker (тяжёлые расчёты), чтобы интерфейс не замирал.
import { buildCatalog, todayIso } from "./catalog.ts";
import { validateRealPricesImport } from "./offer-import.ts";
import type { Catalog } from "./catalog.ts";
import { DEFAULT_OPTIONS, eligibleRecipes, planMenu, priceBasket } from "./planner.ts";
import productsJson from "../data/products.json" with { type: "json" };
import recipesJson from "../data/recipes.json" with { type: "json" };
import storesJson from "../data/stores.json" with { type: "json" };
import realJson from "../data/real-prices.json" with { type: "json" };
import type { PlanOptions, Product, RealPrices, Recipe, Store } from "./types.ts";

const products = productsJson as Product[];
const recipes = recipesJson as Recipe[];
const stores = storesJson as Store[];
const real = realJson as RealPrices;

export type Overrides = Record<string, Record<string, number>>;
export type Unavailable = Record<string, string[]>;

function mergeRealPrices(additional: RealPrices = {}): RealPrices {
  const merged: RealPrices = { ...real };
  for (const [storeId, catalogue] of Object.entries(additional)) {
    const base = merged[storeId];
    merged[storeId] = base
      ? { ...base, ...catalogue, items: { ...base.items, ...catalogue.items } }
      : catalogue;
  }
  return merged;
}

export interface CustomCatalogData { products?: Product[]; recipes?: Recipe[]; deletedProductIds?: string[]; deletedRecipeIds?: string[]; }
function mergeById<T extends { id: string }>(base: T[], additions: T[] = [], deleted: string[] = []): T[] {
  const map = new Map(base.filter((x) => !deleted.includes(x.id)).map((x) => [x.id, x]));
  for (const item of additions) if (!deleted.includes(item.id)) map.set(item.id, item);
  return [...map.values()];
}
function catalogWith(overrides: Overrides, unavailable: Unavailable, additionalRealPrices: RealPrices = {}, custom: CustomCatalogData = {}): Catalog {
  const dynamicProducts = mergeById(products, custom.products, custom.deletedProductIds);
  const dynamicRecipes = mergeById(recipes, custom.recipes, custom.deletedRecipeIds);
  return buildCatalog(dynamicProducts, stores, dynamicRecipes, { asOf: "local", overrides, unavailable }, mergeRealPrices(additionalRealPrices), todayIso());
}

/** Справочники для интерфейса. */
export function info() {
  const c = catalogWith({}, {});
  const today = todayIso();
  // Реальные цены с пометкой, действуют ли они сегодня (акции недели заканчиваются).
  const realPrices = Object.fromEntries(
    Object.entries(real).map(([sid, rp]) => [
      sid,
      {
        label: rp.label,
        asOf: rp.asOf,
        source: rp.source,
        note: rp.note ?? "",
        items: Object.fromEntries(
          Object.entries(rp.items).map(([pid, it]) => [pid, { ...it, active: (!it.validFrom || today >= it.validFrom) && (!it.until || today <= it.until) }]),
        ),
      },
    ]),
  );
  return {
    products,
    stores,
    today,
    realPrices,
    defaults: DEFAULT_OPTIONS,
    recipes: recipes.map((r) => ({
      id: r.id,
      name: r.name,
      meal: r.meal,
      minutes: r.minutes,
      servings: r.servings,
      ing: r.ing,
      how: r.how,
      kcal: Math.round(c.recipeKcalPerServing(r)),
      diet: c.recipeDiet(r),
      allergens: [...c.recipeAllergens(r)],
    })),
  };
}

export function plan(opts: Partial<PlanOptions>, overrides: Overrides, unavailable: Unavailable, additionalRealPrices: RealPrices = {}, custom: CustomCatalogData = {}) {
  return planMenu(catalogWith(overrides, unavailable, additionalRealPrices, custom), opts);
}

/** Стоимость одного и того же меню во всех магазинах. */
export function compareStores(opts: Partial<PlanOptions>, recipeIds: string[], overrides: Overrides, unavailable: Unavailable, additionalRealPrices: RealPrices = {}, custom: CustomCatalogData = {}) {
  const c = catalogWith(overrides, unavailable, additionalRealPrices, custom);
  return stores.map((s) => ({ id: s.id, name: s.name, ...priceBasket(c, opts, recipeIds, s.id) }));
}

/** Сколько рецептов проходит фильтры — чтобы предупредить о слишком жёстких ограничениях до расчёта. */
export function eligibleCounts(opts: Partial<PlanOptions>, overrides: Overrides, unavailable: Unavailable, additionalRealPrices: RealPrices = {}, custom: CustomCatalogData = {}) {
  const c = catalogWith(overrides, unavailable, additionalRealPrices, custom);
  const list = eligibleRecipes(c, { ...DEFAULT_OPTIONS, ...opts });
  return {
    breakfast: list.filter((r) => r.meal === "breakfast").length,
    main: list.filter((r) => r.meal === "main").length,
  };
}

// Режим Web Worker: принимаем задачи и отвечаем результатом.
const g = globalThis as any;
if (typeof g.document === "undefined" && typeof g.importScripts === "function") {
  g.onmessage = (e: MessageEvent) => {
    const { id, kind, opts, overrides, unavailable, realPrices, customCatalog } = e.data;
    try {
      const result = kind === "counts" ? eligibleCounts(opts, overrides, unavailable, realPrices, customCatalog) : plan(opts, overrides, unavailable, realPrices, customCatalog);
      g.postMessage({ id, ok: true, result });
    } catch (err) {
      g.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
}

export { validateRealPricesImport };
