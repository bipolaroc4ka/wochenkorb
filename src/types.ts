export type Unit = "g" | "ml" | "pcs";
export type DietLevel = "vegan" | "vegetarian" | "fish" | "meat";
export type RecipeMeal = "breakfast" | "main";
export type Meal = "breakfast" | "lunch" | "dinner";

export interface Product {
  id: string;
  name: string; // немецкое название (как на ценнике)
  ru: string;
  category: string; // отдел магазина
  unit: Unit;
  packSize: number; // размер упаковки в unit
  price: number; // базовая цена упаковки, € (уровень дискаунтера)
  kcal: number; // на 100 g/ml, либо на 1 шт. для pcs
  diet: DietLevel;
  allergens: string[];
  staple?: boolean; // запасы «на много недель»: масло, специи, мука...
  brand?: string;
  ean?: string;
}

export interface Store {
  id: string;
  name: string;
  kind: "discounter" | "supermarket";
  priceFactor: number;
}

export interface Recipe {
  id: string;
  name: string;
  meal: RecipeMeal;
  servings: number; // на сколько порций заданы количества
  minutes: number;
  ing: Array<[productId: string, qty: number]>;
  how: string;
}

export type PriceSource = "user" | "real" | "analog" | "estimate";

/** Реальная цена из каталога магазина (поставляется вместе с приложением). */
export interface RealPriceItem {
  price: number; // за упаковку packSize
  packSize: number;
  item: string; // что именно куплено: бренд, вес
  url: string; // страница каталога, откуда взята цена
  exact: boolean; // false — ближайший аналог, а не тот же продукт
  until?: string; // YYYY-MM-DD: акция действует по эту дату включительно
  validFrom?: string; // YYYY-MM-DD: начало срока действия предложения
  brand?: string;
  regularPrice?: number; // обычная цена до скидки, если источник её указывает
  offer?: boolean;
}

export interface RealPriceStore {
  label: string;
  asOf: string; // YYYY-MM-DD
  source: string;
  note?: string;
  items: Record<string, RealPriceItem>;
}

export type RealPrices = Record<string, RealPriceStore>;

export interface PriceData {
  asOf: string;
  note?: string;
  /** store -> product -> цена упаковки в €, перекрывает базовую цену × priceFactor */
  overrides: Record<string, Record<string, number>>;
  /** store -> список product id, которых в магазине нет */
  unavailable: Record<string, string[]>;
}

export type DietOption = "any" | "pescetarian" | "vegetarian" | "vegan";

export interface PlanOptions {
  store: string;
  people: number;
  days: number;
  startDay: number; // 0 = Пн
  meals: Meal[];
  diet: DietOption;
  excludeAllergens: string[];
  excludeRecipes: string[];
  maxMinutes?: number;
  maxRepeat: number; // сколько раз один рецепт может встретиться в плане
  repeatPenalty: number; // «штраф» в € за каждое повторение (разнообразие)
  adjacentPenalty: number; // доп. штраф за одно и то же блюдо два дня подряд
  pantry: Record<string, number>; // что уже есть дома: product id -> кол-во в unit
  budget?: number;
  minKcal: number; // целевой минимум ккал на человека в день
  kcalPenalty: number; // «штраф» в € за каждые 100 ккал недобора
  seed: number;
  restarts: number;
}

export interface PlanSlot {
  day: number; // 0-based индекс дня в плане
  weekday: number; // 0 = Пн
  meal: Meal;
  recipeId: string;
  recipeName: string;
  minutes: number;
  kcalPerPerson: number;
  how: string;
}

export interface ShoppingItem {
  productId: string;
  name: string;
  ru: string;
  category: string;
  unit: Unit;
  staple: boolean;
  needed: number; // сколько нужно докупить (за вычетом запасов дома)
  fromPantry: number;
  packs: number;
  packSize: number;
  packPrice: number;
  priceSource: PriceSource;
  cost: number; // для staple — пропорциональная доля, иначе packs × packPrice
  leftover: number; // что останется после готовки
}

export interface Plan {
  options: PlanOptions;
  storeName: string;
  slots: PlanSlot[];
  shopping: ShoppingItem[];
  total: number;
  perPersonPerDay: number;
  kcalPerPersonPerDay: number;
  randomBaselineCost: number;
  savingsVsRandom: number; // 0..1
  realShare: number; // доля стоимости корзины, посчитанная по реальным (или вашим) ценам, 0..1
  warnings: string[];
}
