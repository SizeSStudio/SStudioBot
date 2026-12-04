-- v5 (#195): 任务表可选存储最新规范化分步骤清单 JSON（PlanStep[]），整表覆盖不按条刷屏历史。
ALTER TABLE tasks ADD COLUMN steps_json TEXT;
