-- v4 (#189): 线程表可选绑定专项幕僚 ID（config/specialists.yaml），支持侧栏直连专项角色会话。
ALTER TABLE threads ADD COLUMN specialist_id TEXT;
