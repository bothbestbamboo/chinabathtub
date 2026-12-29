import fs from 'node:fs';
import path from 'node:path';

// ================= 配置区 =================
const ROOT_DIR = process.cwd();
const CONTENT_DIR = path.join(ROOT_DIR, 'src', 'content', 'news');
const LINK_MAP_PATH = path.join(ROOT_DIR, 'scripts', 'link-map.json');
const REPORT_PATH = path.join(ROOT_DIR, 'scripts', 'link-preview-md.md');

const SITE_HOST_RE = /^https?:\/\/(www\.)?chinabathtub\.com/i;
const CODE_FENCE_BACKTICK = '\x60\x60\x60';

const MAX_TOTAL_LINKS_PER_FILE = 3;   // 单篇内链总上限
const MAX_PRODUCT_LINKS_PER_FILE = 1; // 单篇产品/分类页上限（确保聚焦，不扎堆）
const MAX_GUIDE_LINKS_PER_FILE = 2;   // 单篇博客支柱互链上限（为未来新品永久预留 1 个产品位）
const MAX_NEW_LINKS_PER_LINE = 1;
const SKIP_FIRST_PARAGRAPH = true;

const APPLY_MODE = process.argv.includes('--apply');

// 文章品类识别关键词（决定该文允许匹配哪一类产品页，防止跨品类硬塞）
const ARTICLE_GROUP_KEYWORDS = {
  shower_room: [
    'shower room',
    'shower enclosure',
    'shower door',
    'shower screen',
    'shower panel',
    'tempered glass',
    'frameless',
    'semi-frameless',
    'wet room',
    'waterproofing membrane',
  ],
  massage_tub: [
    'whirlpool',
    'air jet',
    'massage bathtub',
    'hydromassage',
    'walk-in bathtub',
    'walk-in tub',
  ],
  vanity: [
    'vanity',
    'vanities',
    'bathroom cabinet',
    'medicine cabinet',
    'wall-hung',
    'wall-mounted',
    'double sink',
    'double-sink',
    'led mirror',
    'pvc vs. plywood',
    'sintered stone',
  ],
  bathtub: [
    'bathtub',
    'soaking tub',
    'freestanding tub',
    'alcove tub',
    'drop-in tub',
    'one-piece tub',
    'integrated bathtub',
    'solid surface',
    'acrylic',
    'cast iron',
    'built-in tub',
  ],
  faucet_hardware: [
    'faucet',
    'mixer valve',
    'thermostatic',
    'shower head',
    'rainfall',
    'bathtub drain',
    'toe-tap',
    'pop-up',
    'shattaf',
    'bidet',
  ],
};
// =========================================

function escapeRegexWithHyphenFlex(str) {
  return str
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[-‐‑–—]/g, '[-‐‑–—]');
}

function buildKeywordRegex(kw) {
  return new RegExp(
    `(?<![a-zA-Z0-9-])${escapeRegexWithHyphenFlex(kw)}(?![a-zA-Z0-9-])`,
    'i'
  );
}

function normalizeInternalUrl(url) {
  return (
    String(url || '')
      .trim()
      .replace(SITE_HOST_RE, '')
      .replace(/\/+$/, '')
      .toLowerCase() || '/'
  );
}

function extractExistingLinks(markdownBody) {
  const targets = new Set();
  let totalInternal = 0;
  let productLinks = 0;
  let guideLinks = 0;

  const mdLinkRegex = /(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  const htmlLinkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>/gi;

  const record = (rawHref) => {
    const href = String(rawHref || '').trim();
    if (!href.startsWith('/') && !SITE_HOST_RE.test(href)) return;
    const norm = normalizeInternalUrl(href);
    targets.add(norm);
    totalInternal++;
    if (norm.startsWith('/product')) productLinks++;
    else if (norm.startsWith('/news')) guideLinks++;
  };

  let m;
  while ((m = mdLinkRegex.exec(markdownBody)) !== null) record(m[1]);
  while ((m = htmlLinkRegex.exec(markdownBody)) !== null) record(m[1]);

  return { targets, totalInternal, productLinks, guideLinks };
}

function maskProtectedSpans(line) {
  const masks = [];
  const maskPattern =
    /<a\b[^>]*>[\s\S]*?<\/a>|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\x60[^\x60]+\x60|<[^>]+>|https?:\/\/[^\s)]+/gi;

  const masked = line.replace(maskPattern, (match) => {
    const token = `@@MASK_${masks.length}@@`;
    masks.push(match);
    return token;
  });

  return { masked, masks };
}

function unmaskSpans(line, masks) {
  return line.replace(/@@MASK_(\d+)@@/g, (_, idx) => masks[Number(idx)]);
}

function loadLinkRules() {
  if (!fs.existsSync(LINK_MAP_PATH)) {
    throw new Error(`找不到映射表: ${LINK_MAP_PATH}`);
  }
  const parsed = JSON.parse(fs.readFileSync(LINK_MAP_PATH, 'utf8'));
  const productRulesByGroup = {};
  const categories = parsed.categories || {};

  for (const [group, items] of Object.entries(categories)) {
    const rules = [];
    for (const item of items || []) {
      const normUrl = normalizeInternalUrl(item.url);
      const priority = item.priority ?? 80;
      const tier = item.tier ?? 1;
      for (const kw of item.keywords || []) {
        const cleanKw = String(kw || '').trim();
        if (!cleanKw) continue;
        rules.push({
          scope: 'product',
          group,
          tier,
          url: item.url.trim(),
          normUrl,
          priority,
          keyword: cleanKw,
          regex: buildKeywordRegex(cleanKw),
        });
      }
    }
    rules.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.keyword.length - a.keyword.length;
    });
    productRulesByGroup[group] = rules;
  }

  const guideRules = [];
  for (const item of parsed.guides || []) {
    const normUrl = normalizeInternalUrl(item.url);
    const priority = item.priority ?? 65;
    for (const kw of item.keywords || []) {
      const cleanKw = String(kw || '').trim();
      if (!cleanKw) continue;
      guideRules.push({
        scope: 'guide',
        group: item.group || 'general',
        tier: 3,
        url: item.url.trim(),
        normUrl,
        priority,
        keyword: cleanKw,
        regex: buildKeywordRegex(cleanKw),
      });
    }
  }

  guideRules.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.keyword.length - a.keyword.length;
  });

  return { productRulesByGroup, guideRules };
}

function parseFrontmatter(content) {
  const match = content.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return null;
  const titleMatch = match[1].match(/^title:\s*(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim().replace(/^["']|["']$/g, '') : '';
  return { raw: match[0], body: content.slice(match[0].length), title };
}

function detectAllowedProductGroups(slug, title) {
  const text = `${slug.replace(/-/g, ' ')} ${title}`.toLowerCase();
  const matched = new Set();

  for (const [group, kws] of Object.entries(ARTICLE_GROUP_KEYWORDS)) {
    if (kws.some((kw) => text.includes(kw))) {
      matched.add(group);
    }
  }

  // 若文章明确是按摩缸/步入式浴缸、或专门讲龙头/排水五金，则不让它误吃常规独立浴缸产品位
  if (matched.has('massage_tub')) {
    matched.delete('bathtub');
  }
  if (matched.has('faucet_hardware') && !/freestanding-bathtub|alcove|solid-surface|one-piece|drop-in/i.test(slug)) {
    matched.delete('bathtub');
  }
  // 纯淋浴房文章不吃常规浴缸或浴室柜位
  if (matched.has('shower_room') && !/bathtub|vanit|cabinet/i.test(slug)) {
    matched.delete('bathtub');
    matched.delete('vanity');
  }

  return [...matched];
}

function getEligibleLineIndices(lines) {
  const eligible = [];
  let inCodeFence = false;
  let skippedFirst = !SKIP_FIRST_PARAGRAPH;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith(CODE_FENCE_BACKTICK) || trimmed.startsWith('~~~')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (
      !trimmed ||
      /^#{1,6}\s/.test(trimmed) ||
      trimmed.startsWith('|') ||
      trimmed.startsWith('![') ||
      trimmed.startsWith('>') ||
      /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) ||
      /^<[a-zA-Z!/]/.test(trimmed) ||
      (/^\*\*[^*]+\*\*$/.test(trimmed) && trimmed.length <= 80)
    ) {
      continue;
    }

    if (!skippedFirst) {
      skippedFirst = true;
      continue;
    }

    eligible.push(i);
  }

  return eligible;
}

function insertLinkInLine(line, regex, targetUrl) {
  const { masked, masks } = maskProtectedSpans(line);
  const match = regex.exec(masked);
  if (!match) return null;

  const matchedText = match[0];
  const replacement = `[${matchedText}](${targetUrl})`;
  const token = `@@MASK_${masks.length}@@`;
  masks.push(replacement);

  const nextMasked =
    masked.slice(0, match.index) +
    token +
    masked.slice(match.index + matchedText.length);

  const previewStart = Math.max(0, match.index - 35);
  const previewEnd = Math.min(nextMasked.length, match.index + token.length + 35);
  const snippet = unmaskSpans(nextMasked.slice(previewStart, previewEnd), masks);

  return {
    updatedLine: unmaskSpans(nextMasked, masks),
    anchor: matchedText,
    snippet: `...${snippet}...`,
  };
}

function processArticle(filePath, { productRulesByGroup, guideRules }) {
  const slug = path.basename(filePath, path.extname(filePath));
  const raw = fs.readFileSync(filePath, 'utf8');
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const content = bom ? raw.slice(1) : raw;
  const eol = content.includes('\r\n') ? '\r\n' : '\n';

  const fm = parseFrontmatter(content);
  if (!fm) {
    return { skipped: true, reason: '无标准 YAML Frontmatter', additions: [] };
  }

  const selfUrlNorm = normalizeInternalUrl(`/news/${slug}/`);
  const existing = extractExistingLinks(fm.body);

  if (existing.totalInternal >= MAX_TOTAL_LINKS_PER_FILE) {
    return { skipped: false, changed: false, additions: [] };
  }

  const allowedGroups = detectAllowedProductGroups(slug, fm.title);
  const lines = fm.body.split(/\r?\n/);
  const eligibleIndices = getEligibleLineIndices(lines);
  const usedLineIndices = new Set();
  const additions = [];

  let curTotal = existing.totalInternal;
  let curProducts = existing.productLinks;
  let curGuides = existing.guideLinks;

  // 第一阶段：在允许的产品分组中优先植入 1 条精准产品/分类内链（若该分组暂无产品则自动空出 1 个位置）
  const candidateProductRules = allowedGroups
    .flatMap((g) => productRulesByGroup[g] || [])
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.keyword.length - a.keyword.length;
    });

  if (
    candidateProductRules.length > 0 &&
    curProducts < MAX_PRODUCT_LINKS_PER_FILE &&
    curTotal < MAX_TOTAL_LINKS_PER_FILE
  ) {
    outerProduct: for (const rule of candidateProductRules) {
      if (existing.targets.has(rule.normUrl)) continue;
      for (const idx of eligibleIndices) {
        if (usedLineIndices.has(idx)) continue;
        const res = insertLinkInLine(lines[idx], rule.regex, rule.url);
        if (!res) continue;

        lines[idx] = res.updatedLine;
        existing.targets.add(rule.normUrl);
        usedLineIndices.add(idx);
        curProducts++;
        curTotal++;
        additions.push({
          scope: rule.tier === 1 ? 'Tier 1 产品' : 'Tier 2 分类',
          lineNumber: idx + 1,
          anchor: res.anchor,
          url: rule.url,
          snippet: res.snippet,
        });
        break outerProduct;
      }
    }
  }

  // 第二阶段：补足 Tier 3 站内支柱博客互链（严格不超过 2 条，永远给未上架品类预留产品位）
  const sortedGuides = [...guideRules].sort((a, b) => {
    const aBoost = allowedGroups.includes(a.group) ? 20 : 0;
    const bBoost = allowedGroups.includes(b.group) ? 20 : 0;
    if (b.priority + bBoost !== a.priority + aBoost) {
      return b.priority + bBoost - (a.priority + aBoost);
    }
    return b.keyword.length - a.keyword.length;
  });

  if (curGuides < MAX_GUIDE_LINKS_PER_FILE && curTotal < MAX_TOTAL_LINKS_PER_FILE) {
    for (const idx of eligibleIndices) {
      if (curGuides >= MAX_GUIDE_LINKS_PER_FILE || curTotal >= MAX_TOTAL_LINKS_PER_FILE) break;
      if (usedLineIndices.has(idx)) continue;

      let addedInLine = 0;
      for (const rule of sortedGuides) {
        if (curGuides >= MAX_GUIDE_LINKS_PER_FILE || curTotal >= MAX_TOTAL_LINKS_PER_FILE) break;
        if (addedInLine >= MAX_NEW_LINKS_PER_LINE) break;
        if (rule.normUrl === selfUrlNorm) continue;
        if (existing.targets.has(rule.normUrl)) continue;

        const res = insertLinkInLine(lines[idx], rule.regex, rule.url);
        if (!res) continue;

        lines[idx] = res.updatedLine;
        existing.targets.add(rule.normUrl);
        usedLineIndices.add(idx);
        curGuides++;
        curTotal++;
        addedInLine++;

        additions.push({
          scope: 'Tier 3 支柱文',
          lineNumber: idx + 1,
          anchor: res.anchor,
          url: rule.url,
          snippet: res.snippet,
        });
      }
    }
  }

  if (additions.length === 0) {
    return {
      skipped: false,
      changed: false,
      additions: [],
      allowedGroups,
      reservedProductSlot: curProducts === 0,
    };
  }

  if (APPLY_MODE) {
    fs.writeFileSync(filePath, bom + fm.raw + lines.join(eol), 'utf8');
  }

  return {
    skipped: false,
    changed: true,
    existingTotal: existing.totalInternal,
    allowedGroups,
    reservedProductSlot: curProducts === 0,
    additions,
  };
}

function main() {
  if (!fs.existsSync(CONTENT_DIR)) {
    console.error(`找不到文章目录: ${CONTENT_DIR}`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  const rulePack = loadLinkRules();
  const files = fs
    .readdirSync(CONTENT_DIR)
    .filter((f) => /\.(md|mdx)$/i.test(f) && !f.startsWith('_'))
    .sort();

  const report = [
    `# XC Bath (chinabathtub.com) 站内内链批量补全${APPLY_MODE ? '执行报告' : '预览报告（未修改文件）'}`,
    '',
    `- 生成时间: ${new Date().toLocaleString()}`,
    `- 扫描目录: ${CONTENT_DIR}`,
    `- 扫描文章总数: ${files.length}`,
    '',
  ];

  let modifiedFiles = 0;
  let productLinkCount = 0;
  let guideLinkCount = 0;
  let reservedSlotFiles = 0;

  for (const file of files) {
    const res = processArticle(path.join(CONTENT_DIR, file), rulePack);
    if (res.skipped) continue;
    if (res.reservedProductSlot) reservedSlotFiles++;
    if (res.changed) {
      modifiedFiles++;
      const slotNote = res.reservedProductSlot ? '（已预留 1 个未来新品内链位）' : '';
      const groupNote = res.allowedGroups?.length ? ` | 品类: ${res.allowedGroups.join(', ')}` : '';
      report.push(
        `## ${file}（原有 ${res.existingTotal} 条，本次新增 ${res.additions.length} 条${groupNote}）${slotNote}`
      );
      for (const add of res.additions) {
        if (add.scope.startsWith('Tier 3')) guideLinkCount++;
        else productLinkCount++;
        report.push(`- **[${add.scope}]** 正文第 ${add.lineNumber} 行：${add.anchor} -> ${add.url}`);
        report.push(`  > ${add.snippet}`);
      }
      report.push('');
    }
  }

  report.splice(
    5,
    0,
    `- 命中补链文章数: **${modifiedFiles}** 篇`,
    `- 新增产品/分类内链（Tier 1/2）: **${productLinkCount}** 条`,
    `- 新增博客支柱互链（Tier 3）: **${guideLinkCount}** 条`,
    `- 为未来新品（淋浴房/按摩缸/五金）预留产品位文章数: **${reservedSlotFiles}** 篇`
  );

  fs.writeFileSync(REPORT_PATH, report.join('\n'), 'utf8');

  console.log('========================================');
  console.log(APPLY_MODE ? '✅ chinabathtub 已执行真实写入 (--apply)' : '👀 chinabathtub 预览完成（未修改任何文件）');
  console.log(`扫描: ${files.length} 篇 | 命中: ${modifiedFiles} 篇 | 预留产品位: ${reservedSlotFiles} 篇`);
  console.log(`新增产品/分类链: ${productLinkCount} 条 | 新增支柱互链: ${guideLinkCount} 条`);
  console.log(`预览报告: ${REPORT_PATH}`);
  if (!APPLY_MODE) {
    console.log('确认无误后执行: node scripts/auto-internal-links-md.mjs --apply');
  }
  console.log('========================================');
}

main();
