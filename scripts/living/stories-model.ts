// Structured Product, Story & Tone Review model for UnTread (Pin 2).
// Derives live surface/ring coverage, end-to-end user journeys, and parsed decisions.md
// strictly from real checked stories and local living governance files (no invented numbers).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckedStory, StoryEntry } from "../stories-check.ts";

export type SurfaceId = StoryEntry["surface"];
export type RingId = StoryEntry["ring"];

export type StatusCounts = {
  total: number;
  verified: number;
  partial: number;
  gap: number;
  idea: number;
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
  health: CheckedStory["health"] | "missing";
  issue: string;
  codeRefs: { file: string; symbol?: string; line: number | null; ok: boolean; drifted: boolean }[];
};

export type UserJourney = {
  id: string;
  title: string;
  subtitle: string;
  trigger: string;
  outcome: string;
  toneHighlight: string;
  steps: JourneyStep[];
  gapCount: number;
  partialCount: number;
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
  surfaces: SurfaceSpec[];
  rings: RingSpec[];
  matrix: MatrixCell[];
  journeys: UserJourney[];
  decisions: DecisionsDigest;
  verification: {
    totalJourneySteps: number;
    linkedJourneySteps: number;
    missingStoryIds: string[];
  };
};

export const SURFACE_ORDER: readonly SurfaceId[] = ["对话", "办事", "回看", "自己", "系统与渠道"];
export const RING_ORDER: readonly RingId[] = ["办", "读", "参", "觉", "改", "分寸", "底座"];

type SurfaceDef = Omit<SurfaceSpec, "counts" | "storyIds">;
type RingDef = Omit<RingSpec, "counts" | "storyIds">;

const SURFACE_DEFS: readonly SurfaceDef[] = [
  {
    id: "对话",
    shortName: "对话",
    tagline: "主交互入口 · 放手办事与克制陪伴",
    role: "用户直接说话、贴图、派本机活、零跳转批审批与收看晨间「今日留意」的主场。",
    primaryRings: ["办", "觉", "分寸"],
    guardrail: "用户亲手轮次放手干活（PD-01）；对外发消息必走 L2 审批；情绪低落时先陪着、不绕着苦转。",
  },
  {
    id: "办事",
    shortName: "办事",
    tagline: "事的统筹面 · 起局、分拣与轻派活",
    role: "把飞书/邮件事件流、长周期「事（Matter）」和本机/远端编码节点收口在一处统筹推进。",
    primaryRings: ["办", "读"],
    guardrail: "编码 UI 保持轻（重度 diff 跳 IDE/PR）；发心和方向由用户拍板，建议不是安排。",
  },
  {
    id: "回看",
    shortName: "回看",
    tagline: "照见与互参面 · 时间线、KB 与分歧裁决",
    role: "无需手写日记自动沉淀时间线，把事实、KB Claims、人物原话与断网镜头并排对照，集中呈现「对不上」。",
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
    tagline: "隐形可靠底座 · 常驻服务、多端与安全硬线",
    role: "7×24 本机 launchd 常驻后端、移动端同步、严格权限隔离与 D 级安全红线守门。",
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
    principle: "替用户扛掉烦心事本身就在离苦；办事过程也是看见习气最真实的窗口。",
  },
  {
    id: "读",
    title: "读 · 带证据读懂",
    layer: "cycle",
    subtitle: "主动看、每条说得出出处",
    principle: "从办事、日常、他人原话与联邦 KB 主动读懂，所有理解可见、可改、可删、可回滚。",
  },
  {
    id: "参",
    title: "参 · 多视角互参",
    layer: "cycle",
    subtitle: "对不上的地方最值得看",
    principle: "事实、身体、断网镜头与原话并排对照，分清分歧留给人裁决，不投票、不判死。",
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
    principle: "常驻后端无感复用、密钥只写不读、self/ 硬隔离、对外发送 L2 审批、D 级用户亲批。",
  },
];

type JourneyDef = {
  id: string;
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

const JOURNEY_DEFS: readonly JourneyDef[] = [
  {
    id: "daily-work-loop",
    title: "日常对话、飞书读文档与 L2 审批外发",
    subtitle: "检验「办 + 读 + 分寸」最高频的实战闭环——是否真能像本地工具一样干活又不失出口闸门",
    trigger: "用户在桌面端或飞书私聊贴截图/发飞书云文档链接，或工作群有人 @ 催办",
    outcome: "UT 自动分拣消息、直连本机 CLI/MCP 读正文并完成审核，草稿就地展开 L2 审批卡由用户点头发出",
    toneHighlight: "用户亲手轮次默认 bold + 无 sandbox 放手干活（PD-01）；对外以用户名义发信必过 L2 审批，若用户已亲回则旧卡自动作废",
    steps: [
      {
        storyId: "US-01",
        surface: "对话",
        ring: "办",
        title: "主对话图文直连 agy acp",
        userMoment: "在主对话贴报错截图或拖文档发需求",
        utAction: "附件上传 Hub blobs/ 编码为原生 ACP 块，流式直出结论并安静折叠工具调用",
        guardrail: "默认说透不敷衍；禁渲染原始 HTML 或加载远程资源",
      },
      {
        storyId: "US-04",
        surface: "办事",
        ring: "读",
        title: "飞书群自动分拣与草稿起草",
        userMoment: "忙时不想翻几十个群，只盯真要自己回的事",
        utAction: "Observer 只读拉取授权群，Triage 分拣为归档/通知/起草并呈现健康态",
        guardrail: "默认只读起步；草稿绝不私发，用户亲手回复即作废",
      },
      {
        storyId: "US-20",
        surface: "对话",
        ring: "办",
        title: "本机放手干活（读文档 / 调 CLI）",
        userMoment: "丢一篇飞书文档链接或指派本机仓库排查、脚本运行",
        utAction: "用户亲手轮次默认 bold + sandbox:false，直调 lark-cli / MCP / 任意目录干活",
        guardrail: "除非用户显式配 review 规则不做默认拦截；守 4 条零摩擦硬底线",
      },
      {
        storyId: "US-02",
        surface: "对话",
        ring: "分寸",
        title: "零跳转就地处理 L2 审批卡",
        userMoment: "聊着天顺手把关对外回复草稿或显式 review 请求",
        utAction: "仅在有待办时浮出暖琥珀收纳条，原地编辑草稿 → 保存并批准/拒绝",
        guardrail: "无待办零占位；以用户名义发出的每一句都必须用户点头",
      },
    ],
  },
  {
    id: "matter-to-review",
    title: "大事起局、轻派编码节点与事心复盘",
    subtitle: "检验「办 → 读 → 觉」长周期推进闭环——保持编码 UI 轻、把注意力留在统筹与觉察",
    trigger: "面对牵扯多方的重要事项，或要把明确改动交给 Mac 编码节点处理",
    outcome: "循序渐进理顺 Matter、轻量派活给独立 worktree 节点、自动沉淀时间线并完成先问后说的周期复盘",
    toneHighlight: "建议不是安排（发心由用户定）；编码 UI 保持轻不卷全量 diff；复盘记录「谁先看见」不抢功",
    steps: [
      {
        storyId: "US-05",
        surface: "办事",
        ring: "办",
        title: "循序起局与推进「事（Matter）」",
        userMoment: "理顺重要事项的发心、事实盘点、关键人与检查点",
        utAction: "按起局步骤对话澄清，在办事页按「等你 → 新进展 → 进行中 → 搁置」排序",
        guardrail: "不一口气倾倒长问卷；不替用户做决定",
      },
      {
        storyId: "US-06",
        surface: "办事",
        ring: "办",
        title: "轻派编码节点独立 worktree 执行",
        userMoment: "把代码改动派给本机 Claude / Codex / ACP 并把关进度",
        utAction: "Hub TaskEngine 经加密链路派发节点，前台只呈现状态摘要与一键跳 IDE/PR",
        guardrail: "严格守住「编码 UI 保持轻」，不在 App 内堆重型代码编辑器",
      },
      {
        storyId: "US-07",
        surface: "回看",
        ring: "读",
        title: "零手动记日记的自动时间线",
        userMoment: "回头看这周办了什么事、改了哪些草稿、精力如何起伏",
        utAction: "自动聚合对话原话、事项进展、审批痕迹与任务，按日/周/月排开可溯源",
        guardrail: "如实呈事实，不打分、不生成焦虑型效率 KPI",
      },
      {
        storyId: "US-10",
        surface: "回看",
        ring: "觉",
        title: "先问后说的周期复盘",
        userMoment: "周/月收尾对照上期冻结前瞻与本期事实",
        utAction: "并排摆前瞻与事实，先温和问用户感受，再补 UT 视角并记「谁先看见」",
        guardrail: "退后原则：用户已看见的不重复说教，避免访谈机器人感",
      },
    ],
  },
  {
    id: "crosscheck-disagreements",
    title: "联邦查证、人物脉络与三类「对不上」互参",
    subtitle: "检验「读 → 参」核心差异化闭环——让事实、知识库、他人原话与镜头同桌对照，由人裁决",
    trigger: "面临关键抉择、关系摩擦，或想确认 UT 引用的历史结论与自我判断有没有冲突",
    outcome: "从联邦 KB 查清出处、回看人物历史原话、并排对照断网镜头与事实，集中消解三类「对不上」分歧",
    toneHighlight: "对不上的地方最值得看；不投票、不让镜头当裁判、不借分析他人贴冷冰冰标签",
    steps: [
      {
        storyId: "US-09",
        surface: "回看",
        ring: "读",
        title: "内置联邦 KB 与 Claims 核验",
        userMoment: "确认本地仓库/资料里的原始出处或搜某主题主张",
        utAction: "经加密通道请求本机 KB 节点检索与筛选 Claims，离线优雅回落 memory_search",
        guardrail: "每条理解说得出原始出处；按会话可见性严格隔离 personal 域",
      },
      {
        storyId: "US-19",
        surface: "回看",
        ring: "读",
        title: "人物三层档案与因缘图谱",
        userMoment: "复盘关系摩擦时核对对方历史原话与关联事项，看有没有误解",
        utAction: "按需调取 /api/v1/persons 与 /api/v1/graph 呈现事实脉络与重复别名合并",
        guardrail: "看别人说的话仍是为自修；绝不对亲友私聊做冷冰冰性格画像",
      },
      {
        storyId: "US-08",
        surface: "回看",
        ring: "参",
        title: "多视角互参对照（断网镜头 + 事实）",
        userMoment: "把事实痕迹、身体节律、紫微/六爻/八字与自己原话摆上同一张桌",
        utAction: "Lens 断网产出参考解读，双栏对照卡高亮「对得上 / 对不上」",
        guardrail: "凶象不说死，健康/法律/大额钱财必附事实层面理性建议",
      },
      {
        storyId: "US-17",
        surface: "回看",
        ring: "参",
        title: "集中呈现三类「对不上」由人拍板",
        userMoment: "一眼看清自己说的和做的、旧认知与新事实、挂起提案的分歧",
        utAction: "回看页接入 /api/v1/disagreements 安静汇总并标出处日期，表态后消解",
        guardrail: "不推打扰、不投票、不代裁决，放在「看」里等用户定夺",
      },
    ],
  },
  {
    id: "habit-and-dream",
    title: "夜间 Dream 透明整理、两段式惯性陪改与隔离底线",
    subtitle: "检验「读 → 改 + 底座」自修与信任闭环——绝不强行打卡、一切理解可否决可回滚",
    trigger: "日常积累多次改稿/对话痕迹后，UT 在夜间整理理解或浮出重复习气候选",
    outcome: "次日可审 Dream diff 并一键否决/回滚；惯性默认「仅看见」，经用户认可才轻提醒、顺了即「放下」",
    toneHighlight: "叫不醒装睡的人；不拿过去的你框现在的你；self/ 与密钥零外泄",
    steps: [
      {
        storyId: "US-12",
        surface: "自己",
        ring: "读",
        title: "夜间 Dream 整理与一键否决回滚",
        userMoment: "早上查 UT 昨晚往个人理解里写了什么，不贴切的立刻否掉",
        utAction: "按硬边界引日志行整理并逐处 commit；透明陈列学到的理解，支持否决与按 SHA 回滚",
        guardrail: "他人原话永标「X 说」不混成自己立场；理解可见、可改、可删",
      },
      {
        storyId: "US-11",
        surface: "自己",
        ring: "改",
        title: "两段式「惯性小环卡」与随时放下",
        userMoment: "看到自己反复出现的反应模式，自己决定要不要改",
        utAction: "初始态「仅看见」零打扰；亲手点「认可，我想改」解锁送一程轻提醒，顺了即放下",
        guardrail: "绝不未经同意提醒，久无新证据自动淡出，绝不贴终身标签",
      },
      {
        storyId: "US-14",
        surface: "系统与渠道",
        ring: "底座",
        title: "隐私硬隔离与 D 级安全红线",
        userMoment: "在群聊、定时任务或自演化过程中确信隐私与权限底线不被突破",
        utAction: "self/ 与生辰硬隔离仅用户主会话可见；RSI 引擎拦截一切 D 级越权提案",
        guardrail: "密钥只写不读；权限/预算/auto/沙箱改动一律留给用户亲批",
      },
    ],
  },
  {
    id: "tone-and-measure",
    title: "晨间轻留意、情绪低谷陪伴、口吻校准与跨端常驻",
    subtitle: "检验「觉 + 分寸 + 底座」日常温度闭环——安静不打扰、接得住情绪、口吻越处越合拍",
    trigger: "清晨打开 UT、遇到糟心事卡壳、觉得口吻太客气/太直，或离开电脑切到手机",
    outcome: "克制晨间留意、低谷稳稳接住不说教、透明微调 VOICE.md，且本机 7×24 常驻与移动端齐步体验",
    toneHighlight: "禁每日运势与鸡汤语录；不绕着苦转；称谓一律用「用户」不用「主人」（PD-02）",
    steps: [
      {
        storyId: "US-03",
        surface: "对话",
        ring: "觉",
        title: "克制晨间「今日留意」",
        userMoment: "早上快速扫一眼今天真要留神的事和昨夜压下的通知",
        utAction: "代码层先攒事实与前瞻，对话顶折叠呈现简短「今日留意」",
        guardrail: "严禁每日运势与鸡汤；昨夜超静默配额的通知统一收拢不半夜打扰",
      },
      {
        storyId: "US-16",
        surface: "对话",
        ring: "分寸",
        title: "低谷或卡壳时「先陪着、不绕苦」",
        userMoment: "刚经历糟心事想发泄或卡住，不想听大道理或 10 条待办",
        utAction: "先稳稳接住情绪、少说多听；再提痛处必须带新事实/新角度或极小一步",
        guardrail: "绝不说教、不端佛学腔、不拿模板安慰敷衍（待建回归评测集）",
      },
      {
        storyId: "US-18",
        surface: "自己",
        ring: "分寸",
        title: "查阅、按月微调并回滚 VOICE.md",
        userMoment: "觉得 UT 最近说话太客气或太冲，想看清并亲手调两句",
        utAction: "在「自己」页透明查阅/编辑 VOICE.md 并支持按 commit 回滚",
        guardrail: "口吻按人调、默认说透不保守，且仅在个人主对话与桌面端可见",
      },
      {
        storyId: "US-13",
        surface: "系统与渠道",
        ring: "底座",
        title: "本机常驻后端 + 移动端齐步（US-15）",
        userMoment: "关掉桌面窗口仍保持后台在线，出门在手机上也能处理审批与看卡片",
        utAction: "launchd 常驻 relay/hub/node 无感复用；移动端逐步补齐 M3–M5 核心交互",
        guardrail: "隐形可靠基础设施，移动端一屏只放最关键动作不堆噪音",
      },
    ],
  },
];

function emptyCounts(): StatusCounts {
  return { total: 0, verified: 0, partial: 0, gap: 0, idea: 0, fresh: 0, drifted: 0, broken: 0, unmapped: 0 };
}

function summarizeStories(list: readonly CheckedStory[]): StatusCounts {
  const c = emptyCounts();
  c.total = list.length;
  for (const s of list) {
    if (s.status === "verified") c.verified++;
    else if (s.status === "partial") c.partial++;
    else if (s.status === "gap") c.gap++;
    else if (s.status === "idea") c.idea++;

    if (s.health === "fresh") c.fresh++;
    else if (s.health === "drifted") c.drifted++;
    else if (s.health === "broken") c.broken++;
    else if (s.health === "unmapped") c.unmapped++;
  }
  return c;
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
  let totalJourneySteps = 0;
  let linkedJourneySteps = 0;

  const journeys: UserJourney[] = JOURNEY_DEFS.map((def) => {
    const missingStoryIds: string[] = [];
    let gapCount = 0;
    let partialCount = 0;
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
          health: "missing",
          issue: "",
          codeRefs: [],
        };
      }
      linkedJourneySteps++;
      if (found.status === "gap" || found.status === "idea") gapCount++;
      else if (found.status === "partial") partialCount++;
      if (found.health === "drifted" || found.health === "broken") driftedCount++;

      return {
        ...st,
        surface: found.surface,
        ring: found.ring,
        found: true,
        status: found.status,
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
      title: def.title,
      subtitle: def.subtitle,
      trigger: def.trigger,
      outcome: def.outcome,
      toneHighlight: def.toneHighlight,
      steps,
      gapCount,
      partialCount,
      driftedCount,
      missingStoryIds,
    };
  });

  return {
    surfaces,
    rings,
    matrix,
    journeys,
    decisions: parseDecisionsMarkdown(livingDir),
    verification: {
      totalJourneySteps,
      linkedJourneySteps,
      missingStoryIds: [...missingSet],
    },
  };
}
