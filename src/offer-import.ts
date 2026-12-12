import type { Product, RealPriceItem, RealPrices, Store } from "./types.ts";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Validate and normalize a store offer catalogue imported by the user.
 * The planner currently requires the imported pack size to match the canonical
 * ingredient pack size; this prevents silently pricing an incompatible pack.
 */
export function validateRealPricesImport(
  input: unknown,
  products: Product[],
  stores: Store[],
): RealPrices {
  const root = isRecord(input) && "catalogs" in input ? input.catalogs : input;
  if (!isRecord(root)) throw new Error("Ожидается объект каталогов магазинов.");
  const productMap = new Map(products.map((p) => [p.id, p]));
  const storeMap = new Map(stores.map((s) => [s.id, s]));
  const out: RealPrices = {};

  for (const [storeId, rawStore] of Object.entries(root)) {
    if (!storeMap.has(storeId)) throw new Error(`Неизвестный магазин: ${storeId}`);
    if (!isRecord(rawStore)) throw new Error(`Каталог ${storeId}: неверная структура.`);
    const { label, asOf, source, note, items } = rawStore;
    if (typeof label !== "string" || !label.trim()) throw new Error(`${storeId}: отсутствует label.`);
    if (typeof asOf !== "string" || !ISO_DATE.test(asOf)) throw new Error(`${storeId}: asOf должен быть YYYY-MM-DD.`);
    if (typeof source !== "string" || !/^https?:\/\//i.test(source)) throw new Error(`${storeId}: source должен быть HTTP(S)-ссылкой.`);
    if (!isRecord(items)) throw new Error(`${storeId}: отсутствует объект items.`);

    const cleanItems: Record<string, RealPriceItem> = {};
    for (const [productId, rawItem] of Object.entries(items)) {
      const product = productMap.get(productId);
      if (!product) throw new Error(`${storeId}: неизвестный product_id ${productId}.`);
      if (!isRecord(rawItem)) throw new Error(`${storeId}/${productId}: неверная структура товара.`);
      const { price, packSize, item, url, exact, until, validFrom, brand, regularPrice, offer } = rawItem;
      if (typeof price !== "number" || !Number.isFinite(price) || price <= 0 || price >= 1000) throw new Error(`${storeId}/${productId}: некорректная цена.`);
      if (typeof packSize !== "number" || packSize !== product.packSize) throw new Error(`${storeId}/${productId}: размер упаковки должен совпадать с каталогом (${product.packSize}).`);
      if (typeof item !== "string" || !item.trim()) throw new Error(`${storeId}/${productId}: укажите название товара.`);
      if (typeof url !== "string" || !/^https?:\/\//i.test(url)) throw new Error(`${storeId}/${productId}: url должен быть HTTP(S)-ссылкой.`);
      if (typeof exact !== "boolean") throw new Error(`${storeId}/${productId}: exact должен быть true или false.`);
      for (const [field, value] of [["validFrom", validFrom], ["until", until]] as const) {
        if (value !== undefined && (typeof value !== "string" || !ISO_DATE.test(value))) throw new Error(`${storeId}/${productId}: ${field} должен быть YYYY-MM-DD.`);
      }
      if (validFrom && until && String(validFrom) > String(until)) throw new Error(`${storeId}/${productId}: validFrom позже until.`);
      if (regularPrice !== undefined && (typeof regularPrice !== "number" || !Number.isFinite(regularPrice) || regularPrice < price || regularPrice >= 1000)) {
        throw new Error(`${storeId}/${productId}: regularPrice должен быть не меньше акционной цены.`);
      }
      if (brand !== undefined && typeof brand !== "string") throw new Error(`${storeId}/${productId}: brand должен быть строкой.`);
      if (offer !== undefined && typeof offer !== "boolean") throw new Error(`${storeId}/${productId}: offer должен быть boolean.`);
      cleanItems[productId] = {
        price: Math.round(price * 100) / 100,
        packSize,
        item: item.trim(),
        url,
        exact,
        ...(validFrom ? { validFrom } : {}),
        ...(until ? { until } : {}),
        ...(brand ? { brand } : {}),
        ...(regularPrice !== undefined ? { regularPrice: Math.round(regularPrice * 100) / 100 } : {}),
        ...(offer !== undefined ? { offer } : {}),
      };
    }
    out[storeId] = {
      label: label.trim(),
      asOf,
      source,
      ...(typeof note === "string" && note.trim() ? { note: note.trim() } : {}),
      items: cleanItems,
    };
  }
  return out;
}
