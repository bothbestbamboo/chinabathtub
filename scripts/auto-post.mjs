import fs from 'node:fs';
import path from 'node:path';

// ================= 基础路径与站点配置 =================
const SITE_DOMAIN = 'www.chinabathtub.com';
const BRAND_AUTHOR = 'XC Bath';

const ROOT_DIR = process.cwd();
const TITLES_PATH = path.join(ROOT_DIR, 'scripts', 'titles.json');
const IMAGE_PROMPTS_PATH = path.join(ROOT_DIR, 'scripts', 'image-prompts.md');
const NEWS_DIR = path.join(ROOT_DIR, 'src', 'content', 'news');
const IMAGES_DIR = path.join(ROOT_DIR, 'src', 'assets', 'images', 'blog');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;

// 确保必要目录存在
fs.mkdirSync(NEWS_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });

// ================= 1. 兼容大小写 JPG 文件同步（覆盖 Frontmatter 与正文配图） =================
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

    // 1) 同步 Frontmatter 中的封面图路径大小写
    let updated = content.replace(
      /(image:\s*["']@assets\/images\/blog\/)([^"']+)(["'])/g,
      (match, prefix, filename, suffix) => {
        const actualFile = lowerToActualMap.get(filename.toLowerCase());
        if (actualFile && actualFile !== filename) {
          console.log(`[封面图大小写同步] ${mdFile}: ${filename} -> ${actualFile}`);
          return `${prefix}${actualFile}${suffix}`;
        }
        return match;
      }
    );

    // 2) 同步正文 Markdown 配图路径大小写
    updated = updated.replace(
      /(!\[[^\]]*\]\(@assets\/images\/blog\/)([^)]+)(\))/g,
      (match, prefix, filename, suffix) => {
        const actualFile = lowerToActualMap.get(filename.toLowerCase());
        if (actualFile && actualFile !== filename) {
          console.log(`[正文配图大小写同步] ${mdFile}: ${filename} -> ${actualFile}`);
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

// ================= 2. 通用重试封装（内置 3 次网络异常重试） =================
async function callWithRetry(fn, modelLabel, maxRetries = 3) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[${modelLabel}] 第 ${attempt}/${maxRetries} 次请求中...`);
      const result = await fn();
      console.log(`[${modelLabel}] 生成成功！`);
      return result;
    } catch (err) {
      lastError = err;
      console.warn(`[${modelLabel}] 第 ${attempt} 次失败: ${err.message}`);
      if (attempt < maxRetries) {
        const waitMs = attempt * 4000;
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw new Error(`[${modelLabel}] 连续 ${maxRetries} 次重试均失败: ${lastError?.message}`);
}

// ================= 3. 调用 Gemini API（高思考等级） =================
async function requestGemini(modelName, prompt) {
  if (!GEMINI_API_KEY) {
    throw new Error('缺少环境变量 GEMINI_API_KEY');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${GEMINI_API_KEY}`;

  const buildPayload = (useBudgetFallback = false) => ({
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ],
    generationConfig: {
      temperature: 0.65,
      responseMimeType: 'application/json',
      thinkingConfig: useBudgetFallback
        ? { thinkingBudget: 24576 }
        : { thinkingLevel: 'HIGH' },
    },
  });

  let response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildPayload(false)),
    signal: AbortSignal.timeout(240000),
  });

  if (!response.ok && response.status === 400) {
    const errText = await response.text();
    if (errText.includes('thinkingLevel') || errText.includes('thinking_level')) {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(true)),
        signal: AbortSignal.timeout(240000),
      });
    } else {
      throw new Error(`HTTP 400: ${errText}`);
    }
  }

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`HTTP ${response.status}: ${errText}`);
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const textPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
  if (!textPart?.text) {
    throw new Error('Gemini 返回内容为空');
  }
  return textPart.text;
}

// ================= 4. 调用 DeepSeek API（兜底模型） =================
async function requestDeepSeek(modelName, prompt) {
  if (!DEEPSEEK_API_KEY) {
    throw new Error('缺少环境变量 DEEPSEEK_API_KEY');
  }

  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model: modelName,
      messages: [
        {
          role: 'system',
          content: `You are a senior sanitary ware and bathroom renovation specialist writing for ${SITE_DOMAIN} (Brand: ${BRAND_AUTHOR}). Always respond with strictly valid JSON only.`,
        },
        {
          role: 'user',
          content: prompt,
        },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.65,
    }),
    signal: AbortSignal.timeout(240000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`HTTP ${response.status}: ${errText}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('DeepSeek 返回内容为空');
  }
  return content;
}

// ================= 5. 构建严格符合 14 项要求（含最新第6条多图规范）的提示词 =================
function buildBlogPrompt(seedTitle, existingTitles) {
  const existingList = existingTitles.length > 0 ? existingTitles.join(' | ') : 'None yet';

  const topicInstruction = seedTitle && seedTitle.trim() !== ''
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

Return ONLY a valid JSON object with the exact following keys:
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

// 清除 JPEG 中的 EXIF 元数据（APP1 区块），避免 Windows 优先显示旧的“拍摄日期”
function stripJpegExif(buffer) {
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return buffer; // 非标准 JPEG 原样返回
  }

  const chunks = [buffer.subarray(0, 2)]; // 保留 JPEG 文件头 (FF D8)
  let offset = 2;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }

    const marker = buffer[offset + 1];

    // 遇到图像数据开始 (FF DA) 或文件结束 (FF D9)，保留剩余全部数据
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buffer.subarray(offset));
      break;
    }

    const segmentLength = buffer.readUInt16BE(offset + 2);
    const nextOffset = offset + 2 + segmentLength;

    // 跳过 APP1 (FF E1，存放 EXIF 拍摄日期的区块)
    if (marker !== 0xe1) {
      chunks.push(buffer.subarray(offset, nextOffset));
    }

    offset = nextOffset;
  }

  return Buffer.concat(chunks);
}

function createUniqueImageFromPlaceholder(desiredSlug) {
  let candidateSlug = toSafeSlug(desiredSlug);
  let targetFilename = `${candidateSlug}.jpg`;
  let counter = 2;

  // 避免覆盖已有图片（大小写不敏感检查）
  const existingFilesLower = new Set(
    fs.readdirSync(IMAGES_DIR).map((f) => f.toLowerCase())
  );

  while (existingFilesLower.has(targetFilename.toLowerCase())) {
    targetFilename = `${candidateSlug}-${counter}.jpg`;
    counter++;
  }

  const targetPath = path.join(IMAGES_DIR, targetFilename);
  const files = fs.readdirSync(IMAGES_DIR);
  const placeholderFile = files.find((f) => f.toLowerCase() === 'placeholder.jpg');

  if (placeholderFile) {
    const sourcePath = path.join(IMAGES_DIR, placeholderFile);

    // 1. 读取原文件内容并剥离旧 EXIF 拍摄日期，再写入新文件
    const rawBuffer = fs.readFileSync(sourcePath);
    const cleanBuffer = stripJpegExif(rawBuffer);
    fs.writeFileSync(targetPath, cleanBuffer);

    // 2. 强制将文件的访问时间和修改时间更新为当前时间
    const now = new Date();
    fs.utimesSync(targetPath, now, now);

    console.log(`[图片占位] 已创建全新占位图 ${placeholderFile} -> ${targetFilename}`);
  } else {
    console.warn(
      `[警告] 未在 ${IMAGES_DIR} 找到 placeholder.jpg 或 placeholder.JPG，请确保手动放入占位图！`
    );
  }

  return targetFilename;
}

// ================= 7. 内容清洗、占位图创建与正文配图校验 =================
function processAndSanitizePost(rawJsonText) {
  const cleaned = rawJsonText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```\$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);

  if (!parsed.title || !parsed.slug || !parsed.content) {
    throw new Error('JSON 缺少必要字段 (title / slug / content)');
  }

  // 1) 确定唯一文章 Slug 与封面图文件
  let finalSlug = toSafeSlug(parsed.slug);
  let slugCounter = 2;
  while (fs.existsSync(path.join(NEWS_DIR, `${finalSlug}.md`))) {
    finalSlug = `${toSafeSlug(parsed.slug)}-${slugCounter}`;
    slugCounter++;
  }

  const coverFilename = createUniqueImageFromPlaceholder(finalSlug);
  const coverAlt = (
    parsed.coverImage?.alt ||
    parsed.imageAlt ||
    parsed.title
  ).trim();
  const coverPrompt = (
    parsed.coverImage?.prompt ||
    parsed.imagePrompt ||
    ''
  ).trim();

  // 2) 清理正文中可能残留的引用标记、四级标题、H1 以及误插的封面图
  let safeContent = parsed.content
    .replace(/\[\d+\]/g, '')
    .replace(/^####+\s+/gm, '### ')
    .replace(/^#\s+.*\$/m, '')
    .trim();

  // 严格移除正文中任何指向封面图的 Markdown 图片语句
  const coverEscape = coverFilename.replace(/[.*+?^\${}()|[\]\\]/g, '\\\$&');
  const coverInBodyRegex = new RegExp(
    `!\\[[^\\]]*\\]\\([^)]*${coverEscape}[^)]*\\)\\s*`,
    'gi'
  );
  safeContent = safeContent.replace(coverInBodyRegex, '').trim();

  // 3) 逐一处理正文配图：复制占位图 + 校验正文中是否按顺序嵌入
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

    // 如果正文中已包含对应的 filenameSlug，则规范化路径为 @assets/images/blog/actualFilename
    const rawSlugEscape = safeItemSlug.replace(/[.*+?^\${}()|[\]\\]/g, '\\\$&');
    const existingTagRegex = new RegExp(
      `!\\[([^\\]]*)\\]\\([^)]*${rawSlugEscape}(?:-\\d+)?\\.jpe?g\\)`,
      'i'
    );

    if (existingTagRegex.test(safeContent)) {
      safeContent = safeContent.replace(existingTagRegex, markdownTag);
    } else {
      // 若模型漏掉了嵌入标签，按顺序自动插入到对应的二级标题段落之后
      const h2Matches = [...safeContent.matchAll(/^##\s+.+\$/gm)];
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

  return {
    title: parsed.title.trim(),
    slug: finalSlug,
    description: (parsed.description || parsed.title).trim(),
    coverImage: {
      filename: coverFilename,
      alt: coverAlt,
      prompt: coverPrompt,
    },
    inlineImages: processedInlineImages,
    content: safeContent,
  };
}

// ================= 8. 主流程执行 =================
async function main() {
  // 先执行一次大小写兼容检查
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
  const existingTitles = titlesList
    .filter((item) => item.title && item.title.trim() !== '')
    .map((item) => item.title.trim());

  const prompt = buildBlogPrompt(currentItem.title, existingTitles);

  // 定义三级模型容灾链（每级内置 3 次重试）
  const modelPipeline = [
    {
      name: 'gemini-4-hydrogen',
      run: () => requestGemini('gemini-4-hydrogen', prompt),
    },
    {
      name: 'gemini-3.8-flash',
      run: () => requestGemini('gemini-3.8-flash', prompt),
    },
    {
      name: 'deepseek-flash',
      run: () => requestDeepSeek('deepseek-flash', prompt),
    },
  ];

  let rawResponse = null;
  let actualUsedModel = '';

  for (const provider of modelPipeline) {
    try {
      rawResponse = await callWithRetry(provider.run, provider.name, 3);
      actualUsedModel = provider.name;
      break;
    } catch (error) {
      console.error(error.message);
      console.log('正在切换至下一顺位备选模型...');
    }
  }

  if (!rawResponse || !actualUsedModel) {
    throw new Error(
      '所有模型（gemini-4-hydrogen / gemini-3.8-flash / deepseek-flash）均调用失败，终止发布。'
    );
  }

  const post = processAndSanitizePost(rawResponse);
  const isoNow = new Date().toISOString();

  // 严格按照指定的 Frontmatter 模板组装 Markdown（封面图仅在此处出现）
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

  // 保存博文到 src/content/news/
  const mdOutputPath = path.join(NEWS_DIR, `${post.slug}.md`);
  fs.writeFileSync(mdOutputPath, frontmatter, 'utf-8');
  console.log(`[博文已保存] ${mdOutputPath}`);

  // 一次性将封面图 + 所有正文配图的提示词追加记录到 scripts/image-prompts.md
  const inlinePromptsSection =
    post.inlineImages.length > 0
      ? post.inlineImages
          .map((img) =>
            [
              `### 正文配图 ${img.index}：\`\${img.filename}\``,
              `- **保存路径**: \`src/assets/images/blog/\${img.filename}\``,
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
    `- **生成模型**: \`\${actualUsedModel}\``,
    `- **文章 Slug**: \`${post.slug}\``,
    `- **图片总计**: 1 张封面图 + ${post.inlineImages.length} 张正文配图（全部为 16:9）`,
    '',
    `### 封面图（仅用于 Frontmatter，不进正文）：\`\${post.coverImage.filename}\``,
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
  console.log(
    `[生图提示词已批量保存] ${IMAGE_PROMPTS_PATH}（共 ${1 + post.inlineImages.length} 张）`
  );

  // 回填 titles.json（补充 title、slug、published 和实际生成模型）
  titlesList[targetIndex] = {
    title: post.title,
    slug: post.slug,
    published: true,
    model: actualUsedModel,
  };

  fs.writeFileSync(TITLES_PATH, JSON.stringify(titlesList, null, 2) + '\n', 'utf-8');
  console.log(`[队列已更新] scripts/titles.json 已记录模型: ${actualUsedModel}`);
}

main().catch((err) => {
  console.error('自动发布执行失败:', err);
  process.exit(1);
});
