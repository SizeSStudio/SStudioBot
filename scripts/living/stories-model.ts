// Structured Product, Story & Tone Review model for UnTread (Pin 2).
// Anchored to docs/design/00-why.md (PD-03): separates code readiness from real-life lived status,
// models §0.3 five understanding sources, computes ring gravity balance, and maps US-01..US-27
// onto end-to-end user journeys led by the self-cultivation mainline (zero hardcoded numbers).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckedStory, LivedStatus, StoryEntry } from "../stories-check.ts";

export type SurfaceId = StoryEntry["surface"];
export type RingId = StoryEntry["ring"];

export type StatusCounts = {
  total: number;
  verified: number;
  partial: number;
  gap: number;
  idea: number;
  lived: number;
  untested: number;
  friction: number;
  fresh: number;
  drifted: number;
  broken: number;
  unmapped: number;
};

export type SurfaceSpec = {
  id: SurfaceId;
  shortName: string;
  tagline: string;
  role: string;
  primaryRings: RingId[];
  guardrail: string;
  counts: StatusCounts;
  storyIds: string[];
};

export type RingSpec = {
  id: RingId;
  title: string;
  layer: "crosscut" | "cycle" | "foundation";
  subtitle: string;
  principle: string;
  counts: StatusCounts;
  storyIds: string[];
};

export type GravityBalance = {
  totalStories: number;
  workBaseCount: number;
  workBaseShare: number;
  innerRingsCount: number;
  innerRingsVerified: number;
  innerRingsLived: number;
  innerRingsLivedRate: number;
  innerRingsFriction: number;
  totalVerified: number;
  totalLived: number;
  codeVsLivedGap: number;
  level: "balanced" | "watch" | "skewed";
  headline: string;
  detail: string;
};

export type UnderstandingSourceId =
  | "work-traces"
  | "daily-body"
  | "others-words"
  | "offline-lens"
  | "my-words";

export type SourceCodeState = "ready" | "partial" | "blocked";
export type SourceLivedState = "flowing" | "partial" | "friction" | "untested";

export type UnderstandingSource = {
  id: UnderstandingSourceId;
  title: string;
  section: string;
  watches: string;
  mechanism: string;
  boundary: string;
  declaredStoryIds: string[];
  storyIds: string[];
  missingStoryIds: string[];
  counts: StatusCounts;
  codeState: SourceCodeState;
  livedState: SourceLivedState;
};

export type DriftCheckQuestion = {
  id: string;
  ref: string;
  title: string;
  question: string;
  signalLabel: string;
  signalTone: "ok" | "warn" | "danger";
};

export type JourneyStep = {
  storyId: string;
  surface: SurfaceId;
  ring: RingId;
  title: string;
  userMoment: string;
  utAction: string;
  guardrail: string;
  // Dynamically resolved from CheckedStory at scan time
  found: boolean;
  status: StoryEntry["status"] | "missing";
  livedStatus: LivedStatus | "missing";
  health: CheckedStory["health"] | "missing";
  issue: string;
  codeRefs: { file: string; symbol?: string; line: number | null; ok: boolean; drifted: boolean }[];
};

export type UserJourney = {
  id: string;
  category: "self-cultivation" | "relieve-burden" | "understanding" | "measure-base";
  title: string;
  subtitle: string;
  trigger: string;
  outcome: string;
  toneHighlight: string;
  steps: JourneyStep[];
  gapCount: number;
  partialCount: number;
  livedCount: number;
  frictionCount: number;
  driftedCount: number;
  missingStoryIds: string[];
};

export type DecisionRecord = {
  id: string;
  date: string;
  kind: "product" | "workflow";
  decision: string;
  rationale: string;
};

export type RedLineRule = {
  index: number;
  title: string;
  detail: string;
};

export type DecisionsDigest = {
  sourceExists: boolean;
  productDecisions: DecisionRecord[];
  workflowDecisions: DecisionRecord[];
  redLines: RedLineRule[];
};

export type MatrixCell = {
  surface: SurfaceId;
  ring: RingId;
  storyIds: string[];
  counts: StatusCounts;
};

export type VerifiedStoriesModel = {
  northStar: {
    motto: string;
    subtitle: string;
    sourceRef: string;
  };
  surfaces: SurfaceSpec[];
  rings: RingSpec[];
  gravity: GravityBalance;
  understandingSources: UnderstandingSource[];
  driftChecks: DriftCheckQuestion[];
  matrix: MatrixCell[];
  journeys: UserJourney[];
  decisions: DecisionsDigest;
  verification: {
    totalJourneySteps: number;
    linkedJourneySteps: number;
    missingStoryIds: string[];
    coveredStoryIds: string[];
    uncoveredStoryIds: string[];
    missingSourceStoryIds: string[];
  };
};

export const SURFACE_ORDER: readonly SurfaceId[] = ["对话", "办事", "回看", "自己", "系统与渠道"];
export const RING_ORDER: readonly RingId[] = ["办", "读", "参", "觉", "改", "分寸", "底座"];

const NORTH_STAR = {
  motto: "离苦得乐，红尘里修 · 谁先看见",
  subtitle: "伙伴替你扛事，但不替你活；只看一条趋势「谁先看见」，不打分、不算采纳率、不把陪伴做成 KPI。",
  sourceRef: "docs/design/00-why.md · §0.1–§0.5",
} as const;

type SurfaceDef = Omit<SurfaceSpec, "counts" | "storyIds">;
type RingDef = Omit<RingSpec, "counts" | "storyIds">;

const SURFACE_DEFS: readonly SurfaceDef[] = [
  {
    id: "对话",
    shortName: "对话",
    tagline: "主交互入口 · 放手办事与克制陪伴",
    role: "你直接说话、贴图、派本机活、零跳转批审批与收看晨间「今日留意」的主场。",
    primaryRings: ["办", "觉", "分寸"],
    guardrail: "用户亲手轮次放手干活（PD-01）；对外发消息必走 L2 审批；情绪低落时先陪着、不绕着苦转。",
  },
  {
    id: "办事",
    shortName: "办事",
    tagline: "减苦基本功面 · 聚合成事、分拣与轻派活",
    role: "把飞书/邮件事件流、自动聚合的「事（Matter）」和本机/远端编码节点收口在一处扛掉烦心事。",
    primaryRings: ["办", "读"],
    guardrail: "编码 UI 保持轻（重度 diff 跳 IDE/PR）；发心和方向由用户拍板，建议不是安排。",
  },
  {
    id: "回看",
    shortName: "回看",
    tagline: "照见与互参面 · 双列日对照、KB 与分歧裁决",
    role: "去 KPI 墙，以早间前瞻/读盘 ↔ 当日真实轨迹对照，把事实、KB Claims、人物原话与断网镜头摆上同一张桌。",
    primaryRings: ["读", "参", "觉"],
    guardrail: "互参不投票、不让镜头当裁判；凶象不说死且必附事实建议；复盘先问后说，记录「谁先看见」。",
  },
  {
    id: "自己",
    shortName: "自己",
    tagline: "自修与透明理解面 · 惯性、Dream 与口吻",
    role: "呈现两段式惯性小环卡、夜间 Dream 记忆整理与 VOICE.md 口吻设定，让一切对用户的理解可见、可改、可放下。",
    primaryRings: ["改", "读", "分寸"],
    guardrail: "叫不醒装睡的人：初始仅为「看见」，必须用户亲手点「认可，我想改」才解锁轻提醒；支持随时「放下」。",
  },
  {
    id: "系统与渠道",
    shortName: "系统与渠道",
    tagline: "隐形可靠底座 · 常驻服务、审计与安全硬线",
    role: "7×24 本机 launchd 常驻后端、胶水全链路审计、飞书入站保真、移动端齐步与 D 级安全红线守门。",
    primaryRings: ["底座", "办"],
    guardrail: "密钥只写不读；self/ 与生辰硬隔离不进群；非用户/定时轮次绝不越权；D 级红线必须用户亲批。",
  },
];

const RING_DEFS: readonly RingDef[] = [
  {
    id: "办",
    title: "办 · 扛事基本功",
    layer: "cycle",
    subtitle: "先办成事，才有资格谈陪伴",
    principle: "替用户扛掉烦心事本身就在离苦；办事过程也是看见习气最真实的窗口，但不应喧宾夺主。",
  },
  {
    id: "读",
    title: "读 · 带证据读懂",
    layer: "cycle",
    subtitle: "主动看、每条说得出出处",
    principle: "从 §0.3 五类来源主动读懂，所有理解可见、可改、可删、可回滚。",
  },
  {
    id: "参",
    title: "参 · 多视角互参",
    layer: "cycle",
    subtitle: "对不上的地方最值得看",
    principle: "事实、身体、断网镜头与原话并排对照，分清分歧留给用户裁决，不投票、不判死。",
  },
  {
    id: "觉",
    title: "觉 · 先问后说",
    layer: "cycle",
    subtitle: "最好是用户自己先看见",
    principle: "晨间轻留意与周期复盘只看一条趋势「谁先看见」，不抢功、不做焦虑 KPI。",
  },
  {
    id: "改",
    title: "改 · 红尘里陪改",
    layer: "cycle",
    subtitle: "落在小处、随时可放下",
    principle: "两段式惯性小环卡：仅看见 → 认可想改 → 送一程 → 放下，绝不搞打卡式修行。",
  },
  {
    id: "分寸",
    title: "分寸 · 横切守门",
    layer: "crosscut",
    subtitle: "先安静、不绕苦、口吻按人调",
    principle: "看可以主动、说要克制；除非用户主动说过不做限制；口吻透明可月度微调与回滚。",
  },
  {
    id: "底座",
    title: "底座 · 隔离与红线",
    layer: "foundation",
    subtitle: "7×24 隐形在线与不可越底线",
    principle: "常驻后端无感复用、全过程可审计、密钥只写不读、self/ 硬隔离、对外发信 L2 审批。",
  },
];

type UnderstandingSourceDef = {
  id: UnderstandingSourceId;
  title: string;
  section: string;
  watches: string;
  mechanism: string;
  boundary: string;
  declaredStoryIds: readonly string[];
};

const UNDERSTANDING_SOURCE_DEFS: readonly UnderstandingSourceDef[] = [
  {
    id: "work-traces",
    title: "办事痕迹",
    section: "§0.3 · 办事",
    watches: "替你办事时怎么批、怎么改、拒什么、拖什么、何时回",
    mechanism: "审批改稿、事项自动聚合、派活与胶水轨迹",
    boundary: "只看真实行为痕迹；对外以用户名义发信必走 L2 审批",
    declaredStoryIds: ["US-02", "US-05", "US-06", "US-21", "US-22", "US-24", "US-27"],
  },
  {
    id: "daily-body",
    title: "日常与身体",
    section: "§0.3 · 日常",
    watches: "日程、消息节奏、来往、作息与身体（睡眠/精力/病痛）",
    mechanism: "自动时间线、晨间留意与双列日对照；身体归 self/ 隔离",
    boundary: "来源默认关、只读，由你开；身体与 self/ 绝不进群与他人会话",
    declaredStoryIds: ["US-03", "US-07", "US-14", "US-26"],
  },
  {
    id: "others-words",
    title: "别人说的话",
    section: "§0.3 · 别人说的话",
    watches: "别人怎么对你说、你怎么反应、有无误解、对方眼里的你",
    mechanism: "授权群/工作台原话分拣、@提及还原与人物因缘图谱",
    boundary: "核心仍是为自修；他人原话永标「X 说」，亲友私聊不做深析",
    declaredStoryIds: ["US-04", "US-19", "US-23"],
  },
  {
    id: "offline-lens",
    title: "断网镜头",
    section: "§0.3 · 镜头",
    watches: "八字、紫微、六爻（五行阴阳角度）：另一种对照看法",
    mechanism: "断网 lens 插件、互参双栏卡、早间读盘与分歧汇总",
    boundary: "只作对照不单独下结论，不投票不判死；凶象必附事实建议",
    declaredStoryIds: ["US-08", "US-17", "US-26"],
  },
  {
    id: "my-words",
    title: "我说的话",
    section: "§0.3 · 我说的话",
    watches: "主对话原话、周期复盘感受、口吻微调、惯性认可与放下",
    mechanism: "主对话、联邦 KB、夜间 Dream、复盘与惯性小环卡",
    boundary: "分量最重但非唯一，不等你开口；每条理解可看、可否决、可放下",
    declaredStoryIds: ["US-01", "US-09", "US-10", "US-11", "US-12", "US-16", "US-18"],
  },
];

type JourneyDef = {
  id: string;
  category: UserJourney["category"];
  title: string;
  subtitle: string;
  trigger: string;
  outcome: string;
  toneHighlight: string;
  steps: {
    storyId: string;
    surface: SurfaceId;
    ring: RingId;
    title: string;
    userMoment: string;
    utAction: string;
    guardrail: string;
  }[];
};

// First journey MUST be the 00-why.md self-cultivation mainline; Feishu & dispatch live under relieve-burden basics.
// Covers 100% of US-01..US-27 with zero omissions.
const JOURNEY_DEFS: readonly JourneyDef[] = [
  {
    id: "self-cultivation-mainline",
    category: "self-cultivation",
    title: "红尘自修主线：日常起手 → 读懂 → 对不上互参 → 先问后说复盘 → 认可想改 / 放下",
    subtitle: "UnTread 第一主线（00-why.md §0.1–§0.5）：验证是否真在帮人离苦增清明，并朝「退后、人先看见」走",
    trigger: "清晨打开 UT 看一眼今日留意，晚间顺着时间线与前瞻对照复盘，在真实生活里照见自己的惯性",
    outcome: "从日常起手自动沉淀轨迹，把「对不上」摆上桌，经先问后说记下「谁先看见」，由你亲手决定认可想改或随时放下",
    toneHighlight: "零打卡、零运势、零 KPI 打分；叫不醒装睡的人，默认「仅看见」，不拿过去的你框住现在的你",
    steps: [
      {
        storyId: "US-03",
        surface: "对话",
        ring: "觉",
        title: "日常起手：克制晨间「今日留意」",
        userMoment: "早晨打开 UT，只想安静扫一眼今天真要留神的事与昨夜压下的通知",
        utAction: "代码层先攒事实与当期前瞻，对话顶折叠呈现简短「今日留意」，无事实零占位",
        guardrail: "严禁每日运势与鸡汤语录；超静默配额的通知统一收拢不半夜打扰",
      },
      {
        storyId: "US-07",
        surface: "回看",
        ring: "读",
        title: "主动读懂：无需手写日记的自动时间线",
        userMoment: "一天或一周过去，顺着时间回看办了什么事、说过哪些原话、精力如何起伏",
        utAction: "自动聚合对话原话、事项进展、审批痕迹、任务与复盘，按日/周/月顺畅排开可溯源",
        guardrail: "如实呈事实痕迹，不打分、不生成焦虑型效率 KPI 报告",
      },
      {
        storyId: "US-26",
        surface: "回看",
        ring: "参",
        title: "双列日对照：早间前瞻/读盘 ↔ 当日真实轨迹",
        userMoment: "晚间打开回看复盘今天，把今早冻结的前瞻/读盘和真实发生的事与身体节律并排对照",
        utAction: "去掉 4 格 BI KPI 墙，以左前瞻读盘、右真实轨迹双列呈现，底部随手记一句事后感受",
        guardrail: "严禁运势/准度打分；多视角并排不投票，无前瞻日安静折叠不占位",
      },
      {
        storyId: "US-17",
        surface: "回看",
        ring: "参",
        title: "对不上互参：集中照见三类分歧由人裁决",
        userMoment: "一眼看清「自己说的和做的」「旧理解与新事实」「挂起提案与互参争议」哪里对不上",
        utAction: "回看页接入 /api/v1/disagreements 安静汇总并标清双方出处与日期，表态后消解",
        guardrail: "对不上的地方最值得看；不推打扰、不投票、不代裁决",
      },
      {
        storyId: "US-10",
        surface: "回看",
        ring: "觉",
        title: "先问后说复盘：记录「谁先看见」",
        userMoment: "周/月收尾或大事结束时，对照上期冻结前瞻与本期事实做轻对话复盘",
        utAction: "并排摆出前瞻与事实，先温和问你的感受和觉察，再补 UT 视角并落账「谁先看见」",
        guardrail: "退后原则：你已经看见的绝不抢功重复说教，避免访谈机器人感",
      },
      {
        storyId: "US-11",
        surface: "自己",
        ring: "改",
        title: "认可想改 / 放下：两段式「惯性小环卡」",
        userMoment: "看到自己反复出现的反应模式，由自己决定此刻只看清、开始改，还是直接放下",
        utAction: "默认「仅看见」零打扰；亲手点「认可，我想改」才解锁送一程轻提醒，顺了即一键放下",
        guardrail: "死守「叫不醒装睡的人」与「放下」：久无新证据自动淡出，绝不贴终身标签",
      },
    ],
  },
  {
    id: "relieve-burden-feishu",
    category: "relieve-burden",
    title: "减苦基本功 · 日常对话、飞书协同与 L2 审批外发",
    subtitle: "先把高频沟通与读文档的烦心事扛稳，同时守住对外出口闸门（办事是基本功，不喧宾夺主）",
    trigger: "你在桌面端或飞书私聊贴图/发飞书文档链接，或工作群与话题涌入需要跟进的消息",
    outcome: "主对话放手调本机 CLI/MCP 干活，飞书入站精准保真并自动分拣起草，草稿经三段式 L2 卡审批且失败可救急",
    toneHighlight: "用户亲手轮次默认 bold + 无 sandbox 放手干活（PD-01）；对外发信必走 L2 审批，失败红条留置且 unknown 严禁自动重发",
    steps: [
      {
        storyId: "US-01",
        surface: "对话",
        ring: "办",
        title: "主对话图文直连 agy acp",
        userMoment: "在主对话贴报错截图或拖文档发需求，不想先配一堆 API Key",
        utAction: "附件上传 Hub blobs/ 编码为原生 ACP 块，流式直出正文并安静折叠工具摘要",
        guardrail: "默认说透不敷衍；禁渲染原始 HTML 或加载远程资源",
      },
      {
        storyId: "US-20",
        surface: "对话",
        ring: "办",
        title: "用户亲手轮次本机「放手干活」",
        userMoment: "丢一篇飞书云文档链接或指派本机仓库排查、脚本运行",
        utAction: "用户亲手轮次默认 bold + sandbox:false，直调 lark-cli / MCP / 任意目录直接办事",
        guardrail: "除非用户显式配 review 规则不做默认拦截；守 4 条零摩擦硬底线",
      },
      {
        storyId: "US-23",
        surface: "系统与渠道",
        ring: "读",
        title: "飞书入站保留 @同事与工作台主楼",
        userMoment: "在飞书私聊提「给 @某同事 拟消息」或在工作台话题里直接回复主楼卡片",
        utAction: "仅剥离 @bot 占位符、还原非 bot @姓名，工作台首轮自动补拉主楼并标不可信参考",
        guardrail: "严守会话授权边界；公开仓测试一律使用虚构数据",
      },
      {
        storyId: "US-04",
        surface: "办事",
        ring: "读",
        title: "飞书群自动分拣与草稿起草",
        userMoment: "忙时不想逐个翻几十个群，只盯真要自己回或跟进的讨论",
        utAction: "Observer 只读拉取授权群，Triage 分拣为归档/通知/起草并在 WorkView 呈现健康态",
        guardrail: "默认只读起步；若你已先在飞书亲手回复或点确认表情，旧草稿卡自动作废",
      },
      {
        storyId: "US-02",
        surface: "对话",
        ring: "分寸",
        title: "跨会话零跳转处理待审批与看一眼卡",
        userMoment: "聊着天顺手把关后台弹出的飞书草稿或显式 review 请求",
        utAction: "仅在有待办时浮出暖琥珀收纳条，原地编辑草稿 → 保存并批准 / 拒绝 / 暂缓",
        guardrail: "无待办零占位；以用户名义发出的每一句都必须用户点头",
      },
      {
        storyId: "US-24",
        surface: "办事",
        ring: "分寸",
        title: "三段式审批卡与外发失败留置/救急回执",
        userMoment: "批准外发后若飞书权限不足或通道异常，绝不能静默沉底",
        utAction: "按上下文/对象与原文/后续动作三段渲染；失败红条留置支持复制/重试并向原会话发救急回执",
        guardrail: "严守 §底3.3 硬拒 unknown 自动重发，避免重复发两条",
      },
    ],
  },
  {
    id: "relieve-burden-matters",
    category: "relieve-burden",
    title: "减苦基本功 · 聚合成事、宽画布单事统筹与轻派编码活",
    subtitle: "把碎片跟进自动聚合成「事（Matter）」，统筹推进并轻量派活给编码节点（严守编码 UI 轻）",
    trigger: "多渠道不断涌入待跟进事项，或要把明确改动派给本机/远端编码节点推进",
    outcome: "零冷启动死锁自动聚合成事并追踪等我/等对方，在宽画布单事视图顺手续聊派活，进度以紧凑胶囊呈现",
    toneHighlight: "内部账本先帮你扛掉整理烦心事且随时可撤销/放下；绝不代填发心；编码 UI 保持轻，重度 diff 跳 IDE/PR",
    steps: [
      {
        storyId: "US-27",
        surface: "办事",
        ring: "办",
        title: "自动识别跟进项、聚合成事与等我/等对方追踪",
        userMoment: "不想空着事项页手填问卷，希望碎片待跟进项自动聚合成事并标清谁在等谁",
        utAction: "打破 tidy 冷启动死锁，过滤播报噪音自动归并入事，watch 不沉底且每笔可撤销/放下",
        guardrail: "绝不代填「发心」，绝不触碰对外发送（L2 审批不变）",
      },
      {
        storyId: "US-05",
        surface: "办事",
        ring: "办",
        title: "循序起局与推进「事（Matter）」",
        userMoment: "面对长周期多方事项，把发心、方向、事实盘点、关键人与检查点理顺",
        utAction: "按起局步骤循序对话澄清，在办事页按「等你 → 新进展 → 进行中 → 搁置」排序推进",
        guardrail: "建议不是安排：不一口气倾倒长问卷，发心与方向必须由你定",
      },
      {
        storyId: "US-21",
        surface: "办事",
        ring: "办",
        title: "宽画布「单事主视图」与侧栏按事项分组",
        userMoment: "点开事项希望宽画布通览多源时间线、KB 主张并就地续聊/派活",
        utAction: "左主栏聚合时间线与 KB 主张、右窄栏管状态与审批，并与左侧栏按事项分组双向联动",
        guardrail: "严守四分区前台（不新开一级 Tab），所有外部文本纯文本安全渲染",
      },
      {
        storyId: "US-22",
        surface: "对话",
        ring: "办",
        title: "对话流内一键轻量派活与任务/Issue 状态胶囊",
        userMoment: "聊到具体改动时，顺手选节点/执行器派活并原地看阶段与 PR/CI 链接",
        utAction: "输入区轻量派活条或 /task 自动带入对话/事项上下文，对话流内以紧凑胶囊实时刷新",
        guardrail: "编码 UI 保持轻：只做统筹、执行器选择与摘要，LinkGate 安全外跳",
      },
      {
        storyId: "US-06",
        surface: "办事",
        ring: "办",
        title: "轻量派活给本机/远程编码节点",
        userMoment: "把明确代码改动交给 Mac 节点的 agy / Claude / Codex 在独立 worktree 执行",
        utAction: "Hub TaskEngine 经加密链路派发节点，前台展示节点在线态、耗时摘要与一键跳 IDE/PR",
        guardrail: "不在 App 内卷重型代码编辑器，把注意力留在统筹、权限与收尾复盘",
      },
    ],
  },
  {
    id: "understanding-and-lens",
    category: "understanding",
    title: "带证据读懂与互参 · 联邦 KB、人物原话、断网镜头与夜间 Dream",
    subtitle: "核验「读 → 参」的证据透明与多元视角能力——每条理解说得出出处，随时可查、可否决、可回滚",
    trigger: "想核实本地资料结论、复盘关系摩擦看有没有误解对方、借断网镜头对照抉择，或早晨审看夜间 Dream 改动",
    outcome: "从联邦 KB 与人物原话拿到出处，把断网镜头与事实摆上同一张桌对照，夜间 Dream 改动透明可一键否决/回滚",
    toneHighlight: "看别人说的话仍是为自修（不给亲友贴性格标签）；镜头不投票不判死；他人原话永标「X 说」",
    steps: [
      {
        storyId: "US-09",
        surface: "回看",
        ring: "读",
        title: "内置联邦 KB 检索、Claims 核验与目录查验",
        userMoment: "确认 UT 引用本地资料的哪条结论、有没有证据支撑，或搜某个主题/人物脉络",
        utAction: "经只读加密通道检索本机 KB 节点并筛选 Claims，节点离线优雅回落 memory_search",
        guardrail: "每条理解说得出原始出处；按会话可见性严格隔离 personal 域",
      },
      {
        storyId: "US-19",
        surface: "回看",
        ring: "读",
        title: "人物三层档案与因缘图谱",
        userMoment: "跟进重要事项或复盘关系摩擦时，核对对方历史原话与关联事项看有无误解",
        utAction: "按需调取 /api/v1/persons 与 /api/v1/graph 呈现客观事实脉络并支持合并重复别名",
        guardrail: "看别人说的话仍是为自修；绝不对亲友私聊做冷冰冰的性格画像",
      },
      {
        storyId: "US-08",
        surface: "回看",
        ring: "参",
        title: "多视角互参对照（断网镜头 + 事实双栏卡）",
        userMoment: "面对关键抉择或复盘，把事实记录、身体节律、紫微/六爻/八字与自己原话同桌对照",
        utAction: "Lens 断网产出参考解读，双栏对照卡高亮「对得上 / 对不上」，把裁决权留给人",
        guardrail: "凶象不说死：健康/法律/大额钱财必须同时给出事实层面理性建议",
      },
      {
        storyId: "US-12",
        surface: "自己",
        ring: "读",
        title: "夜间 Dream 整理、透明理解与一键回滚/否决",
        userMoment: "早晨看 UT 昨晚往对我的理解里写了什么，发现不贴切立刻否决或按 SHA 回滚",
        utAction: "按硬边界引用日志行整理并逐处 commit；透明陈列学到的理解支持单条否决与回滚",
        guardrail: "读懂是一组带证据的理解，看得见、改得了、删得掉；他人原话永标「X 说」",
      },
    ],
  },
  {
    id: "measure-and-foundation",
    category: "measure-base",
    title: "陪伴分寸、口吻校准与隐形可靠底座",
    subtitle: "核验「分寸 + 底座」——低谷接得住、口吻越处越合拍，后台 7×24 常驻、过程可审计、底线零妥协",
    trigger: "情绪低落卡壳、觉得口吻太客气/太直、关掉窗口仍需后台在线、排查胶水卡顿或切到手机端处理待办",
    outcome: "低谷先陪着不说教、透明微调 VOICE.md、本机 launchd 无感常驻与静默审计抽屉护航、隐私与 D 级红线锁死",
    toneHighlight: "不绕着苦转；称谓一律用「你 / 用户」（PD-02）；密钥只写不读、self/ 硬隔离、D 级红线用户亲批",
    steps: [
      {
        storyId: "US-16",
        surface: "对话",
        ring: "分寸",
        title: "低谷或卡壳时「先陪着、不绕着苦转」",
        userMoment: "刚经历糟心事想发泄或卡住，不想听大道理、佛学腔或 10 条待办",
        utAction: "先稳稳接住情绪、少说多听；再提同一件难受的事必须带来新事实、新角度或极小一步",
        guardrail: "绝不说教、不端宗教术语、不拿模板安慰敷衍（待建真实对话回归评测集）",
      },
      {
        storyId: "US-18",
        surface: "自己",
        ring: "分寸",
        title: "查阅、按月微调并回滚 VOICE.md 口吻设定",
        userMoment: "觉得 UT 最近说话太客气或太冲，想直接看它遵循的 VOICE.md 并亲手改两句",
        utAction: "在「自己」页透明查阅/哈希锁编辑 VOICE.md 并按 commit 回滚，只有你点头才生效",
        guardrail: "口吻按人调、默认说透不保守，且仅在个人主对话与桌面端可见",
      },
      {
        storyId: "US-13",
        surface: "系统与渠道",
        ring: "底座",
        title: "Mac 独立 launchd 常驻后端与桌面端无感复用",
        userMoment: "关掉桌面窗口去干别的，后台飞书监听、早报、Dream 与本机 KB 仍 7×24 在线",
        utAction: "LocalHubManager 自动发现并复用本机 launchd 常驻服务，退出桌面端绝不误杀后台",
        guardrail: "隐形可靠基础设施：不弹钥匙串烦人弹窗，不要求每次手动敲命令",
      },
      {
        storyId: "US-25",
        surface: "系统与渠道",
        ring: "底座",
        title: "胶水层全过程可审计与底栏静默异常抽屉",
        userMoment: "后台分拣、外发、读盘或派活卡住时，无需翻 SQLite 或命令行一眼看出卡在哪",
        utAction: "6 类胶水行为统一留痕并记 blocker_reason，正常零打扰，有阻断亮静默徽标按需下钻",
        guardrail: "严守四分区不加第 5 个主导航 Tab；轨迹详情绝不打印密钥或泄露 self/",
      },
      {
        storyId: "US-14",
        surface: "系统与渠道",
        ring: "底座",
        title: "严格权限隔离与 D 级安全红线",
        userMoment: "在群聊、定时任务或自我改进过程中，确信隐私与权限底线绝不被越过",
        utAction: "密钥只写不读；self/ 与生辰硬隔离仅用户主会话可见；拦截一切 D 级越权提案",
        guardrail: "安全底线零妥协：权限/预算/auto/沙箱/改进机制本身一律留给用户亲批",
      },
      {
        storyId: "US-15",
        surface: "系统与渠道",
        ring: "办",
        title: "移动端（Android Expo）同步覆盖核心体验",
        userMoment: "离开电脑在手机上也能零跳转批审批、发图片、看惯性小环卡与互参双栏卡",
        utAction: "clients/app 与桌面端保持四分区架构与核心交互一致，经加密中继随时处理",
        guardrail: "手机端尤其克制：一屏只放最关键动作，不堆配置噪音",
      },
    ],
  },
];

function emptyCounts(): StatusCounts {
  return {
    total: 0,
    verified: 0,
    partial: 0,
    gap: 0,
    idea: 0,
    lived: 0,
    untested: 0,
    friction: 0,
    fresh: 0,
    drifted: 0,
    broken: 0,
    unmapped: 0,
  };
}

export function summarizeStories(list: readonly CheckedStory[]): StatusCounts {
  const c = emptyCounts();
  c.total = list.length;
  for (const s of list) {
    if (s.status === "verified") c.verified++;
    else if (s.status === "partial") c.partial++;
    else if (s.status === "gap") c.gap++;
    else if (s.status === "idea") c.idea++;

    if (s.livedStatus === "lived") c.lived++;
    else if (s.livedStatus === "friction") c.friction++;
    else c.untested++;

    if (s.health === "fresh") c.fresh++;
    else if (s.health === "drifted") c.drifted++;
    else if (s.health === "broken") c.broken++;
    else if (s.health === "unmapped") c.unmapped++;
  }
  return c;
}

function pct(n: number): number {
  return Math.round(n * 100);
}

export function computeGravityBalance(stories: readonly CheckedStory[]): GravityBalance {
  const totalStories = stories.length;
  const workBase = stories.filter((s) => s.ring === "办" || s.ring === "底座");
  const innerRings = stories.filter((s) => s.ring === "读" || s.ring === "参" || s.ring === "觉" || s.ring === "改");

  const workBaseCount = workBase.length;
  const workBaseShare = totalStories > 0 ? workBaseCount / totalStories : 0;
  const innerRingsCount = innerRings.length;
  const innerRingsVerified = innerRings.filter((s) => s.status === "verified").length;
  const innerRingsLived = innerRings.filter((s) => s.livedStatus === "lived").length;
  const innerRingsLivedRate = innerRingsCount > 0 ? innerRingsLived / innerRingsCount : 0;
  const innerRingsFriction = innerRings.filter((s) => s.livedStatus === "friction").length;

  const totalVerified = stories.filter((s) => s.status === "verified").length;
  const totalLived = stories.filter((s) => s.livedStatus === "lived").length;
  const codeVsLivedGap = Math.max(0, totalVerified - totalLived);

  const workSkewed = totalStories > 0 && workBaseShare >= 0.4;
  const innerLow = innerRingsCount > 0 && innerRingsLivedRate < 0.35;
  const fakeGreenHigh = totalVerified > 0 && totalLived < totalVerified * 0.4;

  let level: GravityBalance["level"] = "balanced";
  let headline = "";
  let detail = "";

  if ((workSkewed && innerLow) || (innerRingsCount > 0 && innerRingsLived === 0)) {
    level = "skewed";
    headline = `重心偏移提醒：「办+底座」占 ${pct(workBaseShare)}%（${workBaseCount}/${totalStories}），「读/参/觉/改」生活跑通 ${innerRingsLived}/${innerRingsCount}（${pct(innerRingsLivedRate)}%）`;
    detail =
      codeVsLivedGap > 0
        ? `当前代码就绪 ${totalVerified}/${totalStories}，但生活真跑通仅 ${totalLived}/${totalStories}（落差 ${codeVsLivedGap} 条）；谨防单测绿掩盖体验断层或滑向工程/办公工作台，优先跑通读/参/觉/改真实日常闭环。`
        : "「读/参/觉/改」核心自修环尚未在真实生活里跑通，请以 00-why.md 主线优先实测。";
  } else if (workSkewed || innerLow || innerRingsFriction > 0 || fakeGreenHigh) {
    level = "watch";
    headline = `重心观察：「办+底座」占 ${pct(workBaseShare)}%（${workBaseCount}/${totalStories}），「读/参/觉/改」生活跑通 ${innerRingsLived}/${innerRingsCount}（${pct(innerRingsLivedRate)}%）`;
    detail =
      innerRingsFriction > 0
        ? `核心自修四环有 ${innerRingsFriction} 条处于「真用别扭」，且代码就绪与生活跑通相差 ${codeVsLivedGap} 条；下一轮优先消解真实体感摩擦。`
        : `代码就绪 ${totalVerified}/${totalStories}，生活跑通 ${totalLived}/${totalStories}；办事作为基本功已成形，注意把重心继续拉向真实自修体验。`;
  } else {
    level = "balanced";
    headline = `重心均衡：「办+底座」占 ${pct(workBaseShare)}%（${workBaseCount}/${totalStories}），「读/参/觉/改」生活跑通 ${innerRingsLived}/${innerRingsCount}（${pct(innerRingsLivedRate)}%）`;
    detail = `代码就绪 ${totalVerified}/${totalStories} 与生活真跑通 ${totalLived}/${totalStories} 同步推进，持续以「谁先看见」检验是否真在帮人离苦增清明。`;
  }

  return {
    totalStories,
    workBaseCount,
    workBaseShare,
    innerRingsCount,
    innerRingsVerified,
    innerRingsLived,
    innerRingsLivedRate,
    innerRingsFriction,
    totalVerified,
    totalLived,
    codeVsLivedGap,
    level,
    headline,
    detail,
  };
}

function classifySourceCodeState(c: StatusCounts): SourceCodeState {
  if (c.total === 0) return "blocked";
  if (c.verified === c.total) return "ready";
  if (c.verified > 0 || c.partial > 0) return "partial";
  return "blocked";
}

function classifySourceLivedState(c: StatusCounts): SourceLivedState {
  if (c.total === 0) return "untested";
  if (c.friction > 0) return "friction";
  if (c.lived === c.total) return "flowing";
  if (c.lived > 0) return "partial";
  return "untested";
}

function buildDriftChecks(stories: readonly CheckedStory[], gravity: GravityBalance): DriftCheckQuestion[] {
  const byId = new Map(stories.map((s) => [s.id, s]));
  const antiKpiIds = ["US-03", "US-11", "US-26"];
  const antiKpiStories = antiKpiIds.map((id) => byId.get(id)).filter((x): x is CheckedStory => Boolean(x));
  const antiKpiReady = antiKpiStories.filter((s) => s.status === "verified").length;
  const antiKpiLived = antiKpiStories.filter((s) => s.livedStatus === "lived").length;

  const stepBackStories = stories.filter((s) => s.ring === "觉" || s.ring === "改");
  const stepBackLived = stepBackStories.filter((s) => s.livedStatus === "lived").length;
  const stepBackFriction = stepBackStories.filter((s) => s.livedStatus === "friction").length;

  const frictionTotal = stories.filter((s) => s.livedStatus === "friction").length;
  const untestedVerified = stories.filter((s) => s.status === "verified" && s.livedStatus !== "lived").length;

  return [
    {
      id: "DC-1",
      ref: "§0.1 · §0.2",
      title: "离苦增清明 vs 重型工作台",
      question: "这一轮改动是在帮用户少一点苦、多一点清明，还是在造一个越来越重的工程/办公工作台？",
      signalLabel: `办+底座占比 ${pct(gravity.workBaseShare)}%（${gravity.workBaseCount}/${gravity.totalStories}）`,
      signalTone: gravity.workBaseShare >= 0.45 ? "danger" : gravity.workBaseShare >= 0.38 ? "warn" : "ok",
    },
    {
      id: "DC-2",
      ref: "§0.5 · §0.7",
      title: "零打分、零 KPI 与零鸡汤",
      question: "有没有滑向效率打分、采纳率看板、打卡式修行模块，或每日运势/鸡汤语录推送？",
      signalLabel:
        antiKpiStories.length > 0
          ? `守门故事代码齐 ${antiKpiReady}/${antiKpiStories.length} · 生活通 ${antiKpiLived}/${antiKpiStories.length}`
          : "按 §0.5 / §0.7 逐条核对",
      signalTone: antiKpiStories.length > 0 && antiKpiLived === antiKpiStories.length ? "ok" : "warn",
    },
    {
      id: "DC-3",
      ref: "§0.4 · §0.5",
      title: "退后原则与「谁先看见」",
      question: "是在朝「退后、让用户自己先看见」走，还是让用户越来越等系统替自己做判断？",
      signalLabel: `觉/改环生活跑通 ${stepBackLived}/${stepBackStories.length}${stepBackFriction ? ` · ${stepBackFriction} 别扭` : ""}`,
      signalTone:
        stepBackStories.length > 0 && stepBackLived === stepBackStories.length
          ? "ok"
          : stepBackFriction > 0 || stepBackLived === 0
            ? "danger"
            : "warn",
    },
    {
      id: "DC-4",
      ref: "§0.3 · §0.4",
      title: "戳破假绿 · 主动看克制说与放下",
      question: "标绿的功能是真在生活里跑顺了还是只过了单测？能否随时「放下」、不用过去的你框现在？",
      signalLabel: `代码绿未真跑 ${untestedVerified} 条 · 真用别扭 ${frictionTotal} 条`,
      signalTone: frictionTotal > 0 ? "danger" : untestedVerified > 0 ? "warn" : "ok",
    },
  ];
}

function cleanMdInline(s: string): string {
  return s.replace(/\*\*(.+?)\*\*/g, "$1").trim();
}

export function parseDecisionsMarkdown(livingDir: string): DecisionsDigest {
  const filePath = join(livingDir, "decisions.md");
  if (!existsSync(filePath)) {
    return { sourceExists: false, productDecisions: [], workflowDecisions: [], redLines: [] };
  }
  const text = readFileSync(filePath, "utf8");
  const lines = text.split("\n");
  const productDecisions: DecisionRecord[] = [];
  const workflowDecisions: DecisionRecord[] = [];
  const redLines: RedLineRule[] = [];

  let section: "none" | "workflow" | "product" | "redlines" = "none";
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("## ")) {
      if (line.includes("工作流")) section = "workflow";
      else if (line.includes("产品与执行") || line.includes("策略拍板")) section = "product";
      else if (line.includes("红线") || line.includes("愿景")) section = "redlines";
      else section = "none";
      continue;
    }

    if ((section === "workflow" || section === "product") && line.startsWith("|")) {
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      if (cells.length < 4) continue;
      const id = cleanMdInline(cells[0] ?? "");
      if (!id || id === "编号" || /^-+$/.test(id)) continue;
      const rec: DecisionRecord = {
        id,
        date: cleanMdInline(cells[1] ?? ""),
        kind: section === "product" ? "product" : "workflow",
        decision: cleanMdInline(cells[2] ?? ""),
        rationale: cleanMdInline(cells[3] ?? ""),
      };
      if (section === "product") productDecisions.push(rec);
      else workflowDecisions.push(rec);
      continue;
    }

    if (section === "redlines") {
      const m = line.match(/^(\d+)\.\s+\*\*(.+?)\*\*[：:]\s*(.+)$/);
      if (m && m[1] && m[2] && m[3]) {
        redLines.push({
          index: Number(m[1]),
          title: m[2].trim(),
          detail: m[3].trim(),
        });
      }
    }
  }

  return { sourceExists: true, productDecisions, workflowDecisions, redLines };
}

export function buildStoriesModel(stories: readonly CheckedStory[], livingDir: string): VerifiedStoriesModel {
  const byId = new Map(stories.map((s) => [s.id, s]));

  const surfaces: SurfaceSpec[] = SURFACE_DEFS.map((def) => {
    const matched = stories.filter((s) => s.surface === def.id);
    return {
      ...def,
      counts: summarizeStories(matched),
      storyIds: matched.map((s) => s.id),
    };
  });

  const rings: RingSpec[] = RING_DEFS.map((def) => {
    const matched = stories.filter((s) => s.ring === def.id);
    return {
      ...def,
      counts: summarizeStories(matched),
      storyIds: matched.map((s) => s.id),
    };
  });

  const gravity = computeGravityBalance(stories);

  const missingSourceSet = new Set<string>();
  const understandingSources: UnderstandingSource[] = UNDERSTANDING_SOURCE_DEFS.map((def) => {
    const matched: CheckedStory[] = [];
    const missingStoryIds: string[] = [];
    for (const sid of def.declaredStoryIds) {
      const hit = byId.get(sid);
      if (hit) matched.push(hit);
      else {
        missingStoryIds.push(sid);
        missingSourceSet.add(sid);
      }
    }
    const counts = summarizeStories(matched);
    return {
      id: def.id,
      title: def.title,
      section: def.section,
      watches: def.watches,
      mechanism: def.mechanism,
      boundary: def.boundary,
      declaredStoryIds: [...def.declaredStoryIds],
      storyIds: matched.map((s) => s.id),
      missingStoryIds,
      counts,
      codeState: classifySourceCodeState(counts),
      livedState: classifySourceLivedState(counts),
    };
  });

  const driftChecks = buildDriftChecks(stories, gravity);

  const matrix: MatrixCell[] = [];
  for (const surface of SURFACE_ORDER) {
    for (const ring of RING_ORDER) {
      const matched = stories.filter((s) => s.surface === surface && s.ring === ring);
      matrix.push({
        surface,
        ring,
        storyIds: matched.map((s) => s.id),
        counts: summarizeStories(matched),
      });
    }
  }

  const missingSet = new Set<string>();
  const coveredSet = new Set<string>();
  let totalJourneySteps = 0;
  let linkedJourneySteps = 0;

  const journeys: UserJourney[] = JOURNEY_DEFS.map((def) => {
    const missingStoryIds: string[] = [];
    let gapCount = 0;
    let partialCount = 0;
    let livedCount = 0;
    let frictionCount = 0;
    let driftedCount = 0;

    const steps: JourneyStep[] = def.steps.map((st) => {
      totalJourneySteps++;
      const found = byId.get(st.storyId);
      if (!found) {
        missingStoryIds.push(st.storyId);
        missingSet.add(st.storyId);
        return {
          ...st,
          found: false,
          status: "missing",
          livedStatus: "missing",
          health: "missing",
          issue: "",
          codeRefs: [],
        };
      }
      linkedJourneySteps++;
      coveredSet.add(found.id);
      if (found.status === "gap" || found.status === "idea") gapCount++;
      else if (found.status === "partial") partialCount++;
      if (found.livedStatus === "lived") livedCount++;
      else if (found.livedStatus === "friction") frictionCount++;
      if (found.health === "drifted" || found.health === "broken") driftedCount++;

      return {
        ...st,
        surface: found.surface,
        ring: found.ring,
        found: true,
        status: found.status,
        livedStatus: found.livedStatus,
        health: found.health,
        issue: found.issue,
        codeRefs: found.checkedCodeRefs.map((r) => ({
          file: r.file,
          symbol: r.symbol,
          line: r.line,
          ok: r.exists && r.symbolFound !== false,
          drifted: r.commitsSinceVerified > 0,
        })),
      };
    });

    return {
      id: def.id,
      category: def.category,
      title: def.title,
      subtitle: def.subtitle,
      trigger: def.trigger,
      outcome: def.outcome,
      toneHighlight: def.toneHighlight,
      steps,
      gapCount,
      partialCount,
      livedCount,
      frictionCount,
      driftedCount,
      missingStoryIds,
    };
  });

  const uncoveredStoryIds = stories.map((s) => s.id).filter((id) => !coveredSet.has(id));

  return {
    northStar: { ...NORTH_STAR },
    surfaces,
    rings,
    gravity,
    understandingSources,
    driftChecks,
    matrix,
    journeys,
    decisions: parseDecisionsMarkdown(livingDir),
    verification: {
      totalJourneySteps,
      linkedJourneySteps,
      missingStoryIds: [...missingSet],
      coveredStoryIds: [...coveredSet],
      uncoveredStoryIds,
      missingSourceStoryIds: [...missingSourceSet],
    },
  };
}
