import type { DietLevel, PriceData, PriceSource, Product, RealPriceItem, RealPrices, Recipe, Store } from "./types.ts";

const DIET_RANK: Record<DietLevel, number> = { vegan: 0, vegetarian: 1, fish: 2, meat: 3 };
export const dietRank = (d: DietLevel): number => DIET_RANK[d];

/** Сегодняшняя дата YYYY-MM-DD по локальному времени. */
export function todayIso(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

const roundCent = (x: number): number => Math.round(x * 100) / 100;

export class Catalog {
  readonly products: Map<string, Product>;
  readonly stores: Map<string, Store>;
  readonly recipes: Recipe[];
  readonly prices: PriceData;
  readonly real: RealPrices;
  readonly today: string;

  constructor(
    products: Product[],
    stores: Store[],
    recipes: Recipe[],
    prices: PriceData,
    real: RealPrices = {},
    today: string = todayIso(),
  ) {
    this.real = real;
    this.today = today;
    this.products = new Map(products.map((p) => [p.id, p]));
    this.stores = new Map(stores.map((s) => [s.id, s]));
    this.recipes = recipes;
    this.prices = prices;
  }

  product(id: string): Product {
    const p = this.products.get(id);
    if (!p) throw new Error(`Неизвестный продукт: ${id}`);
    return p;
  }

  store(id: string): Store {
    const s = this.stores.get(id.toLowerCase());
    if (!s) {
      throw new Error(`Неизвестный магазин: ${id}. Доступны: ${[...this.stores.keys()].join(", ")}`);
    }
    return s;
  }

  /** Реальная цена из каталога магазина, если она есть и акция не закончилась. */
  realPrice(storeId: string, productId: string): RealPriceItem | undefined {
    const it = this.real[storeId]?.items[productId];
    if (!it) return undefined;
    if (it.validFrom && this.today < it.validFrom) return undefined;
    if (it.until && this.today > it.until) return undefined;
    return it;
  }

  /** Откуда взята цена: ваша правка → реальная цена из каталога → оценка. */
  priceSource(storeId: string, productId: string): PriceSource {
    if (this.prices.overrides[storeId]?.[productId] !== undefined) return "user";
    const item = this.realPrice(storeId, productId);
    if (!item) return "estimate";
    return item.exact ? "real" : "analog";
  }

  /** Цена упаковки продукта в магазине, €. */
  packPrice(storeId: string, productId: string): number {
    const override = this.prices.overrides[storeId]?.[productId];
    if (override !== undefined) return override;
    const real = this.realPrice(storeId, productId);
    if (real) return real.price;
    return roundCent(this.product(productId).price * this.store(storeId).priceFactor);
  }

  isAvailable(storeId: string, productId: string): boolean {
    return !(this.prices.unavailable[storeId] ?? []).includes(productId);
  }

  recipeDiet(r: Recipe): DietLevel {
    let worst: DietLevel = "vegan";
    for (const [pid] of r.ing) {
      const d = this.product(pid).diet;
      if (DIET_RANK[d] > DIET_RANK[worst]) worst = d;
    }
    return worst;
  }

  recipeAllergens(r: Recipe): Set<string> {
    const out = new Set<string>();
    for (const [pid] of r.ing) for (const a of this.product(pid).allergens) out.add(a);
    return out;
  }

  /** Калории на одну порцию. */
  recipeKcalPerServing(r: Recipe): number {
    let total = 0;
    for (const [pid, qty] of r.ing) {
      const p = this.product(pid);
      total += p.unit === "pcs" ? qty * p.kcal : (qty * p.kcal) / 100;
    }
    return total / r.servings;
  }

  /** Стоимость порции по «цене за единицу» (без округления до упаковок) — для обзора рецептов. */
  recipeUnitCostPerServing(r: Recipe, storeId: string): number {
    let total = 0;
    for (const [pid, qty] of r.ing) {
      const p = this.product(pid);
      total += (qty / p.packSize) * this.packPrice(storeId, pid);
    }
    return total / r.servings;
  }

  setPrice(storeId: string, productId: string, price: number): void {
    this.store(storeId);
    this.product(productId);
    if (!(price > 0)) throw new Error(`Некорректная цена: ${price}`);
    const o = (this.prices.overrides[storeId] ??= {});
    o[productId] = roundCent(price);
  }
}

/** Проверка целостности данных: битые ссылки, нули, дубли. Возвращает список проблем. */
export function validateCatalog(c: Catalog): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const r of c.recipes) {
    if (seen.has(r.id)) errs.push(`Дубль рецепта: ${r.id}`);
    seen.add(r.id);
    if (!(r.servings > 0)) errs.push(`${r.id}: servings должно быть > 0`);
    const used = new Set<string>();
    for (const [pid, qty] of r.ing) {
      if (!c.products.has(pid)) errs.push(`${r.id}: неизвестный продукт «${pid}»`);
      if (!(qty > 0)) errs.push(`${r.id}: количество для «${pid}» должно быть > 0`);
      if (used.has(pid)) errs.push(`${r.id}: продукт «${pid}» указан дважды`);
      used.add(pid);
    }
  }
  for (const p of c.products.values()) {
    if (!(p.packSize > 0) || !(p.price > 0)) errs.push(`${p.id}: packSize и price должны быть > 0`);
  }
  for (const [store, byProduct] of Object.entries(c.prices.overrides)) {
    if (!c.stores.has(store)) errs.push(`prices.json: неизвестный магазин «${store}»`);
    for (const pid of Object.keys(byProduct)) {
      if (!c.products.has(pid)) errs.push(`prices.json: неизвестный продукт «${pid}» у ${store}`);
    }
  }
  for (const [store, rp] of Object.entries(c.real)) {
    if (!c.stores.has(store)) errs.push(`real-prices.json: неизвестный магазин «${store}»`);
    for (const [pid, it] of Object.entries(rp.items)) {
      const p = c.products.get(pid);
      if (!p) {
        errs.push(`real-prices.json: неизвестный продукт «${pid}» у ${store}`);
        continue;
      }
      if (!(it.price > 0)) errs.push(`real-prices.json: ${store}/${pid}: цена должна быть > 0`);
      if (it.regularPrice !== undefined && (!(it.regularPrice > 0) || it.regularPrice < it.price)) {
        errs.push(`real-prices.json: ${store}/${pid}: regularPrice должна быть больше или равна акционной цене`);
      }
      for (const [field, value] of [["validFrom", it.validFrom], ["until", it.until]] as const) {
        if (value !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errs.push(`real-prices.json: ${store}/${pid}: ${field} должна быть в формате YYYY-MM-DD`);
      }
      if (it.validFrom && it.until && it.validFrom > it.until) errs.push(`real-prices.json: ${store}/${pid}: validFrom позже until`);
      if (it.packSize !== p.packSize) {
        errs.push(`real-prices.json: ${store}/${pid}: packSize ${it.packSize} не совпадает с каталогом (${p.packSize})`);
      }
    }
  }
  return errs;
}

/** Собрать каталог из уже прочитанных данных и проверить его целостность. */
export function buildCatalog(
  products: Product[],
  stores: Store[],
  recipes: Recipe[],
  prices: PriceData,
  real: RealPrices = {},
  today: string = todayIso(),
): Catalog {
  const catalog = new Catalog(products, stores, recipes, prices, real, today);
  const errs = validateCatalog(catalog);
  if (errs.length) throw new Error("Ошибки в данных:\n - " + errs.join("\n - "));
  return catalog;
}
