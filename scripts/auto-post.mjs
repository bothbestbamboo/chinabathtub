import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const SITE_DOMAIN = 'www.chinabathtub.com';
const BRAND_AUTHOR = 'XC Bath';
const AUTO_GIT_PUSH = true;

const ROOT_DIR = process.cwd();
const TITLES_PATH = path.join(ROOT_DIR, 'scripts', 'titles.json');
const IMAGE_PROMPTS_PATH = path.join(ROOT_DIR, 'scripts', 'image-prompts.md');
const NEWS_DIR = path.join(ROOT_DIR, 'src', 'content', 'news');
const IMAGES_DIR = path.join(ROOT_DIR, 'src', 'assets', 'images', 'blog');

fs.mkdirSync(NEWS_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });
fs.mkdirSync(path.dirname(TITLES_PATH), { recursive: true });

function isTaskPending(item) {
  if (!item) return false;
  if (item.published === true) return false;
  if (item.published === false) return true;
  return !item.title || !item.title.trim() || !item.slug || !item.slug.trim();
}

function syncImageCaseSensitivity() {
  if (!fs.existsSync(IMAGES_DIR) || !fs.existsSync(NEWS_DIR)) return;
  const lowerToActualMap = new Map(fs.readdirSync(IMAGES_DIR).map((f) => [f.toLowerCase(), f]));
  const mdFiles = fs.readdirSync(NEWS_DIR).filter((f) => /\.(md|mdx)$/i.test(f));

  for (const mdFile of mdFiles) {
    const mdPath = path.join(NEWS_DIR, mdFile);
    const content = fs.readFileSync(mdPath, 'utf-8');
    let updated = content.replace(
      /(image:\s*["']@assets\/images\/blog\/)([^"']+)(["'])/g,
      (m, p, fn, s) => {
        const actual = lowerToActualMap.get(fn.toLowerCase());
        return actual && actual !== fn ? `${p}${actual}${s}` : m;
      }
    );
    updated = updated.replace(
      /(!\[[^\]]*\]\(@assets\/images\/blog\/)([^)]+)(\))/g,
      (m, p, fn, s) => {
        const actual = lowerToActualMap.get(fn.toLowerCase());
        return actual && actual !== fn ? `${p}${actual}${s}` : m;
      }
    );
    if (updated !== content) fs.writeFileSync(mdPath, updated, 'utf-8');
  }
}

async function requestGeminiWeb(prompt, requiredMarker = '[[BODY]]') {
  const { requestGeminiWeb: sharedRequest } = await import('file:///D:/gemini-auto-polish/gemini-web-client.mjs');
  return await sharedRequest(prompt, requiredMarker, process.cwd());
}

function cleanSingleLine(val) {
  return String(val || '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/g, '')
    .replace(/^["'“”`]+|["'“”`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseInlineImagesBlock(rawBlock) {
  if (!rawBlock) return [];
  const items = [];
  const lines = String(rawBlock)
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/g, '')
    .split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim();
    if (!line || /^(?:none|n\/a|null|无|-)$/i.test(line)) continue;
    if (!line.includes('|')) continue;

    const parts = line.split('|').map((p) => cleanSingleLine(p));
    if (parts.length >= 3) {
      const filenameSlug = parts[0].replace(/^(?:slug|filename|file)\s*[:：]\s*/i, '').trim();
      const alt = parts[1].replace(/^alt\s*[:：]\s*/i, '').trim();
      const prompt = parts.slice(2).join(' | ').replace(/^prompt\s*[:：]\s*/i, '').trim();
      if (prompt) items.push({ filenameSlug, alt, prompt });
    } else if (parts.length === 2 && parts[1]) {
      items.push({ filenameSlug: '', alt: parts[0], prompt: parts[1] });
    }
  }
  return items.slice(0, 5);
}

function extractJsonObjectFallback(rawText) {
  let cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  return JSON.parse(cleaned);
}

function parseArticleResponse(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:markdown|md|text|txt)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/g, '')
    .trim();

  // 主格式 [[KEY]]，同时兼容被 Markdown 吞字后的 =KEY= / ===KEY=== / @@KEY@@
  const headerRegex =
    /^[ \t]*(?:#+\s*)?(?:\*\*|__)?(?:\[\[|={1,3}|@@)\s*(TITLE|SLUG|DESCRIPTION|COVER_ALT|COVER_PROMPT|INLINE_IMAGES|BODY|CONTENT|END)\s*(?:\]\]|={1,3}|@@)(?:\*\*|__)?[ \t]*(.*)$/gim;

  const matches = [...cleaned.matchAll(headerRegex)];
  if (matches.length > 0) {
    const sections = {};
    for (let i = 0; i < matches.length; i++) {
      const key = matches[i][1].toUpperCase();
      if (key === 'END') break;
      const inlineVal = (matches[i][2] || '').trim();
      const contentStart = matches[i].index + matches[i][0].length;
      const contentEnd = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
      const blockVal = cleaned.slice(contentStart, contentEnd).trim();
      sections[key] = [inlineVal, blockVal].filter(Boolean).join('\n').trim();
    }

    const bodyText = (sections.BODY || sections.CONTENT || '')
      .replace(/\r?\n```\s*$/g, '')
      .trim();

    if (sections.TITLE && bodyText) {
      return {
        title: cleanSingleLine(sections.TITLE),
        slug: cleanSingleLine(sections.SLUG || ''),
        description: cleanSingleLine(sections.DESCRIPTION || ''),
        coverImage: {
          alt: cleanSingleLine(sections.COVER_ALT || ''),
          prompt: cleanSingleLine(sections.COVER_PROMPT || ''),
        },
        inlineImages: parseInlineImagesBlock(sections.INLINE_IMAGES),
        content: bodyText,
      };
    }
  }

  // 兜底兼容：若模型偶发仍输出 JSON，自动解析
  const obj = extractJsonObjectFallback(cleaned);
  return {
    title: cleanSingleLine(obj.title),
    slug: cleanSingleLine(obj.slug || ''),
    description: cleanSingleLine(obj.description || ''),
    coverImage: {
      alt: cleanSingleLine(obj.coverImage?.alt || obj.imageAlt || ''),
      prompt: cleanSingleLine(obj.coverImage?.prompt || obj.imagePrompt || ''),
    },
    inlineImages: Array.isArray(obj.inlineImages) ? obj.inlineImages : [],
    content: String(obj.content || obj.body || '').trim(),
  };
}

function buildBlogPrompt(seedTitle, existingTitles) {
  const existingList = existingTitles.length > 0 ? existingTitles.slice(-30).join(' | ') : 'None yet';
  const topicInstruction =
    seedTitle && seedTitle.trim() !== ''
      ? `Target Topic / Seed Title: "${seedTitle.trim()}". Refine this title so the core search keywords appear at the very beginning.`
      : `Select a high-intent commercial-informational topic related to modern bathtubs, freestanding tubs, solid surface basins, LED bathroom vanities, or luxury sanitary ware for ${SITE_DOMAIN}. Avoid duplicating existing titles: [${existingList}]. Place core keywords at the very beginning of the title.`;

  return `
You are a seasoned bathroom architectural consultant writing an authoritative, publication-ready English blog post of approximately 1,500 words for ${SITE_DOMAIN} (Author: "${BRAND_AUTHOR}").

${topicInstruction}

Editorial & Formatting Guidelines:
1. GEO Structure: Open each section with a clear conclusion-first answer, verifiable engineering and material facts, and 1–2 parameterized Markdown comparison tables.
2. No Visible Outline: Plan your structure internally and start directly with the article body.
3. Clean References: Omit citation markers ([1], [2], footnotes, "(Source: ...)", or reference sections).
4. Heading Hierarchy: Avoid H1 (#) and H4 (####) in the article body. Use only H2 (##) and concise H3 (###) headings (under 45 characters).
5. Tone & Word Choice: Write naturally with high information density, without mathematical formulas, raw code blocks, or clichés ("ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion", "delve", "tapestry", "game-changer", "testament").
6. Multi-Image Prompts & Inline Embedding:
   - Provide 1 dedicated cover image plus 2 to 4 inline body images, each with a detailed 16:9 English photography prompt featuring subtle "${BRAND_AUTHOR}" or "ChinaBathtub" branding where natural.
   - Give each inline image a descriptive lowercase hyphenated filename slug (avoid generic names like "new-01" or "image-1").
   - Embed the inline images sequentially inside the body as:
     ![Descriptive Alt Text](@assets/images/blog/filename-slug.jpg)
   - Keep the cover image out of the body text.

Output Format:
Reply in plain text using the exact section markers below (do not use JSON):

[[TITLE]]
Keyword-first article title here
[[SLUG]]
lowercase-hyphenated-article-slug
[[DESCRIPTION]]
145-160 character factual SEO meta description
[[COVER_ALT]]
Clear descriptive alt text matching the title
[[COVER_PROMPT]]
Detailed English 16:9 editorial cover image prompt featuring subtle XC Bath or ChinaBathtub branding
[[INLINE_IMAGES]]
inline-slug-one | Descriptive alt text for inline image 1 | Detailed English 16:9 image prompt for inline image 1 featuring subtle XC Bath or ChinaBathtub branding
inline-slug-two | Descriptive alt text for inline image 2 | Detailed English 16:9 image prompt for inline image 2 featuring subtle XC Bath or ChinaBathtub branding
[[BODY]]
Full ~1,500-word Markdown body with ## and short ### headings, Markdown tables, sequential inline images, and no cover image
[[END]]
`.trim();
}

function toSafeSlug(raw, fallback = 'bathroom-guide') {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/\.jpe?g$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function stripJpegExif(buffer) {
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return buffer;
  const chunks = [buffer.subarray(0, 2)];
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    const nextOffset = offset + 2 + segmentLength;
    if (marker !== 0xe1) chunks.push(buffer.subarray(offset, nextOffset));
    offset = nextOffset;
  }
  return Buffer.concat(chunks);
}

function findPlaceholderImage() {
  return fs.readdirSync(IMAGES_DIR).find((f) => /^placeholder\.jpe?g$/i.test(f)) || null;
}

function createUniqueImageFromPlaceholder(desiredSlug) {
  const placeholderFile = findPlaceholderImage();
  if (!placeholderFile) throw new Error(`未在 ${IMAGES_DIR} 找到 placeholder.jpg，终止发布。`);

  const candidateSlug = toSafeSlug(desiredSlug);
  let targetFilename = `${candidateSlug}.jpg`;
  let counter = 2;
  const existingFilesLower = new Set(fs.readdirSync(IMAGES_DIR).map((f) => f.toLowerCase()));
  while (existingFilesLower.has(targetFilename.toLowerCase())) {
    targetFilename = `${candidateSlug}-${counter}.jpg`;
    counter++;
  }

  const targetPath = path.join(IMAGES_DIR, targetFilename);
  const cleanBuffer = stripJpegExif(fs.readFileSync(path.join(IMAGES_DIR, placeholderFile)));
  fs.writeFileSync(targetPath, cleanBuffer);
  const now = new Date();
  fs.utimesSync(targetPath, now, now);
  console.log(`[图片占位] ${placeholderFile} -> ${targetFilename}`);
  return targetFilename;
}

function validateGeneratedPayload(parsed) {
  if (!parsed || !parsed.title || !parsed.content) {
    throw new Error('返回内容缺少必要字段 (title / content)');
  }
  const combinedCheck = `${parsed.title}\n${parsed.slug || ''}\n${parsed.content}\n${parsed.coverImage?.prompt || ''}`.toLowerCase();
  const forbidden = [
    'keyword-rich-article-slug',
    'keyword-rich-inline-image-1-slug',
    'lowercase-hyphenated-article-slug',
    'keyword-first article title here',
    'optimized title with core keywords at the very beginning',
    '@assets/images/blog/filenameslug.jpg',
    'inline-slug-one',
  ];
  if (forbidden.some((m) => combinedCheck.includes(m))) {
    throw new Error('检测到提示词模板占位词，拒绝保存坏数据');
  }
  if (String(parsed.content).trim().length < 500) {
    throw new Error('正文长度过短，疑似生成不完整');
  }
}

function repairCorruptedSymbols(text) {
  if (!text) return '';
  return String(text)
    .replace(/(\d+(?:\.\d+)?)\uFFFD+([CF]\b)/g, '$1°$2')
    .replace(/\uFFFD+(\d+(?:\.\d+)?\s*(?:°[CF]|mm|cm|%|bar|PSI))/gi, '±$1')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+C(\d+(?:\.\d+)?)/g, '$1–$2')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+(\d+(?:\.\d+)?)/g, '$1–$2')
    .replace(/([a-zA-Z])\uFFFD+([a-zA-Z])/g, '$1—$2')
    .replace(/\uFFFD+/g, '');
}

function sanitizeMarkdownBody(md) {
  return String(md || '')
    .replace(/\s*\[\d+(?:,\s*\d+)*\]/g, '')
    .replace(/\s*【\d+】/g, '')
    .replace(/^#\s+.*$/m, '')
    .replace(/^####+\s+(.+)$/gm, '**$1**')
    .replace(/\bultimate guide\b/gi, 'complete technical guide')
    .replace(/\bin the world of\b/gi, 'across')
    .replace(/\btoday's\b/gi, 'modern')
    .replace(/\bin conclusion,?\s*/gi, '')
    .replace(/\belevate\b/gi, 'improve')
    .replace(/\btransform\b/gi, 'upgrade')
    .trim();
}

function processAndSanitizePost(parsed) {
  validateGeneratedPayload(parsed);

  const baseSlug = toSafeSlug(parsed.slug || parsed.title, 'bathroom-guide');
  let finalSlug = baseSlug;
  let slugCounter = 2;
  while (fs.existsSync(path.join(NEWS_DIR, `${finalSlug}.md`))) {
    finalSlug = `${baseSlug}-${slugCounter}`;
    slugCounter++;
  }

  const coverFilename = createUniqueImageFromPlaceholder(finalSlug);
  const coverAlt = repairCorruptedSymbols((parsed.coverImage?.alt || parsed.title).trim());
  const coverPrompt = repairCorruptedSymbols(
    (
      parsed.coverImage?.prompt ||
      `Photorealistic 16:9 luxury bathroom interior photograph illustrating ${parsed.title}, subtle ${BRAND_AUTHOR} branding, architectural lighting`
    ).trim()
  );

  let safeContent = sanitizeMarkdownBody(parsed.content);
  const coverEscape = coverFilename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  safeContent = safeContent.replace(new RegExp(`!\\[[^\\]]*\\]\\([^)]*${coverEscape}[^)]*\\)\\s*`, 'gi'), '').trim();

  const rawInlineList = Array.isArray(parsed.inlineImages) ? parsed.inlineImages : [];
  const processedInlineImages = [];

  for (let i = 0; i < rawInlineList.length; i++) {
    const item = rawInlineList[i];
    const safeItemSlug = toSafeSlug(item.filenameSlug || `${finalSlug}-detail-${i + 1}`, `${finalSlug}-detail-${i + 1}`);
    const actualFilename = createUniqueImageFromPlaceholder(safeItemSlug);
    const altText = repairCorruptedSymbols((item.alt || `${parsed.title} - Detail ${i + 1}`).trim());
    const promptText = repairCorruptedSymbols(
      (
        item.prompt ||
        `Photorealistic 16:9 close-up architectural photograph showing ${altText}, subtle ${BRAND_AUTHOR} sanitary ware craftsmanship`
      ).trim()
    );
    const markdownTag = `![${altText}](@assets/images/blog/${actualFilename})`;

    const rawSlugEscape = safeItemSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingTagRegex = new RegExp(`!\\[([^\\]]*)\\]\\([^)]*${rawSlugEscape}(?:-\\d+)?\\.jpe?g\\)`, 'i');

    if (existingTagRegex.test(safeContent)) {
      safeContent = safeContent.replace(existingTagRegex, markdownTag);
    } else {
      const h2Matches = [...safeContent.matchAll(/^##\s+.+$/gm)];
      if (h2Matches.length > i) {
        const insertStart = h2Matches[i].index + h2Matches[i][0].length;
        const nextParagraphEnd = safeContent.indexOf('\n\n', insertStart + 2);
        safeContent =
          nextParagraphEnd !== -1
            ? safeContent.slice(0, nextParagraphEnd) + `\n\n${markdownTag}` + safeContent.slice(nextParagraphEnd)
            : `${safeContent}\n\n${markdownTag}`;
      } else {
        safeContent += `\n\n${markdownTag}`;
      }
    }

    processedInlineImages.push({ index: i + 1, filename: actualFilename, alt: altText, prompt: promptText, markdownTag });
  }

  safeContent = safeContent.replace(/!\[[^\]]*\]\(@assets\/images\/blog\/filenameslug(?:-detail-\d+)?\.jpe?g\)\s*/gi, '');

  return {
    title: repairCorruptedSymbols(parsed.title.trim()),
    slug: finalSlug,
    description: repairCorruptedSymbols((parsed.description || parsed.title).trim()),
    coverImage: { filename: coverFilename, alt: coverAlt, prompt: coverPrompt },
    inlineImages: processedInlineImages,
    content: repairCorruptedSymbols(safeContent),
  };
}

function pushToGitHub(slug) {
  try {
    console.log('[Git] 正在提交并推送到 GitHub...');
    execSync('git add .', { stdio: 'inherit' });
    const status = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
    if (status) execSync(`git commit -m "chore(blog): auto publish ${slug}"`, { stdio: 'inherit' });
    execSync('git pull --rebase', { stdio: 'inherit' });
    execSync('git push', { stdio: 'inherit' });
    console.log('[Git] 推送成功！');
  } catch (err) {
    console.error('[Git] 自动推送失败，可稍后手动推送：', err.message);
  }
}

async function main() {
  syncImageCaseSensitivity();
  let titlesList = fs.existsSync(TITLES_PATH) ? JSON.parse(fs.readFileSync(TITLES_PATH, 'utf-8')) : [];
  let targetIndex = titlesList.findIndex(isTaskPending);

  if (targetIndex === -1) {
    console.log('所有 titles.json 任务均已发布完成，本次跳过。');
    return;
  }

  const currentItem = titlesList[targetIndex];
  const seedTitle = (currentItem.title || currentItem.topicHint || currentItem.topic || '').trim();
  console.log(`[准备生成] ${SITE_DOMAIN} | 目标标题: ${seedTitle || '自动选题'}`);

  const existingTitles = titlesList.filter((i) => !isTaskPending(i) && i.title).map((i) => i.title.trim());
  const prompt = buildBlogPrompt(seedTitle, existingTitles);

  let parsed = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      console.log(`[网页版 Gemini] 第 ${attempt}/2 次尝试...`);
      const rawResponse = await requestGeminiWeb(prompt, '[[BODY]]');
      const obj = parseArticleResponse(rawResponse);
      validateGeneratedPayload(obj);
      parsed = obj;
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
      parsed = null;
      if (err.code === 'PREFLIGHT_FAILED' || err.code === 'QUOTA_LIMIT') {
        throw err;
      }
    }
  }
  if (!parsed) throw new Error('网页版 Gemini 生成或解析失败，终止发布。');

  const actualUsedModel = 'gemini-web-account';
  const post = processAndSanitizePost(parsed);
  const isoNow = new Date().toISOString();

  const frontmatter = [
    '---',
    `title: ${JSON.stringify(post.title)}`,
    `description: ${JSON.stringify(post.description)}`,
    `author: ${JSON.stringify(BRAND_AUTHOR)}`,
    `date: ${isoNow}`,
    `image: "@assets/images/blog/${post.coverImage.filename}"`,
    `imageAlt: ${JSON.stringify(post.coverImage.alt)}`,
    'isFeatured: false',
    '---',
    '',
    post.content,
    '',
  ].join('\n');

  const mdOutputPath = path.join(NEWS_DIR, `${post.slug}.md`);
  fs.writeFileSync(mdOutputPath, frontmatter, 'utf-8');
  syncImageCaseSensitivity();
  console.log(`[博文已保存] ${mdOutputPath}`);

  const inlineSection =
    post.inlineImages.length > 0
      ? post.inlineImages
          .map((img) =>
            [
              `### 正文配图 ${img.index}：\`${img.filename}\``,
              `- **保存路径**: \`src/assets/images/blog/${img.filename}\``,
              `- **正文嵌入代码**: \`${img.markdownTag}\``,
              `- **英文生图提示词 (16:9)**:`,
              '```text',
              img.prompt,
              '```',
            ].join('\n')
          )
          .join('\n\n')
      : '_本次未额外生成正文配图_';

  const promptLogEntry = [
    '',
    `## ${post.title}`,
    `- **发布时间**: ${isoNow}`,
    `- **生成模型**: \`${actualUsedModel}\``,
    `- **文章 Slug**: \`${post.slug}\``,
    `- **图片总计**: 1 张封面图 + ${post.inlineImages.length} 张正文配图（16:9）`,
    '',
    `### 封面图：\`${post.coverImage.filename}\``,
    `- **保存路径**: \`src/assets/images/blog/${post.coverImage.filename}\``,
    `- **英文生图提示词 (16:9)**:`,
    '```text',
    post.coverImage.prompt,
    '```',
    '',
    inlineSection,
    '',
    '---',
  ].join('\n');

  fs.appendFileSync(IMAGE_PROMPTS_PATH, promptLogEntry, 'utf-8');

  titlesList[targetIndex] = {
    title: post.title,
    slug: post.slug,
    published: true,
    model: actualUsedModel,
  };
  fs.writeFileSync(TITLES_PATH, JSON.stringify(titlesList, null, 2) + '\n', 'utf-8');
  console.log('[队列已更新] scripts/titles.json 已标记 published: true');

  if (AUTO_GIT_PUSH) pushToGitHub(post.slug);
}

main().catch((err) => {
  console.error('自动发布执行失败:', err);
  process.exit(1);
});
