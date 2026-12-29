import type { CollectionEntry } from "astro:content";

export type ProductGroup =
  | "bathtub"
  | "vanity"
  | "shower_room"
  | "massage_tub"
  | "faucet_hardware"
  | "general";

export interface RelatedProductsResult {
  products: CollectionEntry<"products">[];
  matchedGroup: ProductGroup;
  isFallback: boolean;
  heading: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
}

const GROUP_RULES: Record<
  Exclude<ProductGroup, "general">,
  {
    articleKeywords: string[];
    productTagMatches: string[];
    productTextKeywords: string[];
    heading: string;
    subtitle: string;
    ctaLabel: string;
    ctaHref: string;
  }
> = {
  shower_room: {
    articleKeywords: [
      "shower room",
      "shower enclosure",
      "shower door",
      "shower screen",
      "shower panel",
      "tempered glass",
      "frameless",
      "semi-frameless",
      "wet room",
      "waterproofing membrane",
    ],
    productTagMatches: ["showers", "shower", "shower-rooms", "shower room"],
    productTextKeywords: [
      "shower room",
      "shower enclosure",
      "shower door",
      "shower cabin",
      "tempered glass",
    ],
    heading: "Recommended XC Bath Shower Enclosures",
    subtitle:
      "Factory-direct tempered glass shower rooms and corrosion-resistant hardware for residential and hospitality projects.",
    ctaLabel: "Browse All Showers",
    ctaHref: "/product/showers/",
  },
  massage_tub: {
    articleKeywords: [
      "whirlpool",
      "air jet",
      "massage bathtub",
      "hydromassage",
      "jetted tub",
      "walk-in bathtub",
      "walk-in tub",
    ],
    productTagMatches: ["massage", "whirlpool", "walk-in", "massage-tubs"],
    productTextKeywords: [
      "whirlpool",
      "air jet",
      "massage",
      "jetted",
      "walk-in tub",
      "walk-in bathtub",
    ],
    heading: "Recommended XC Bath Massage & Walk-In Bathtubs",
    subtitle:
      "Factory pressure-tested hydrotherapy and accessible bathing models built to international electrical and plumbing standards.",
    ctaLabel: "Explore Bathtubs",
    ctaHref: "/product/bathtubs/",
  },
  vanity: {
    articleKeywords: [
      "vanity",
      "vanities",
      "bathroom cabinet",
      "medicine cabinet",
      "wall-hung",
      "wall-mounted",
      "double sink",
      "double-sink",
      "vanity top",
      "led mirror",
      "pvc vs. plywood",
      "sintered stone",
    ],
    productTagMatches: ["cabinets", "cabinet", "vanities", "vanity"],
    productTextKeywords: ["cabinet", "vanity", "basin", "drawer", "led mirror"],
    heading: "Recommended XC Bath Bathroom Vanities & Cabinets",
    subtitle:
      "Moisture-resistant PVC, plywood, and ceramic-basin bathroom cabinets available in custom widths and OEM finishes.",
    ctaLabel: "Browse All Cabinets",
    ctaHref: "/product/cabinets/",
  },
  bathtub: {
    articleKeywords: [
      "bathtub",
      "soaking tub",
      "freestanding tub",
      "alcove tub",
      "drop-in tub",
      "one-piece tub",
      "integrated bathtub",
      "solid surface",
      "acrylic tub",
      "cast iron",
      "built-in tub",
    ],
    productTagMatches: ["bathtubs", "bathtub", "tubs"],
    productTextKeywords: [
      "bathtub",
      "soaking tub",
      "freestanding",
      "alcove",
      "solid surface",
      "acrylic",
    ],
    heading: "Recommended XC Bath Freestanding & Solid Surface Bathtubs",
    subtitle:
      "Seamless one-piece acrylic and handmade solid surface soaking tubs engineered for homes and boutique hotels.",
    ctaLabel: "Browse All Bathtubs",
    ctaHref: "/product/bathtubs/",
  },
  faucet_hardware: {
    articleKeywords: [
      "faucet",
      "mixer valve",
      "thermostatic",
      "shower head",
      "rainfall",
      "bathtub drain",
      "toe-tap",
      "pop-up",
      "shattaf",
      "bidet",
      "concealed cistern",
      "wall-hung toilet",
    ],
    productTagMatches: ["faucets", "hardware", "accessories", "valves", "drains"],
    productTextKeywords: [
      "faucet",
      "mixer",
      "valve",
      "shower head",
      "drain",
      "hardware",
    ],
    heading: "Recommended XC Bath Faucets & Sanitary Hardware",
    subtitle:
      "Brass valves, thermostatic mixers, and precision drain assemblies built for long-term commercial reliability.",
    ctaLabel: "View All Products",
    ctaHref: "/product/",
  },
};

function countMatches(text: string, keywords: string[]): number {
  let score = 0;
  for (const kw of keywords) {
    if (text.includes(kw)) score += kw.includes(" ") ? 3 : 2;
  }
  return score;
}

export function classifyProductGroup(
  item: CollectionEntry<"products">
): ProductGroup {
  const tags = (item.data.tags || []).map((t) => t.toLowerCase().trim());
  const text = `${item.id} ${item.data.title || ""} ${item.data.description || ""}`.toLowerCase();

  const order: Exclude<ProductGroup, "general">[] = [
    "shower_room",
    "massage_tub",
    "faucet_hardware",
    "vanity",
    "bathtub",
  ];

  for (const group of order) {
    const rule = GROUP_RULES[group];
    if (tags.some((t) => rule.productTagMatches.includes(t))) {
      if (
        group === "bathtub" &&
        GROUP_RULES.massage_tub.productTextKeywords.some((kw) => text.includes(kw))
      ) {
        return "massage_tub";
      }
      return group;
    }
  }

  for (const group of order) {
    const rule = GROUP_RULES[group];
    if (rule.productTextKeywords.some((kw) => text.includes(kw))) {
      return group;
    }
  }

  return "general";
}

function detectArticleGroup(
  title: string,
  description: string,
  slug: string
): ProductGroup {
  const titleSlug = `${title} ${slug}`.toLowerCase();
  const full = `${title} ${description} ${slug}`.toLowerCase();

  const groupKeys = Object.keys(GROUP_RULES) as Exclude<ProductGroup, "general">[];
  const scores = groupKeys.map((group) => {
    const kws = GROUP_RULES[group].articleKeywords;
    const score = countMatches(titleSlug, kws) * 2 + countMatches(full, kws);
    return { group, score };
  });

  scores.sort((a, b) => b.score - a.score);
  if (scores[0] && scores[0].score > 0) {
    return scores[0].group;
  }
  return "general";
}

function scoreProductRelevance(
  item: CollectionEntry<"products">,
  articleText: string
): number {
  const pText = `${item.id} ${item.data.title || ""} ${item.data.description || ""}`.toLowerCase();
  let score = item.data.isFeatured ? 5 : 0;

  const featureTokens = [
    "double sink",
    "double-sink",
    "double-basin",
    "wall-mounted",
    "wall-hung",
    "freestanding",
    "alcove",
    "one-piece",
    "integrated",
    "solid surface",
    "acrylic",
    "two-tone",
    "led mirror",
    "fluted",
    "pvc",
    "plywood",
    "1200",
    "1700",
    "1800",
    "frameless",
    "sliding",
    "tempered glass",
    "whirlpool",
    "air jet",
    "walk-in",
  ];

  for (const token of featureTokens) {
    if (articleText.includes(token) && pText.includes(token)) {
      score += 8;
    }
  }

  return score;
}

export function getRelatedProductsForPost(
  allProducts: CollectionEntry<"products">[],
  postMeta: { title: string; description?: string; slug?: string; body?: string },
  limit = 3
): RelatedProductsResult {
  const title = postMeta.title || "";
  const description = postMeta.description || "";
  const slug = postMeta.slug || "";
  const articleText = `${title} ${description} ${slug} ${(postMeta.body || "").slice(0, 1500)}`.toLowerCase();

  const detectedGroup = detectArticleGroup(title, description, slug);
  const categorized = allProducts.map((item) => ({
    product: item,
    group: classifyProductGroup(item),
    score: scoreProductRelevance(item, articleText),
  }));

  if (detectedGroup !== "general") {
    const sameGroup = categorized
      .filter((entry) => entry.group === detectedGroup)
      .sort((a, b) => b.score - a.score);

    if (sameGroup.length > 0) {
      const picked = sameGroup.slice(0, limit).map((x) => x.product);
      if (picked.length < limit) {
        const pickedIds = new Set(picked.map((p) => p.id));
        const extras = categorized
          .filter((x) => !pickedIds.has(x.product.id))
          .sort((a, b) => b.score - a.score)
          .slice(0, limit - picked.length)
          .map((x) => x.product);
        picked.push(...extras);
      }

      const cfg = GROUP_RULES[detectedGroup];
      return {
        products: picked,
        matchedGroup: detectedGroup,
        isFallback: false,
        heading: cfg.heading,
        subtitle: cfg.subtitle,
        ctaLabel: cfg.ctaLabel,
        ctaHref: cfg.ctaHref,
      };
    }
  }

  const bathtubs = categorized
    .filter((x) => x.group === "bathtub")
    .sort((a, b) => b.score - a.score);
  const vanities = categorized
    .filter((x) => x.group === "vanity")
    .sort((a, b) => b.score - a.score);

  const fallbackPicked: CollectionEntry<"products">[] = [];
  if (bathtubs[0]) fallbackPicked.push(bathtubs[0].product);
  if (vanities[0]) fallbackPicked.push(vanities[0].product);
  if (bathtubs[1]) fallbackPicked.push(bathtubs[1].product);

  if (fallbackPicked.length < limit) {
    const used = new Set(fallbackPicked.map((p) => p.id));
    for (const entry of categorized.sort((a, b) => b.score - a.score)) {
      if (fallbackPicked.length >= limit) break;
      if (!used.has(entry.product.id)) {
        fallbackPicked.push(entry.product);
        used.add(entry.product.id);
      }
    }
  }

  return {
    products: fallbackPicked.slice(0, limit),
    matchedGroup: detectedGroup,
    isFallback: true,
    heading: "Explore XC Bath Factory-Direct Bathtubs & Vanities",
    subtitle:
      "Browse featured models from our Xuancheng sanitary ware factory — custom OEM/ODM sizes, finishes, and project catalogs available.",
    ctaLabel: "View All Products",
    ctaHref: "/product/",
  };
}
