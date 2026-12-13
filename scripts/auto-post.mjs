import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';

const SITE_DOMAIN = 'www.chinabathtub.com';
const BRAND_AUTHOR = 'XC Bath';
const AUTO_GIT_PUSH = true;
const GEMINI_PROFILE_DIR = 'D:\\gemini-auto-polish\\gemini-profile';
const GEMINI_URL = 'https://gemini.google.com/app';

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

async function ensureDedicatedChrome() {
  const endpoint = 'http://127.0.0.1:9222';
  try {
    const res = await fetch(`${endpoint}/json/version`);
    if (res.ok) return endpoint;
  } catch (_) {}

  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  fs.mkdirSync(GEMINI_PROFILE_DIR, { recursive: true });
  const child = spawn(
    chromePath,
    [
      '--remote-debugging-port=9222',
      `--user-data-dir=${GEMINI_PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      GEMINI_URL,
    ],
    { detached: true, stdio: 'ignore' }
  );
  child.unref();

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const res = await fetch(`${endpoint}/json/version`);
      if (res.ok) return endpoint;
    } catch (_) {}
  }
  throw new Error('启动独立 Chrome 调试端口 9222 失败，请检查 Chrome 安装路径。');
}

function readClipboardText() {
  try {
    return execSync(
      'powershell -NoProfile -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw"',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
  } catch (_) {
    return '';
  }
}

async function requestGeminiWeb(prompt, requiredMarker = '"content"') {
  const endpoint = await ensureDedicatedChrome();
  const browser = await chromium.connectOverCDP(endpoint);
  let page = null;

  try {
    const context = browser.contexts()[0];
    page = await context.newPage();
    await page.goto(GEMINI_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);

    if (page.url().includes('accounts.google.com')) {
      console.log('请在独立 Chrome 窗口中完成 Google 登录（最多等待 180 秒）...');
      await page.waitForURL((url) => !url.toString().includes('accounts.google.com'), { timeout: 180000 });
      await page.waitForTimeout(4000);
    }

    const selectors = ['div[contenteditable="true"]', '[role="textbox"]', 'rich-textarea div[contenteditable="true"]', 'textarea'];
    let inputBox = null;
    for (let round = 0; round < 8 && !inputBox; round++) {
      for (const sel of selectors) {
        const loc = page.locator(sel).last();
        if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
          inputBox = loc;
          break;
        }
      }
      if (!inputBox) await page.waitForTimeout(2000);
    }
    if (!inputBox) throw new Error('未找到网页版 Gemini 输入框。');

    await inputBox.click();
    await inputBox.fill(prompt).catch(async () => {
      await page.keyboard.insertText(prompt);
    });
    await page.waitForTimeout(600);

    const sendBtn = page.locator('button[aria-label*="Send"], button[aria-label*="发送"], button[aria-label*="Submit"]').last();
    if ((await sendBtn.count()) > 0 && (await sendBtn.isEnabled().catch(() => false))) {
      await sendBtn.click();
    } else {
      await page.keyboard.press('Enter');
    }

    console.log('[网页版 Gemini] 提示词已发送，等待生成（约 30~120 秒）...');
    await page.waitForTimeout(15000);

    const startTime = Date.now();
    let lastCodeText = '';
    let stableRounds = 0;

    while (Date.now() - startTime < 240000) {
      await page.waitForTimeout(3000);
      let currentCodeText = '';
      const codeCount = await page.locator('pre code, code').count();
      if (codeCount > 0) {
        currentCodeText = (await page.locator('pre code, code').nth(codeCount - 1).innerText().catch(() => '')).trim();
      }
      if (!currentCodeText) {
        const bodyText = (await page.locator('body').innerText().catch(() => '')).trim();
        if (bodyText.includes(requiredMarker)) currentCodeText = bodyText;
      }
      if (currentCodeText.length > 300 && currentCodeText === lastCodeText) {
        stableRounds += 1;
        if (stableRounds >= 3) break;
      } else {
        lastCodeText = currentCodeText;
        stableRounds = 0;
      }
    }

    const copyBtn = page.locator('button[aria-label*="Copy"], button[aria-label*="复制"]').last();
    if ((await copyBtn.count()) > 0 && (await copyBtn.isVisible().catch(() => false))) {
      await copyBtn.click().catch(() => {});
      await page.waitForTimeout(500);
      const clipText = readClipboardText();
      if (clipText && clipText.includes(requiredMarker)) {
        console.log('[网页版 Gemini] 已通过复制按钮获取完整 JSON！');
        return clipText;
      }
    }

    if (lastCodeText && lastCodeText.includes(requiredMarker)) {
      console.log('[网页版 Gemini] 已从页面代码块获取完整 JSON！');
      return lastCodeText;
    }

    throw new Error('未能从网页版 Gemini 提取到有效 JSON。');
  } finally {
    if (page) await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

function buildBlogPrompt(seedTitle, existingTitles) {
  const existingList = existingTitles.length > 0 ? existingTitles.slice(-30).join(' | ') : 'None yet';
  const topicInstruction =
    seedTitle && seedTitle.trim() !== ''
      ? `Target Topic / Seed Title: "${seedTitle.trim()}". Optimize this title so that the core search keywords appear at the VERY BEGINNING of the title.`
      : `No seed title was provided. Select a high-intent commercial-informational topic related to modern bathtubs, freestanding tubs, solid surface basins, LED bathroom vanities, or luxury sanitary ware for ${SITE_DOMAIN}. Avoid duplicating existing titles: [${existingList}]. Place core keywords at the VERY BEGINNING of the title.`;

  return `
Write an authoritative, publication-ready English blog post of approximately 1,500 words for the sanitary ware website ${SITE_DOMAIN} (Author: ${BRAND_AUTHOR}).

${topicInstruction}

STRICT WRITING, GEO & FORMATTING RULES:
1. GEO (Generative Engine Optimization): Structure the article with "conclusion-first" direct answers right beneath headings, clear verifiable engineering/material facts, and parameterized Markdown comparison tables.
2. Outline & Internal Planning: Plan a thorough outline internally before writing, DO NOT include the outline in the final output.
3. Zero Citations: Strictly NO citation markers anywhere in the text (no [1], [2], footnotes, "(Source: ...)", or reference section).
4. Heading Hierarchy & Length:
   - Do NOT include an H1 (#) title in the markdown body.
   - Use ONLY H2 (##) and H3 (###) headings. NEVER use H4 (####) or deeper.
   - Keep every H3 (###) heading concise (strictly under 45 characters) so it never wraps onto two lines.
5. Tone, Style & Banned Phrases:
   - Write naturally with high information density like a seasoned bathroom architectural consultant.
   - STRICTLY FORBIDDEN words/phrases: "ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion", "delve", "tapestry", "game-changer", "testament".
   - Do NOT include mathematical formulas or raw code blocks in the article body.
6. Multi-Image Generation Prompts & Sequential Inline Embedding:
   - Decide on 2 to 4 inline body images PLUS 1 dedicated cover image.
   - Every image prompt MUST specify a 16:9 aspect ratio and naturally incorporate subtle branding reading "${BRAND_AUTHOR}" or "ChinaBathtub".
   - Give each inline image a descriptive, keyword-rich lowercase filename slug (NEVER use "new-01" or "image-1").
   - Embed inline images sequentially inside "content" strictly as:
     ![Descriptive Alt Text](@assets/images/blog/keyword-filename-slug.jpg)
   - NEVER embed the cover image inside "content".
7. Title & Slug Optimization: Core keywords at the VERY BEGINNING of the title; clean lowercase hyphen-separated URL slug.

CRITICAL OUTPUT RULE:
Output ONLY a single valid JSON code block (\`\`\`json ... \`\`\`) with NO extra text before or after:
{
  "title": "Optimized title with core keywords at the very beginning",
  "slug": "keyword-rich-article-slug",
  "description": "Compelling 145-160 character SEO meta description",
  "coverImage": {
    "alt": "Clear descriptive alt text matching the optimized title",
    "prompt": "Detailed English 16:9 cover image prompt including XC Bath or ChinaBathtub branding"
  },
  "inlineImages": [
    {
      "filenameSlug": "keyword-rich-inline-image-1-slug",
      "alt": "Descriptive alt text for inline image 1",
      "prompt": "Detailed English 16:9 image prompt for inline image 1 including XC Bath or ChinaBathtub branding"
    }
  ],
  "content": "Full ~1500-word Markdown body with ## and short ### headings, Markdown tables, sequential inline images, and NO cover image"
}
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

function extractJsonObject(rawText) {
  let cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  return JSON.parse(cleaned);
}

function validateGeneratedPayload(parsed) {
  if (!parsed || !parsed.title || !parsed.slug || !parsed.content) {
    throw new Error('JSON 缺少必要字段 (title / slug / content)');
  }
  const combinedCheck = `${parsed.title}\n${parsed.slug}\n${parsed.content}\n${parsed.coverImage?.prompt || ''}`.toLowerCase();
  const forbidden = [
    'keyword-rich-article-slug',
    'keyword-rich-inline-image-1-slug',
    'optimized title with core keywords at the very beginning',
    '@assets/images/blog/filenameslug.jpg',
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

function processAndSanitizePost(rawJsonText) {
  const parsed = extractJsonObject(rawJsonText);
  validateGeneratedPayload(parsed);

  let finalSlug = toSafeSlug(parsed.slug);
  let slugCounter = 2;
  while (fs.existsSync(path.join(NEWS_DIR, `${finalSlug}.md`))) {
    finalSlug = `${toSafeSlug(parsed.slug)}-${slugCounter}`;
    slugCounter++;
  }

  const coverFilename = createUniqueImageFromPlaceholder(finalSlug);
  const coverAlt = repairCorruptedSymbols((parsed.coverImage?.alt || parsed.imageAlt || parsed.title).trim());
  const coverPrompt = repairCorruptedSymbols((parsed.coverImage?.prompt || parsed.imagePrompt || '').trim());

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
    const promptText = repairCorruptedSymbols((item.prompt || '').trim());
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

  let rawResponse = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      console.log(`[网页版 Gemini] 第 ${attempt}/2 次尝试...`);
      rawResponse = await requestGeminiWeb(prompt, '"content"');
      validateGeneratedPayload(extractJsonObject(rawResponse));
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
      rawResponse = null;
    }
  }
  if (!rawResponse) throw new Error('网页版 Gemini 生成或解析 JSON 失败，终止发布。');

  const actualUsedModel = 'gemini-web-account';
  const post = processAndSanitizePost(rawResponse);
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
