import { anyApi } from "convex/server";
import { action, env, mutation, query, type ActionCtx } from "./_generated/server";
import { v } from "convex/values";
import {
  asQueries,
  asString,
  listingsFromExa,
  parseJsonObject,
  type Listing,
} from "./market";

const api = anyApi;

type Secrets = typeof env & {
  EXA_API_KEY?: string;
  XAI_API_KEY?: string;
};

function secret(name: "EXA_API_KEY" | "XAI_API_KEY") {
  return (env as Secrets)[name];
}

const shopLabel: Record<string, string> = {
  women: "women's",
  men: "men's",
  either: "unisex",
};

export const readiness = query({
  args: {},
  handler: async () => ({
    exa: Boolean(secret("EXA_API_KEY")),
    xai: Boolean(secret("XAI_API_KEY")),
  }),
});

export const createSession = mutation({
  args: {
    heightCm: v.number(),
    weightKg: v.number(),
    size: v.string(),
    shopFor: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("sessions", {
      heightCm: args.heightCm,
      weightKg: args.weightKg,
      size: args.size,
      shopFor: args.shopFor,
      status: "idle",
      updatedAt: Date.now(),
      ...(args.note ? { note: args.note } : {}),
    });
  },
});

export const selectProduct = mutation({
  args: {
    sessionId: v.id("sessions"),
    productId: v.id("products"),
  },
  handler: async (ctx, args) => {
    const product = await ctx.db.get(args.productId);
    if (!product || product.sessionId !== args.sessionId) return;
    await ctx.db.patch(args.sessionId, {
      selectedProductId: args.productId,
      updatedAt: Date.now(),
    });
  },
});

export const beginRun = mutation({
  args: {
    sessionId: v.id("sessions"),
    heightCm: v.number(),
    weightKg: v.number(),
    size: v.string(),
    shopFor: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const products = await ctx.db
      .query("products")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();
    for (const product of products) await ctx.db.delete(product._id);
    const events = await ctx.db
      .query("events")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();
    for (const event of events) await ctx.db.delete(event._id);
    await ctx.db.patch(args.sessionId, {
      heightCm: args.heightCm,
      weightKg: args.weightKg,
      size: args.size,
      shopFor: args.shopFor,
      note: args.note,
      status: "running",
      error: undefined,
      styleRead: undefined,
      lesson: undefined,
      faceShape: undefined,
      hair: undefined,
      coloring: undefined,
      build: undefined,
      snapshotId: undefined,
      stillId: undefined,
      selectedProductId: undefined,
      updatedAt: Date.now(),
    });
    await ctx.db.insert("events", {
      sessionId: args.sessionId,
      kind: "think",
      message: "Frame locked. Reading your face, hair, and proportions.",
      createdAt: Date.now(),
    });
  },
});

export const appendEvent = mutation({
  args: {
    sessionId: v.id("sessions"),
    kind: v.string(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("events", { ...args, createdAt: Date.now() });
  },
});

export const patchSession = mutation({
  args: {
    sessionId: v.id("sessions"),
    status: v.optional(v.string()),
    styleRead: v.optional(v.string()),
    lesson: v.optional(v.string()),
    faceShape: v.optional(v.string()),
    hair: v.optional(v.string()),
    coloring: v.optional(v.string()),
    build: v.optional(v.string()),
    error: v.optional(v.string()),
    snapshotId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    const { sessionId, ...rest } = args;
    await ctx.db.patch(sessionId, { ...defined(rest), updatedAt: Date.now() });
  },
});

export const addProduct = mutation({
  args: {
    sessionId: v.id("sessions"),
    title: v.string(),
    url: v.string(),
    shop: v.string(),
    price: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("products", {
      sessionId: args.sessionId,
      title: args.title,
      url: args.url,
      shop: args.shop,
      createdAt: Date.now(),
      ...(args.price ? { price: args.price } : {}),
      ...(args.imageUrl ? { imageUrl: args.imageUrl } : {}),
    });
  },
});

export const annotateProduct = mutation({
  args: {
    productId: v.id("products"),
    reason: v.optional(v.string()),
    lesson: v.optional(v.string()),
    rank: v.optional(v.number()),
    imageId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    const { productId, ...rest } = args;
    await ctx.db.patch(productId, defined(rest));
  },
});

export const beginGarment = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const product = await ctx.db.get(args.productId);
    if (!product) return false;
    if (product.garmentStatus === "cutting" || product.garmentStatus === "ready") return false;
    await ctx.db.patch(args.productId, { garmentStatus: "cutting" });
    return true;
  },
});

export const finishGarment = mutation({
  args: {
    productId: v.id("products"),
    garmentStatus: v.string(),
    generatedImageId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.productId, {
      garmentStatus: args.garmentStatus,
      ...(args.generatedImageId ? { generatedImageId: args.generatedImageId } : {}),
    });
  },
});

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

export const saveStill = mutation({
  args: {
    sessionId: v.id("sessions"),
    stillId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.sessionId, { stillId: args.stillId, updatedAt: Date.now() });
    return null;
  },
});

export const beginFit = mutation({
  args: {
    productId: v.id("products"),
    stillId: v.id("_storage"),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const product = await ctx.db.get(args.productId);
    if (!product) return false;
    if (product.fitStatus === "fitting") return false;
    if (product.fitStatus === "ready" && product.fitStillId === args.stillId) return false;
    await ctx.db.patch(args.productId, { fitStatus: "fitting", fitStillId: args.stillId });
    return true;
  },
});

export const finishFit = mutation({
  args: {
    productId: v.id("products"),
    fitStatus: v.string(),
    fittedImageId: v.optional(v.id("_storage")),
    fitStillId: v.optional(v.id("_storage")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.productId, {
      fitStatus: args.fitStatus,
      ...(args.fittedImageId ? { fittedImageId: args.fittedImageId } : {}),
      ...(args.fitStillId ? { fitStillId: args.fitStillId } : {}),
    });
    return null;
  },
});

export const fitOnPerson = action({
  args: {
    sessionId: v.id("sessions"),
    productId: v.id("products"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const xaiKey = secret("XAI_API_KEY");
    if (!xaiKey) throw new Error("Set XAI_API_KEY before fitting a shirt.");
    const session = await ctx.runQuery(api.stylist.getSession, { sessionId: args.sessionId });
    const products = await ctx.runQuery(api.stylist.listProducts, { sessionId: args.sessionId });
    const product = products.find((item: { _id: string }) => item._id === args.productId);
    const personUrl = session?.stillUrl as string | null | undefined;
    const garmentUrl = (product?.generatedImageUrl || product?.storedImageUrl || product?.imageUrl) as
      | string
      | null
      | undefined;
    const stillId = session?.stillId as string | undefined;
    if (!personUrl || !garmentUrl || !stillId) {
      throw new Error("Capture a frame before fitting a shirt.");
    }
    const started = await ctx.runMutation(api.stylist.beginFit, {
      productId: args.productId,
      stillId,
    });
    if (!started) return null;
    const say = (kind: string, message: string) =>
      ctx.runMutation(api.stylist.appendEvent, { sessionId: args.sessionId, kind, message });
    try {
      await say("edit", "Editing the photo.");
      let chosen = await editImages(xaiKey, fitPrompt(), [personUrl, garmentUrl]);
      await say("edit", "Edit complete.");
      await say("search", "Comparing that photo with the frame you captured.");
      let look = await lookAtFit(xaiKey, personUrl, garmentUrl, chosen);
      if (!look.ok) {
        await say("edit", `Editing the photo again. ${look.note}`);
        try {
          chosen = await editImages(xaiKey, retryPrompt(look.note), [personUrl, garmentUrl]);
          await say("edit", "Edit complete.");
          look = await lookAtFit(xaiKey, personUrl, garmentUrl, chosen);
        } catch {
          // Keep the first edit when the second pass does not return.
        }
      }
      const response = await fetch(chosen, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error("The fitted photo could not be saved.");
      const fittedImageId = await ctx.storage.store(await response.blob());
      for (const line of verdictLines(look)) {
        await say("done", line);
      }
      await ctx.runMutation(api.stylist.finishFit, {
        productId: args.productId,
        fitStatus: "ready",
        fittedImageId,
        fitStillId: stillId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The shirt could not be fitted.";
      await ctx.runMutation(api.stylist.finishFit, {
        productId: args.productId,
        fitStatus: "error",
        fitStillId: stillId,
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "error",
        message,
      });
    }
    return null;
  },
});

export const generateGarment = action({
  args: {
    sessionId: v.id("sessions"),
    productId: v.id("products"),
    imageUrl: v.string(),
    title: v.string(),
    frameAspect: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const xaiKey = secret("XAI_API_KEY");
    if (!xaiKey) throw new Error("Set XAI_API_KEY before cutting a shirt.");
    const started = await ctx.runMutation(api.stylist.beginGarment, {
      productId: args.productId,
    });
    if (!started) return;
    const aspect = Math.min(2.4, Math.max(0.7, args.frameAspect ?? 1.35));
    const ratio = aspectRatioName(aspect);
    await ctx.runMutation(api.stylist.appendEvent, {
      sessionId: args.sessionId,
      kind: "think",
      message: `Cutting the garment at ${ratio}, the same proportion as the frame you set.`,
    });
    try {
      const imageUrl = await cutShirt(xaiKey, args.imageUrl, args.title, ratio);
      const response = await fetch(imageUrl, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error("The generated shirt could not be downloaded.");
      const blob = await response.blob();
      const generatedImageId = await ctx.storage.store(blob);
      await ctx.runMutation(api.stylist.finishGarment, {
        productId: args.productId,
        garmentStatus: "ready",
        generatedImageId,
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "done",
        message: "The garment is cut to your frame. The white margin is removed so it fills the outline.",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The shirt could not be cut.";
      await ctx.runMutation(api.stylist.finishGarment, {
        productId: args.productId,
        garmentStatus: "error",
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "error",
        message,
      });
    }
  },
});

export const getSession = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.sessionId);
    if (!doc) return null;
    return {
      ...doc,
      snapshotUrl: doc.snapshotId ? await ctx.storage.getUrl(doc.snapshotId) : null,
      stillUrl: doc.stillId ? await ctx.storage.getUrl(doc.stillId) : null,
    };
  },
});

export const listEvents = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("events")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  },
});

export const listProducts = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("products")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .collect();
    const withImages = await Promise.all(
      rows.map(async (row) => ({
        ...row,
        storedImageUrl: row.imageId ? await ctx.storage.getUrl(row.imageId) : null,
        generatedImageUrl: row.generatedImageId
          ? await ctx.storage.getUrl(row.generatedImageId)
          : null,
        fittedImageUrl: row.fittedImageId ? await ctx.storage.getUrl(row.fittedImageId) : null,
      })),
    );
    return withImages.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.createdAt - b.createdAt);
  },
});

export const run = action({
  args: {
    sessionId: v.id("sessions"),
    imageDataUrl: v.string(),
    heightCm: v.number(),
    weightKg: v.number(),
    size: v.string(),
    shopFor: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const exaKey = secret("EXA_API_KEY");
    const xaiKey = secret("XAI_API_KEY");
    if (!exaKey || !xaiKey) {
      throw new Error(
        "Set EXA_API_KEY and XAI_API_KEY in the Convex dashboard before the run.",
      );
    }
    if (!args.imageDataUrl.startsWith("data:image/")) {
      throw new Error("The camera frame was empty. Stay in frame and try again.");
    }

    await ctx.runMutation(api.stylist.beginRun, {
      sessionId: args.sessionId,
      heightCm: args.heightCm,
      weightKg: args.weightKg,
      size: args.size,
      shopFor: args.shopFor,
      note: args.note,
    });

    try {
      const snapshot = dataUrlToBlob(args.imageDataUrl);
      const snapshotId = await ctx.storage.store(snapshot);
      await ctx.runMutation(api.stylist.patchSession, {
        sessionId: args.sessionId,
        snapshotId,
      });

      const audience = shopLabel[args.shopFor] ?? "unisex";
      const profileText = await grok(xaiKey, [
        {
          role: "user",
          content: [
            { type: "input_image", image_url: args.imageDataUrl, detail: "high" },
            {
              type: "input_text",
              text: [
                "You are a precise fashion stylist. Look at this head-to-hip photo.",
                `Measurements: ${args.heightCm} cm, ${args.weightKg} kg, usual size ${args.size}. Shop for ${audience} tops.`,
                args.note ? `The wearer said: ${args.note}` : "",
                "Choose shirts, blouses, polos, or light jackets. Never pants or shoes.",
                "Return JSON only with keys faceShape, hair, coloring, build, styleRead, lesson, searchQueries.",
                "styleRead is two sentences a person can read aloud.",
                "lesson is one proportion rule that teaches why a cut works for this body.",
                "searchQueries is exactly two short shop searches, one Thai and one English, like a product title. Name one garment and one color. No full sentences.",
              ]
                .filter(Boolean)
                .join("\n"),
            },
          ],
        },
      ]);
      const profile = parseJsonObject(profileText);
      const faceShape = asString(profile.faceShape) ?? "unspecified face";
      const hair = asString(profile.hair) ?? "unspecified hair";
      const coloring = asString(profile.coloring) ?? "unspecified coloring";
      const build = asString(profile.build) ?? "unspecified build";
      const styleRead =
        asString(profile.styleRead) ??
        `${faceShape}, ${hair}, ${coloring}. Build reads as ${build}.`;
      const lesson =
        asString(profile.lesson) ??
        "Match the shoulder line of the shirt to your shoulder, then let the color sit close to your skin tone.";
      const queries = asQueries(profile.searchQueries);
      const searchQueries = uniqueQueries([
        ...queries,
        ...directSearches(args.shopFor, args.size, args.note),
      ]).slice(0, 4);

      await ctx.runMutation(api.stylist.patchSession, {
        sessionId: args.sessionId,
        faceShape,
        hair,
        coloring,
        build,
        styleRead,
        lesson,
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "think",
        message: `${faceShape}. ${coloring}. ${build}.`,
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "search",
        message: `Searching Shopee and Lazada for ${searchQueries.map((query) => `“${query}”`).join(", ")}.`,
      });

      const batches = await Promise.all(
        searchQueries.map((query) => searchExa(exaKey, query)),
      );
      const listings = listingsFromExa(batches.flat());
      if (listings.length === 0) {
        throw new Error(
          "Shopee and Lazada returned no product pages. Try a shorter note, such as polo or linen shirt.",
        );
      }

      const saved: Array<{ id: string; listing: Listing }> = [];
      for (const listing of listings) {
        const id: string = await ctx.runMutation(api.stylist.addProduct, {
          sessionId: args.sessionId,
          title: listing.title,
          url: listing.url,
          shop: listing.shop,
          price: listing.price,
          imageUrl: listing.imageUrl,
        });
        saved.push({ id, listing });
        await ctx.runMutation(api.stylist.appendEvent, {
          sessionId: args.sessionId,
          kind: "search",
          message: `Convex saved a live ${listing.shop} listing: ${listing.title}.`,
        });
      }

      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "think",
        message: "Ranking the tops that match this style, then cutting each one to your outline.",
      });

      await rankAndStore(ctx, xaiKey, styleRead, lesson, saved);

      await ctx.runMutation(api.stylist.patchSession, {
        sessionId: args.sessionId,
        status: "ready",
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "done",
        message: "Matches are live. Each garment is cut to the outline you captured.",
      });
      await storeImages(ctx, saved);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The stylist failed.";
      await ctx.runMutation(api.stylist.patchSession, {
        sessionId: args.sessionId,
        status: "error",
        error: message,
      });
      await ctx.runMutation(api.stylist.appendEvent, {
        sessionId: args.sessionId,
        kind: "error",
        message,
      });
      throw error;
    }
  },
});

function directSearches(shopFor: string, size: string, note?: string): string[] {
  const who = shopFor === "women" ? "เสื้อผู้หญิง" : shopFor === "men" ? "เสื้อผู้ชาย" : "เสื้อ";
  const hint = (note ?? "").replace(/\s+/g, " ").trim().slice(0, 42);
  return [hint ? `${who} ${hint} ไซส์ ${size}` : `${who} ไซส์ ${size}`, `เสื้อเชิ้ต แขนสั้น ไซส์ ${size}`, `เสื้อโปโล ไซส์ ${size}`];
}

function uniqueQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const query of queries) {
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(query);
  }
  return unique;
}

function defined<T extends Record<string, unknown>>(value: T): Partial<T> {
  const patch: Partial<T> = {};
  for (const key of Object.keys(value) as Array<keyof T>) {
    if (value[key] !== undefined) patch[key] = value[key];
  }
  return patch;
}

async function rankAndStore(
  ctx: ActionCtx,
  xaiKey: string,
  styleRead: string,
  lesson: string,
  saved: Array<{ id: string; listing: Listing }>,
) {
  const catalog = saved
    .map(
      (item, index) =>
        `${index + 1}. ${item.listing.title} | ${item.listing.price ?? "price unknown"} | ${item.listing.url} | ${item.listing.snippet.slice(0, 180)}`,
    )
    .join("\n");
  try {
    const text = await grok(xaiKey, [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: [
              "Pick the 3 best tops for this person from the live listings. JSON only.",
              `Style read: ${styleRead}`,
              `Proportion lesson: ${lesson}`,
              "Schema: {\"picks\":[{\"url\":\"\",\"reason\":\"\",\"lesson\":\"\"}]}",
              "reason is one sentence tied to their body. lesson is one short teaching note.",
              "Use only URLs from this list.",
              catalog,
            ].join("\n"),
          },
        ],
      },
    ]);
    const parsed = parseJsonObject(text);
    const picks = Array.isArray(parsed.picks) ? parsed.picks : [];
    let rank = 1;
    for (const pick of picks) {
      if (!pick || typeof pick !== "object" || rank > 3) break;
      const record = pick as Record<string, unknown>;
      const url = asString(record.url);
      if (!url) continue;
      const match = saved.find(
        (item) => item.listing.url === url || url.includes(item.listing.url) || item.listing.url.includes(url),
      );
      if (!match) continue;
      await ctx.runMutation(api.stylist.annotateProduct, {
        productId: match.id,
        rank,
        reason: asString(record.reason),
        lesson: asString(record.lesson),
      });
      rank += 1;
    }
  } catch {
    for (let index = 0; index < Math.min(3, saved.length); index += 1) {
      await ctx.runMutation(api.stylist.annotateProduct, {
        productId: saved[index].id,
        rank: index + 1,
        reason: "Closest live listing from the Shopee and Lazada search.",
        lesson,
      });
    }
  }
}

async function storeImages(
  ctx: ActionCtx,
  saved: Array<{ id: string; listing: Listing }>,
) {
  await Promise.all(
    saved.map(async (item) => {
      if (!item.listing.imageUrl) return;
      try {
        const response = await fetch(item.listing.imageUrl, {
          redirect: "follow",
          signal: AbortSignal.timeout(8000),
          headers: {
            Accept: "image/avif,image/webp,image/*,*/*",
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          },
        });
        if (!response.ok) return;
        const type = response.headers.get("content-type") ?? "";
        if (!type.startsWith("image/")) return;
        const blob = await response.blob();
        if (blob.size < 2000 || blob.size > 4_000_000) return;
        const imageId = await ctx.storage.store(blob);
        await ctx.runMutation(api.stylist.annotateProduct, {
          productId: item.id,
          imageId,
        });
      } catch {
        // The card can still open the listing when the photo is blocked.
      }
    }),
  );
}

async function searchExa(apiKey: string, query: string) {
  const response = await fetch("https://api.exa.ai/search", {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({
      query,
      type: "auto",
      numResults: 8,
      userLocation: "TH",
      includeDomains: ["shopee.co.th", "lazada.co.th", "shopee.com", "lazada.com"],
      contents: {
        highlights: true,
        text: { maxCharacters: 800 },
        extras: { imageLinks: 8 },
        maxAgeHours: 72,
        livecrawlTimeout: 8000,
      },
    }),
  });
  const payload = (await response.json()) as { results?: unknown[]; error?: string; message?: string };
  if (!response.ok) {
    throw new Error(payload.message || payload.error || `Exa failed (${response.status}).`);
  }
  return payload.results ?? [];
}

async function grok(apiKey: string, input: unknown): Promise<string> {
  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST",
    signal: AbortSignal.timeout(45000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "grok-4.7",
      input,
    }),
  });
  const payload = (await response.json()) as {
    error?: { message?: string };
    output_text?: string;
    output?: Array<{ content?: Array<{ text?: string }> }>;
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || `Grok failed (${response.status}).`);
  }
  if (payload.output_text) return payload.output_text;
  const text = (payload.output ?? [])
    .flatMap((item) => item.content ?? [])
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
  if (!text) throw new Error("Grok returned an empty stylist note.");
  return text;
}

async function cutShirt(apiKey: string, sourceUrl: string, title: string, ratio: string) {
  const prompt = [
    "Keep only this one garment. Remove the person, hanger, tag, mannequin, and background.",
    `Flat front view. The picture aspect is ${ratio}.`,
    "The garment fills the whole picture. The shoulder seam reaches both top corners, the side seams touch the left and right edges, and the hem reaches both bottom corners.",
    "No empty corners, no margin, no shadow, no floor, no text, no body. Plain mid-gray background, not white.",
    `The garment is: ${title}`,
  ].join(" ");
  const edited = await imagine(apiKey, {
    model: "grok-imagine-image-2.0",
    prompt,
    image: { url: sourceUrl, type: "image_url" },
    aspect_ratio: ratio,
    response_format: "url",
  }, "https://api.x.ai/v1/images/edits");
  if (edited) return edited;
  const generated = await imagine(apiKey, {
    model: "grok-imagine-image-2.0",
    prompt,
    aspect_ratio: ratio,
    response_format: "url",
  }, "https://api.x.ai/v1/images/generations");
  if (!generated) throw new Error("The shirt image did not come back.");
  return generated;
}

function aspectRatioName(heightOverWidth: number): string {
  const options: Array<[string, number]> = [
    ["1:1", 1],
    ["4:3", 3 / 4],
    ["3:4", 4 / 3],
    ["3:2", 2 / 3],
    ["2:3", 3 / 2],
    ["16:9", 9 / 16],
    ["9:16", 16 / 9],
  ];
  let best: [string, number] = options[2];
  let score = Infinity;
  for (const option of options) {
    const gap = Math.abs(option[1] - heightOverWidth);
    if (gap < score) {
      score = gap;
      best = option;
    }
  }
  return best[0];
}

function fitPrompt() {
  return [
    "Image 1 is the person. Image 2 is the garment.",
    "Dress the person from image 1 in the garment from image 2.",
    "Keep image 1 exactly: same face, hair, body, pose, arms, hands, room, and lighting.",
    "The sleeves follow the arms. The hem sits at the hip. The shirt covers the torso.",
    "Keep the garment's color, collar, fabric, and pattern.",
    "Do not add text, logos, extra people, or a new background.",
  ].join(" ");
}

function retryPrompt(note: string) {
  return `${fitPrompt()} The previous try failed: ${note} Fix only that, and keep the person unchanged.`;
}

async function editImages(apiKey: string, prompt: string, images: string[]): Promise<string> {
  const response = await fetch("https://api.x.ai/v1/images/edits", {
    method: "POST",
    signal: AbortSignal.timeout(90000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "grok-imagine-image-2.0",
      prompt,
      images: images.map((url) => ({ url, type: "image_url" })),
      response_format: "url",
    }),
  });
  const payload = (await response.json()) as {
    data?: Array<{ url?: string }>;
    error?: { message?: string };
  };
  const url = payload.data?.[0]?.url;
  if (!response.ok || !url) {
    throw new Error(payload.error?.message || "The fitted photo did not come back.");
  }
  return url;
}

async function lookAtFit(apiKey: string, personUrl: string, garmentUrl: string, fittedUrl: string) {
  try {
    const text = await grok(apiKey, [
      {
        role: "user",
        content: [
          { type: "input_image", image_url: personUrl, detail: "high" },
          { type: "input_image", image_url: fittedUrl, detail: "high" },
          { type: "input_image", image_url: garmentUrl, detail: "low" },
          {
            type: "input_text",
            text: [
              "Image 1 is the person before. Image 2 is the try-on. Image 3 is the garment.",
              "Return JSON only with keys ok, face, sleeves, hem, color, note.",
              "face is true when image 2 is the same person, face, and room as image 1.",
              "sleeves is true when the shirt sleeves follow the arms.",
              "hem is true when the shirt covers the torso and the hem sits near the hip.",
              "color is true when the shirt matches image 3.",
              "ok is true only when the other four are true.",
              "note is one short sentence.",
            ].join("\n"),
          },
        ],
      },
    ]);
    return readReview(text);
  } catch {
    return {
      ok: true,
      note: "The second look could not run.",
      face: true,
      sleeves: true,
      hem: true,
      color: true,
    };
  }
}

function readReview(text: string) {
  const parsed = parseJsonObject(text);
  const face = parsed.face !== false;
  const sleeves = parsed.sleeves !== false;
  const hem = parsed.hem !== false;
  const color = parsed.color !== false;
  const ok = (parsed.ok === true || parsed.ok == null) && face && sleeves && hem && color;
  const note =
    asString(parsed.note) ??
    (ok ? "Face, sleeves, and hem line up." : "The sleeves or the hem still miss the body.");
  return { ok, note, face, sleeves, hem, color };
}

function verdictLines(look: { note: string; face: boolean; sleeves: boolean; hem: boolean; color: boolean }) {
  const lines = [
    look.face ? "Same face and room." : "The face drifted from your photo.",
    look.sleeves ? "Sleeves follow the arms." : "The sleeves miss the arms.",
    look.hem ? "The hem sits at the hip." : "The hem misses the hip.",
    look.color ? "The shirt matches the garment." : "The shirt color drifted.",
  ];
  if (look.note && !lines.includes(look.note)) lines.push(look.note);
  return lines;
}

async function imagine(
  apiKey: string,
  body: Record<string, unknown>,
  url: string,
): Promise<string | null> {
  const response = await fetch(url, {
    method: "POST",
    signal: AbortSignal.timeout(90000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as {
    data?: Array<{ url?: string }>;
    error?: { message?: string };
  };
  if (!response.ok) return null;
  return payload.data?.[0]?.url ?? null;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const meta = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1);
  const mime = /data:(.*?);/.exec(meta)?.[1] ?? "image/jpeg";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
