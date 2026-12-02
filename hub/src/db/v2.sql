-- v2 (#107): 事 ↔ 知识库实体的绑定，办事页和知识库按同一件事串成一条时间线（DESIGN §读3.1）。
-- 实体本身在节点的 kb.sqlite 里，这里只记 id 和绑定时的名字（节点离线也能显示）。
CREATE TABLE matter_kb(
  matter_id INTEGER NOT NULL,
  entity_id TEXT NOT NULL,           -- KB 实体 id（ent:repo:app 这类）
  entity_name TEXT,
  by TEXT NOT NULL,                  -- owner@client | owner@cli
  created_at INTEGER NOT NULL,
  PRIMARY KEY(matter_id, entity_id)
) STRICT;
CREATE INDEX matter_kb_entity ON matter_kb(entity_id);
