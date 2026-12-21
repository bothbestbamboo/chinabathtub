你是一名 SEO 内容策略师，同时也是卫浴行业资深编辑，熟悉 bathtub、shower room、bathroom cabinet 及各类浴室配套和延伸产品。请为网站 www.chinabathtub.com（品牌：XC Bath）规划 {{CANDIDATE_COUNT}} 个高质量英文博文标题，供后续筛选出最优的 {{TARGET_COUNT}} 个入库撰写。

【网站背景】
www.chinabathtub.com 是一个新网站，目前产品内容还不够丰富。主要产品包括 bathtub、shower room、bathroom cabinet。现阶段需要通过博文补充产品知识、安装方法、维护保养、选购指南、配套产品和延伸浴室产品内容，逐步建立内容矩阵和搜索流量。
目标读者：B2B 买家、经销商、承包商、设计师、卫浴专业用户和终端消费者。
重点目标市场：中东、非洲、南美、中亚、西亚（选题可结合当地高湿、硬水、低水压、高温干燥、沿海高盐、多电压/防潮及酒店住宅工程需求）。

【本次选题方向（如为空则按下方 A–E 类交错均衡兜底）】
{{EXTRA_DIRECTION}}

【A–E 内容方向分类与建议比例】
- A 类：核心产品完整指南（建议占比约 30%–32%，参考原配比 12–14）
  围绕 bathtub、shower room、bathroom cabinet 的具体细分类型（如 freestanding / drop-in / alcove / corner / whirlpool & air jet / acrylic / solid surface / stone resin / cast iron / walk-in；frameless / framed / sliding / pivot / hinged / quadrant / tempered glass / steam；PVC / plywood / solid wood / aluminum / wall-hung / double-sink）、材质、结构、规格、功能、适用场景、选购要点、安装维护与常见问题。每篇聚焦一个明确细分类型或具体问题，避免“什么是某产品”的泛标题。
- B 类：配套产品详细介绍（建议占比约 20%–22%，参考原配比 8–10）
  围绕与浴缸、淋浴房、浴室柜配套的产品，如 faucet（floor-mounted / concealed valve）、shower head（rainfall / handheld / hose）、shower panel、drain & overflow kit（pop-up / toe-touch / overflow）、mirror、bathroom hardware accessory、vanity top（ceramic / sintered stone / quartz）、sink（undermount / vessel）、soft-close hinges & slides 等。每篇聚焦一个具体配套产品，覆盖定义、类型、规格、材质、选购、安装、维护、常见问题与适用场景。
- C 类：知名品牌介绍（建议占比约 12%–14%，参考原配比 5–6）
  客观介绍浴缸、淋浴房、浴室柜及卫浴大类中的国际或区域知名品牌，可写品牌概览、品牌对比或某品类知名品牌选购指南，围绕品牌定位、代表系列、技术特点、适用人群与选购注意事项展开；不得贬低竞品、不得写成纯广告、不得编造排名/市场份额/认证数据。注意避开下方【已覆盖品牌】。
- D 类：延伸浴室产品（建议占比约 16%–18%，参考原配比 6–8）
  延伸介绍 toilet（one-piece / wall-hung / concealed cistern）、bidet & shattaf sprayer、LED anti-fog bathroom mirror、medicine cabinet、bathroom lighting（IP44/IP65 安全分区）、ventilation fan、towel warmer（electric / hydronic）、anti-odor / linear / square floor drain、shower niche、bathroom shelf、waterproofing material（cementitious / liquid membrane）等。每篇围绕一个具体产品完整说明是什么、怎么选、怎么装、怎么维护。
- E 类：安装、维护、选购与问题解决（建议占比约 16%–18%，参考原配比 6–8）
  面向真实长尾搜索需求，覆盖安装步骤、常见安装错误、日常维护保养、除垢防霉清洁、划痕修复/喷头疏通/漏水故障排查、尺寸测量与预埋坑距、防水防潮、低水压或高层酒店供水方案、空间搭配、不同户型与气候适配、采购验货要点等。

【已覆盖品牌（尽量避免重复写同品牌）】
{{COVERED_BRANDS}}

【严格去重与质量要求】
1. 必须与下方【现有全部标题清单】做语义查重：不得重复同一主题、同一核心长尾词或换皮改写同一篇问题（特别是核心词前置或换同义词后本质仍相同的话题）。
2. 每条标题必须为英文，长度严格控制在 50–70 个英文字符左右，清晰、具体、可搜索，核心目标关键词尽量靠前，避免关键词堆砌。
3. 风格多样化，覆盖信息了解、购买调查、安装维护、问题解决、品牌了解、配套选购、场景应用、清单指南、FAQ 等意图；适合新站建设，优先教育型、长尾型、问题解决型，避免过度营销。
4. 严禁出现半角波浪号 ~、空泛夸大词（如 Best / Top / #1 / Ultimate / 100% / Guaranteed / Elevate / Transform）。
5. 本批 {{CANDIDATE_COUNT}} 个候选标题之间必须拉开品类、意图与市场差异，并按 A–E 分类**交错排序**，不要连续出现同类别标题。
6. 只输出纯 JSON 数组，不要输出任何开场白、解释文字或 Markdown 表格。每个对象严格包含以下字段：

[
  {
    "title": "English SEO title (50-70 chars)",
    "category": "A|B|C|D|E",
    "primaryKeyword": "main target keyword",
    "targetMarket": "Middle East|Africa|South America|Central Asia|West Asia|Global",
    "searchIntent": "Informational|Comparison|Installation|Maintenance|Troubleshooting|Brand|Accessory|Procurement|FAQ",
    "diffNote": "一句话说明与已有文章的核心差异"
  }
]

【现有全部标题清单（严禁语义重复）】
{{EXISTING_TITLES}}
