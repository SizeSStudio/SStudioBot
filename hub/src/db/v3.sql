-- v3 (#117): 胶水层行为全过程只追加审计账本（Action Trace）：入队、路由、守卫拦截、执行、回执全链路留痕。
-- 严禁写入密钥、token、生辰全文或 self/ 私人正文；只存安全脱敏后的摘要、阻断原因与实体引用。
CREATE TABLE action_traces(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trace_id TEXT NOT NULL,            -- 一次业务链路追踪 id（triage:*|push:*|approval:*|lens:*|task:*|guard:*）
  category TEXT NOT NULL,            -- triage|push|approval|lens|task|guard
  actor TEXT,                        -- 执行器、模块或通道（agy|claude|feishu|fcm|commandGuard|agy-permission|scheduler…）
  stage TEXT NOT NULL,               -- 阶段名（observe|skip|classify|reaction_close|enqueue|quiet_defer|route|deliver|draft|decide|ready_check|execute|dispatch|waiting_node|gate|finish|check…）
  status TEXT NOT NULL,              -- queued|running|blocked|done|failed
  summary TEXT NOT NULL,             -- 一行脱敏摘要
  reason TEXT,                       -- 判定/路由/跳过依据（脱敏）
  blocker_reason TEXT,               -- queued/blocked/failed 必填的结构化阻断或失败原因
  action_hint TEXT,                  -- 可选一键处理入口（settings:models|settings:connectors|settings:config|settings:config:<file>|settings:devices|settings:jobs）
  duration_ms INTEGER,               -- 本阶段耗时（毫秒）
  refs_json TEXT,                    -- 关联实体引用 JSON 数组，如 ["event:12","approval:5","task:t3"]
  detail_json TEXT,                  -- 轻量脱敏结构化补充字段（不存密钥或私人正文）
  ts INTEGER NOT NULL
) STRICT;
CREATE INDEX action_traces_ts ON action_traces(ts);
CREATE INDEX action_traces_trace ON action_traces(trace_id, id);
CREATE INDEX action_traces_cat_ts ON action_traces(category, ts);
CREATE INDEX action_traces_status_ts ON action_traces(status, ts);
