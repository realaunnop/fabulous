export type Listing = {
  title: string;
  url: string;
  shop: string;
  price?: string;
  imageUrl?: string;
  snippet: string;
};

type ExaHit = {
  title?: string;
  url?: string;
  text?: string;
  image?: string;
  highlights?: string[];
  extras?: { imageLinks?: string[] };
};

const PRODUCT_HOST =
  /(^|\.)((shopee\.co\.th)|(shopee\.com)|(lazada\.co\.th)|(lazada\.com))$/i;

export function shopOf(url: string): string {
  const host = new URL(url).hostname;
  if (host.includes("shopee")) return "Shopee";
  if (host.includes("lazada")) return "Lazada";
  return "Shop";
}

export function isMarketplaceUrl(url: string): boolean {
  try {
    return PRODUCT_HOST.test(new URL(url).hostname.replace(/^www\./, ""));
  } catch {
    return false;
  }
}

export function isProductUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    if (!PRODUCT_HOST.test(host)) return false;
    const path = u.pathname.toLowerCase();
    if (
      path === "/" ||
      path.startsWith("/search") ||
      path.startsWith("/tag/") ||
      path.startsWith("/catalog") ||
      path.startsWith("/help") ||
      path.startsWith("/login") ||
      path.startsWith("/cart")
    ) {
      return false;
    }
    if (/-cat\.\d+|\/categor/.test(path)) return false;
    if (host.includes("shopee")) return /-i\.\d+\.\d+/.test(path);
    if (host.includes("lazada")) return path.includes("/products/") || /-i\d+/.test(path);
    return false;
  } catch {
    return false;
  }
}

export function findPrice(text: string): string | undefined {
  const match = text.match(/฿\s?[\d,.]+|THB\s?[\d,.]+|[\d,.]+\s?บาท/i);
  return match?.[0]?.replace(/\s+/g, " ");
}

const JUNK_IMAGE = /logo|favicon|sprite|\.svg|\/g\/tps\/|1x1|spacer|pixel\.gif|shopee-logo|lazada-logo|nophoto|no-image|noimage|placeholder|blank|default-image/i;

export function isGarmentImage(url: string): boolean {
  return /^https:\/\//i.test(url) && !JUNK_IMAGE.test(url);
}

function imageScore(url: string): number {
  let score = 0;
  if (/susercontent\.com|lazcdn\.com|slatic\.net|alicdn\.com|\/g\/p\//i.test(url)) score += 5;
  if (/\.(?:jpe?g|png|webp)(?:$|\?)/i.test(url)) score += 1;
  if (/_tn\b|@resize_w[1-4]\d\d|_\d{2,3}x\d{2,3}/i.test(url)) score -= 3;
  return score;
}

export function collectImages(hit: ExaHit): string[] {
  const found: string[] = [];
  const add = (value: string | undefined) => {
    if (!value) return;
    const cleaned = value.replace(/[),.;]+$/, "").trim();
    if (isGarmentImage(cleaned)) found.push(cleaned);
  };
  add(hit.image);
  for (const link of hit.extras?.imageLinks ?? []) add(link);
  const text = `${hit.text ?? ""} ${(hit.highlights ?? []).join(" ")}`;
  for (const match of text.match(/https:\/\/[^\s"'<>]+/gi) ?? []) add(match);
  return found;
}

export function pickImage(links: string[] | undefined): string | undefined {
  if (!links) return undefined;
  const ranked = links
    .filter(isGarmentImage)
    .map((url) => ({ url, score: imageScore(url) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.url;
}

export function listingsFromExa(results: unknown[]): Listing[] {
  const seen = new Set<string>();
  const parsed: Listing[] = [];
  for (const hit of results) {
    if (!hit || typeof hit !== "object") continue;
    const record = hit as ExaHit;
    if (!record.url || !isMarketplaceUrl(record.url) || seen.has(record.url)) continue;
    seen.add(record.url);
    const snippet = [record.highlights?.join(" "), record.text]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
    const title = (record.title || shopOf(record.url)).replace(/\s+/g, " ").trim().slice(0, 140);
    const price = findPrice(`${snippet} ${title}`);
    const imageUrl = pickImage(collectImages(record));
    parsed.push({
      title,
      url: record.url,
      shop: shopOf(record.url),
      snippet,
      ...(price ? { price } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  const products = parsed.filter((item) => isProductUrl(item.url));
  const withPhoto = products.filter((item) => item.imageUrl);
  if (withPhoto.length >= 2) return withPhoto.slice(0, 8);
  if (products.length > 0) return products.slice(0, 8);
  return parsed.filter((item) => item.imageUrl).slice(0, 8);
}

export function parseJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced?.[1] ?? trimmed;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("The stylist did not return JSON.");
  }
  const value: unknown = JSON.parse(body.slice(start, end + 1));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The stylist returned an unexpected shape.");
  }
  return value as Record<string, unknown>;
}

export function asString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

export function asQueries(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length > 8)
    .slice(0, 2);
}
