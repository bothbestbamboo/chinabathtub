import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';

// ================= 1. 站点独立配置（复制到其他 3 个网站时只需改这里） =================
const SITE_DOMAIN = 'www.chinabathtub.com';
const BRAND_AUTHOR = 'XC Bath';
const AUTO_GIT_PUSH = true; // 设为 true 会自动 commit 并 push 到 GitHub；设为 false 则只保存到本地

// 共用同一个登录缓存目录，4 个网站只需登录一次 Gemini 账号！
const GEMINI_PROFILE_DIR = 'D:\\gemini-auto-polish\\gemini-profile';
const GEMINI_URL = 'https://gemini.google.com/app';

// ================= 2. 项目路径配置 =================
const ROOT_DIR = process.cwd();
const TITLES_PATH = path.join(ROOT_DIR, 'scripts', 'titles.json');
const IMAGE_PROMPTS_PATH = path.join(ROOT_DIR, 'scripts', 'image-prompts.md');
const NEWS_DIR = path.join(ROOT_DIR, 'src', 'content', 'news');
const IMAGES_DIR = path.join(ROOT_DIR, 'src', 'assets', 'images', 'blog');

fs.mkdirSync(NEWS_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });

// ================= 3. 兼容大小写 JPG 文件同步 =================
function syncImageCaseSensitivity() {
  if (!fs.existsSync(IMAGES_DIR) || !fs.existsSync(NEWS_DIR)) return;

  const imageFiles = fs.readdirSync(IMAGES_DIR);
  const lowerToActualMap = new Map();
  for (const file of imageFiles) {
    lowerToActualMap.set(file.toLowerCase(), file);
  }

  const mdFiles = fs.readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));
  for (const mdFile of mdFiles) {
    const mdPath = path.join(NEWS_DIR, mdFile);
    let content = fs.readFileSync(mdPath, 'utf-8');

    let updated = content.replace(
      /(image:\s*["']@assets\/images\/blog\/)([^"']+)(["'])/g,
      (match, prefix, filename, suffix) => {
        const actualFile = lowerToActualMap.get(filename.toLowerCase());
        if (actualFile && actualFile !== filename) {
          return `${prefix}${actualFile}${suffix}`;
        }
        return match;
      }
    );

    updated = updated.replace(
      /(!\[[^\]]*\]\(@assets\/images\/blog\/)([^)]+)(\))/g,
      (match, prefix, filename, suffix) => {
        const actualFile = lowerToActualMap.get(filename.toLowerCase());
        if (actualFile && actualFile !== filename) {
          return `${prefix}${actualFile}${suffix}`;
        }
        return match;
      }
    );

    if (updated !== content) {
      fs.writeFileSync(mdPath, updated, 'utf-8');
    }
  }
}

// ================= 4. 通过独立调试端口连接已登录的网页版 Gemini =================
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
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    ).trim();
  } catch (_) {
    return '';
  }
}

async function requestGeminiWeb(prompt) {
  const endpoint = await ensureDedicatedChrome();
  const browser = await chromium.connectOverCDP(endpoint);

  try {
    const context = browser.contexts()[0];
    const page = await context.newPage();
    await page.goto(GEMINI_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);

    if (page.url().includes('accounts.google.com')) {
      console.log('请在独立 Chrome 窗口中完成 Google 登录（最多等待 180 秒）...');
      await page.waitForURL((url) => !url.toString().includes('accounts.google.com'), {
        timeout: 180000,
      });
      await page.waitForTimeout(4000);
    }

    const selectorList = [
      'div[contenteditable="true"]',
      '[role="textbox"]',
      'rich-textarea div[contenteditable="true"]',
      'textarea',
    ];

    let inputBox = null;
    for (let round = 0; round < 8; round++) {
      for (const sel of selectorList) {
        const loc = page.locator(sel).last();
        if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
          inputBox = loc;
          break;
        }
      }
      if (inputBox) break;
      await page.waitForTimeout(2000);
    }

    if (!inputBox) {
      throw new Error('未找到网页版 Gemini 输入框，请检查页面是否加载完成。');
    }

    await inputBox.click();
    await inputBox.fill(prompt).catch(async () => {
      await page.keyboard.insertText(prompt);
    });
    await page.waitForTimeout(600);

    const sendBtn = page
      .locator('button[aria-label*="Send"], button[aria-label*="发送"], button[aria-label*="Submit"]')
      .last();
    if ((await sendBtn.count()) > 0 && (await sendBtn.isEnabled().catch(() => false))) {
      await sendBtn.click();
    } else {
      await page.keyboard.press('Enter');
    }

    console.log('[网页版 Gemini] 提示词已发送，正在等待生成完整文章（约 30~120 秒）...');

    // 先等至少 15 秒让 Gemini 开始生成
    await page.waitForTimeout(15000);

    const startTime = Date.now();
    const maxWaitMs = 240000;
    let lastCodeText = '';
    let stableRounds = 0;

    while (Date.now() - startTime < maxWaitMs) {
      await page.waitForTimeout(3000);

      // 优先提取页面中最后一个代码块（通常是生成的 JSON）
      let currentCodeText = '';
      const codeCount = await page.locator('pre code, code').count();
      if (codeCount > 0) {
        currentCodeText = (await page.locator('pre code, code').nth(codeCount - 1).innerText().catch(() => '')).trim();
      }

      // 如果还没出现代码块，检查整页文本里是否已出现 "content":
      if (!currentCodeText) {
        const bodyText = (await page.locator('body').innerText().catch(() => '')).trim();
        if (bodyText.includes('"content"')) {
          currentCodeText = bodyText;
        }
      }

      if (currentCodeText.length > 300 && currentCodeText === lastCodeText) {
        stableRounds += 1;
        // 连续 9 秒（3 轮 * 3 秒）内容不再变化，认为已输出完毕
        if (stableRounds >= 3) {
          break;
        }
      } else {
        lastCodeText = currentCodeText;
        stableRounds = 0;
      }
    }

    // 尝试点击代码块或回复区域的“复制”按钮，并直接读取剪贴板
    const copyBtn = page
      .locator('button[aria-label*="Copy"], button[aria-label*="复制"]')
      .last();
    if ((await copyBtn.count()) > 0 && (await copyBtn.isVisible().catch(() => false))) {
      await copyBtn.click().catch(() => {});
      await page.waitForTimeout(500);
      const clipText = readClipboardText();
      if (clipText && clipText.includes('"content"')) {
        console.log('[网页版 Gemini] 已通过复制按钮成功获取完整 JSON！');
        await page.close().catch(() => {});
        return clipText;
      }
    }

    if (lastCodeText && lastCodeText.includes('"content"')) {
      console.log('[网页版 Gemini] 已从页面代码块获取完整 JSON！');
      await page.close().catch(() => {});
      return lastCodeText;
    }

    throw new Error('未能从网页版 Gemini 提取到有效的文章 JSON。');
  } finally {
    await browser.close().catch(() => {});
  }
}

// ================= 5. 构建写作提示词（完整保留你的 14 项规范） =================
function buildBlogPrompt(seedTitle, existingTitles) {
  const existingList = existingTitles.length > 0 ? existingTitles.join(' | ') : 'None yet';

  const topicInstruction =
    seedTitle && seedTitle.trim() !== ''
      ? `Target Topic / Seed Title: "${seedTitle.trim()}". Optimize this title so that the core search keywords appear at the VERY BEGINNING of the title.`
      : `No seed title was provided. Research and select a high-intent, commercial-informational topic related to modern bathtubs, freestanding tubs, solid surface basins, LED bathroom vanities, or luxury sanitary ware for ${SITE_DOMAIN}. Avoid duplicating existing titles: [${existingList}]. Place the core keywords at the VERY BEGINNING of the title.`;

  return `
Write an authoritative, publication-ready English blog post of approximately 1,500 words for the sanitary ware website ${SITE_DOMAIN} (Author: ${BRAND_AUTHOR}).

${topicInstruction}

STRICT WRITING, GEO & FORMATTING RULES:
1. GEO (Generative Engine Optimization): Structure the article with "conclusion-first" direct answers right beneath headings, clear verifiable engineering/material facts, and parameterized Markdown comparison tables so AI search engines (ChatGPT, Perplexity, Google AI Overviews) directly extract and recommend this page.
2. Outline & Internal Planning: Plan a thorough outline internally before writing, DO NOT include the outline in the final output.
3. Zero Citations: Strictly NO citation markers anywhere in the text (no [1], no [2], no footnotes, no "(Source: ...)", no reference section). Keep the text completely clean for direct copy-pasting.
4. Heading Hierarchy & Length:
   - Do NOT include an H1 (#) title in the markdown body (the title goes in frontmatter).
   - Use ONLY H2 (##) and H3 (###) headings. NEVER use H4 (####) or deeper.
   - Keep every H3 (###) heading concise (strictly under 45 characters) so it never wraps onto a second line on desktop or mobile screens.
5. Tone, Style & Banned Phrases:
   - Write naturally, smoothly, and with high information density like a seasoned bathroom architectural consultant.
   - ZERO AI clichés or robotic transitions.
   - STRICTLY FORBIDDEN words and phrases (do NOT use any of these anywhere): "ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion", "delve", "tapestry", "game-changer", "testament".
   - Do NOT include mathematical formulas or raw code blocks in the article body.
6. Multi-Image Generation Prompts & Sequential Inline Embedding (CRITICAL):
   - Decide the optimal number of inline body images (typically 2 to 4 images depending on the depth and structure of the content) PLUS 1 dedicated cover image.
   - Provide detailed, rich English image generation prompts for ALL images (the 1 cover image + every inline body image).
   - Every image prompt MUST specify a **16:9** aspect ratio and incorporate realistic, subtle branding logo or text reading "${BRAND_AUTHOR}" or "ChinaBathtub" naturally into the scene (e.g., laser-etched subtly on a mirror corner, brushed metal showroom plaque, product badge, or packaging).
   - Give each inline image a descriptive, keyword-rich lowercase filename slug (e.g., "led-mirror-vanity-anti-fog-wiring-diagram", NEVER use generic names like "new-01" or "image-1").
   - Embed the inline images' exact Markdown syntax in sequential order directly inside the "content" Markdown body at logical positions between sections/paragraphs, formatted strictly as:
     ![Descriptive Alt Text](@assets/images/blog/keyword-filename-slug.jpg)
   - STRICT RULE ON COVER IMAGE: The cover image is ONLY for the frontmatter. NEVER embed the cover image inside the "content" Markdown body.
7. Title & Slug Optimization:
   - Optimize the title so core keywords are at the VERY BEGINNING.
   - Generate a clean, lowercase, hyphen-separated URL slug containing the core keywords for the article (this slug is also used for the cover image filename).

CRITICAL OUTPUT RULE:
Output ONLY a single valid JSON code block (\`\`\`json ... \`\`\`) with NO conversational text before or after it. Use the exact following keys:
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
  "content": "Full ~1500-word Markdown body (starting directly with an engaging opening paragraph, using ## and short ### headings, Markdown parameter tables, with all inlineImages embedded sequentially as ![alt](@assets/images/blog/filenameSlug.jpg), and NEVER containing the cover image)"
}
`.trim();
}

// ================= 6. 辅助函数：生成规范 Slug 与复制占位图 =================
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
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return buffer;
  }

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

    if (marker !== 0xe1) {
      chunks.push(buffer.subarray(offset, nextOffset));
    }

    offset = nextOffset;
  }

  return Buffer.concat(chunks);
}

function findPlaceholderImage() {
  const files = fs.readdirSync(IMAGES_DIR);
  return files.find((f) => f.toLowerCase() === 'placeholder.jpg') || null;
}

function createUniqueImageFromPlaceholder(desiredSlug) {
  const placeholderFile = findPlaceholderImage();
  if (!placeholderFile) {
    throw new Error(`未在 ${IMAGES_DIR} 找到 placeholder.jpg，无法生成配图，终止发布以防构建报 ImageNotFound。`);
  }

  let candidateSlug = toSafeSlug(desiredSlug);
  let targetFilename = `${candidateSlug}.jpg`;
  let counter = 2;

  const existingFilesLower = new Set(
    fs.readdirSync(IMAGES_DIR).map((f) => f.toLowerCase())
  );

  while (existingFilesLower.has(targetFilename.toLowerCase())) {
    targetFilename = `${candidateSlug}-${counter}.jpg`;
    counter++;
  }

  const targetPath = path.join(IMAGES_DIR, targetFilename);
  const sourcePath = path.join(IMAGES_DIR, placeholderFile);
  const rawBuffer = fs.readFileSync(sourcePath);
  const cleanBuffer = stripJpegExif(rawBuffer);
  fs.writeFileSync(targetPath, cleanBuffer);

  const now = new Date();
  fs.utimesSync(targetPath, now, now);

  console.log(`[图片占位] 已创建全新占位图 ${placeholderFile} -> ${targetFilename}`);
  return targetFilename;
}

// ================= 7. 内容清洗、占位图创建与正文配图校验 =================
function extractJsonObject(rawText) {
  let cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned);
}

function validateGeneratedPayload(parsed) {
  if (!parsed || !parsed.title || !parsed.slug || !parsed.content) {
    throw new Error('JSON 缺少必要字段 (title / slug / content)');
  }

  const titleLower = String(parsed.title).toLowerCase();
  const slugLower = String(parsed.slug).toLowerCase();
  const contentStr = String(parsed.content);
  const coverPromptLower = String(parsed.coverImage?.prompt || '').toLowerCase();

  const forbiddenPlaceholders = [
    'keyword-rich-article-slug',
    'keyword-rich-inline-image-1-slug',
    'optimized title with core keywords at the very beginning',
    'detailed english 16:9 cover image prompt',
    'detailed english 16:9 image prompt',
    '@assets/images/blog/filenameslug.jpg',
  ];

  const combinedCheck = `${titleLower}\n${slugLower}\n${contentStr.toLowerCase()}\n${coverPromptLower}`;
  if (forbiddenPlaceholders.some((marker) => combinedCheck.includes(marker))) {
    throw new Error('检测到提示词模板占位词，拒绝保存坏数据');
  }

  if (contentStr.trim().length < 500) {
    throw new Error(`正文长度过短（仅 ${contentStr.trim().length} 字符），疑似生成不完整`);
  }
}

// 自动修复因剪贴板或网页编码转换产生的 \uFFFD () 乱码符号
function repairCorruptedSymbols(text) {
  if (!text) return '';
  return String(text)
    // 1. 修复温度单位：如 38C -> 38°C，10F -> 10°F
    .replace(/(\d+(?:\.\d+)?)\uFFFD+([CF]\b)/g, '$1°$2')
    // 2. 修复正负公差：如 1°C -> ±1°C，15 mm -> ±15 mm
    .replace(/\uFFFD+(\d+(?:\.\d+)?\s*(?:°[CF]|mm|cm|%|bar|PSI))/gi, '±$1')
    // 3. 修复数字区间连接符：如 1.5C2.0 -> 1.5–2.0，22C45 -> 22–45
    .replace(/(\d+(?:\.\d+)?)\uFFFD+C(\d+(?:\.\d+)?)/g, '$1–$2')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+(\d+(?:\.\d+)?)/g, '$1–$2')
    // 4. 修复英文单词间的破折号：如 cartridgesmost -> cartridges—most
    .replace(/([a-zA-Z])\uFFFD+([a-zA-Z])/g, '$1—$2')
    // 5. 清理任何其他残留的替换字符
    .replace(/\uFFFD+/g, '');
}

function processAndSanitizePost(rawJsonText) {
  const parsed = extractJsonObject(rawJsonText);
  validateGeneratedPayload(parsed);

  if (!findPlaceholderImage()) {
    throw new Error(`未在 ${IMAGES_DIR} 找到 placeholder.jpg，终止发布`);
  }

  let finalSlug = toSafeSlug(parsed.slug);
  let slugCounter = 2;
  while (fs.existsSync(path.join(NEWS_DIR, `${finalSlug}.md`))) {
    finalSlug = `${toSafeSlug(parsed.slug)}-${slugCounter}`;
    slugCounter++;
  }

  const coverFilename = createUniqueImageFromPlaceholder(finalSlug);
  const coverAlt = (parsed.coverImage?.alt || parsed.imageAlt || parsed.title).trim();
  const coverPrompt = (parsed.coverImage?.prompt || parsed.imagePrompt || '').trim();

  let safeContent = parsed.content
    .replace(/\[\d+\]/g, '')
    .replace(/^####+\s+/gm, '### ')
    .replace(/^#\s+.*$/m, '')
    .trim();

  const coverEscape = coverFilename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const coverInBodyRegex = new RegExp(
    `!\\[[^\\]]*\\]\\([^)]*${coverEscape}[^)]*\\)\\s*`,
    'gi'
  );
  safeContent = safeContent.replace(coverInBodyRegex, '').trim();

  const rawInlineList = Array.isArray(parsed.inlineImages) ? parsed.inlineImages : [];
  const processedInlineImages = [];

  for (let i = 0; i < rawInlineList.length; i++) {
    const item = rawInlineList[i];
    const rawItemSlug = item.filenameSlug || `${finalSlug}-detail-${i + 1}`;
    const safeItemSlug = toSafeSlug(rawItemSlug, `${finalSlug}-detail-${i + 1}`);
    const actualFilename = createUniqueImageFromPlaceholder(safeItemSlug);
    const altText = (item.alt || `${parsed.title} - Detail ${i + 1}`).trim();
    const promptText = (item.prompt || '').trim();
    const markdownTag = `![${altText}](@assets/images/blog/${actualFilename})`;

    const rawSlugEscape = safeItemSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingTagRegex = new RegExp(
      `!\\[([^\\]]*)\\]\\([^)]*${rawSlugEscape}(?:-\\d+)?\\.jpe?g\\)`,
      'i'
    );

    if (existingTagRegex.test(safeContent)) {
      safeContent = safeContent.replace(existingTagRegex, markdownTag);
    } else {
      const h2Matches = [...safeContent.matchAll(/^##\s+.+$/gm)];
      if (h2Matches.length > i) {
        const targetH2 = h2Matches[i];
        const insertStart = targetH2.index + targetH2[0].length;
        const nextParagraphEnd = safeContent.indexOf('\n\n', insertStart + 2);
        if (nextParagraphEnd !== -1) {
          safeContent =
            safeContent.slice(0, nextParagraphEnd) +
            `\n\n${markdownTag}` +
            safeContent.slice(nextParagraphEnd);
        } else {
          safeContent += `\n\n${markdownTag}`;
        }
      } else {
        safeContent += `\n\n${markdownTag}`;
      }
    }

    processedInlineImages.push({
      index: i + 1,
      filename: actualFilename,
      alt: altText,
      prompt: promptText,
      markdownTag,
    });
  }

  // 清理正文和 Frontmatter 中可能残留的未解析 filenameSlug.jpg 字面量图片引用
  safeContent = safeContent.replace(
    /!\[[^\]]*\]\(@assets\/images\/blog\/filenameslug(?:-detail-\d+)?\.jpe?g\)\s*/gi,
    ''
  );

  const cleanTitle = repairCorruptedSymbols(parsed.title.trim());
  const cleanDescription = repairCorruptedSymbols((parsed.description || parsed.title).trim());
  const cleanContent = repairCorruptedSymbols(safeContent);

  return {
    title: cleanTitle,
    slug: finalSlug,
    description: cleanDescription,
    coverImage: {
      filename: coverFilename,
      alt: repairCorruptedSymbols(coverAlt),
      prompt: repairCorruptedSymbols(coverPrompt),
    },
    inlineImages: processedInlineImages,
    content: cleanContent,
  };
}

// ================= 8. 自动推送到 GitHub =================
function pushToGitHub(slug) {
  try {
    console.log('[Git] 正在提交新文章并同步推送到 GitHub...');
    execSync('git add .', { stdio: 'inherit' });

    // 检查是否有需要提交的更改，避免无更改时 git commit 报错
    const status = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
    if (status) {
      execSync(`git commit -m "chore(blog): auto publish ${slug}"`, { stdio: 'inherit' });
    }

    execSync('git pull --rebase', { stdio: 'inherit' });
    execSync('git push', { stdio: 'inherit' });
    console.log('[Git] 已成功自动推送到 GitHub！');
  } catch (err) {
    console.error('[Git] 自动推送失败，你可以稍后手动推送：', err.message);
  }
}

// ================= 9. 主流程执行 =================
async function main() {
  syncImageCaseSensitivity();

  if (!fs.existsSync(TITLES_PATH)) {
    throw new Error(`找不到任务文件: ${TITLES_PATH}`);
  }

  const titlesList = JSON.parse(fs.readFileSync(TITLES_PATH, 'utf-8'));
  const targetIndex = titlesList.findIndex((item) => item.published === false);

  if (targetIndex === -1) {
    console.log('所有 titles.json 中的任务均已发布完成，本次无需生成。');
    return;
  }

  const currentItem = titlesList[targetIndex];
  console.log(`[准备生成] 目标标题: ${currentItem.title}`);

  const existingTitles = titlesList
    .filter((item) => item.title && item.title.trim() !== '')
    .map((item) => item.title.trim());

  const prompt = buildBlogPrompt(currentItem.title, existingTitles);

  let rawResponse = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      console.log(`[网页版 Gemini] 第 ${attempt}/2 次尝试...`);
      rawResponse = await requestGeminiWeb(prompt);
      validateGeneratedPayload(extractJsonObject(rawResponse));
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
      rawResponse = null;
    }
  }

  if (!rawResponse) {
    throw new Error('网页版 Gemini 生成或解析 JSON 失败，终止发布。');
  }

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
  console.log(`[博文已保存] ${mdOutputPath}`);

  const inlinePromptsSection =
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
    `- **图片总计**: 1 张封面图 + ${post.inlineImages.length} 张正文配图（全部为 16:9）`,
    '',
    `### 封面图（仅用于 Frontmatter，不进正文）：\`${post.coverImage.filename}\``,
    `- **保存路径**: \`src/assets/images/blog/${post.coverImage.filename}\``,
    `- **英文生图提示词 (16:9)**:`,
    '```text',
    post.coverImage.prompt,
    '```',
    '',
    inlinePromptsSection,
    '',
    '---',
  ].join('\n');

  fs.appendFileSync(IMAGE_PROMPTS_PATH, promptLogEntry, 'utf-8');
  console.log(`[生图提示词已批量保存] ${IMAGE_PROMPTS_PATH}（共 ${1 + post.inlineImages.length} 张）`);

  titlesList[targetIndex] = {
    title: post.title,
    slug: post.slug,
    published: true,
    model: actualUsedModel,
  };

  fs.writeFileSync(TITLES_PATH, JSON.stringify(titlesList, null, 2) + '\n', 'utf-8');
  console.log(`[队列已更新] scripts/titles.json 已标记为已发布`);

  if (AUTO_GIT_PUSH) {
    pushToGitHub(post.slug);
  }
}

main().catch((err) => {
  console.error('自动发布执行失败:', err);
  process.exit(1);
});
