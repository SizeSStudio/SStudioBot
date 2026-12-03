import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import {
  browseTarget,
  dispatchKbTool,
  getDocumentOutline,
  openDb,
  readChunk,
  searchKb,
} from "../src/index.ts";
import { cjkTokenize, estimateTokens, uniqueQueryTokens } from "../src/tokenize.ts";

function insertDocWithSections(
  db: DatabaseSync,
  doc: {
    id: string;
    domain: string;
    entityId?: string | null;
    title: string;
    summary?: string;
    uri?: string;
    sections: { heading: string; text: string }[];
  },
): number[] {
  const fullText = doc.sections.map((s) => `## ${s.heading}\n${s.text}`).join("\n\n");
  db.prepare(`
    INSERT INTO artifacts(id, kind, category, domain, entity_id, mount_id, uri, title, summary, mtime, bytes, parsed_chars, headings_json, sensitivity)
    VALUES (?, 'markdown', 'repo_doc', ?, ?, 'm1', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    doc.id,
    doc.domain,
    doc.entityId ?? null,
    doc.uri ?? `/tmp/fictional/${doc.id}.md`,
    doc.title,
    doc.summary ?? doc.title,
    Date.now(),
    fullText.length,
    fullText.length,
    JSON.stringify(doc.sections.map((s) => s.heading)),
    doc.domain.startsWith("work:") ? "public_work" : "standard",
  );

  const insChunk = db.prepare(
    "INSERT INTO chunks(artifact_id, domain, entity_id, ord, heading, raw_text, est_tokens) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const insFts = db.prepare("INSERT INTO chunks_fts(rowid, heading_tok, body_tok) VALUES (?, ?, ?)");
  const cids: number[] = [];
  let ord = 0;
  for (const sec of doc.sections) {
    // Mirror ingest/writer.ts 1800-char stride / 2000-char chunking for large sections
    for (let start = 0; start < sec.text.length; start += 1800) {
      const piece = sec.text.slice(start, start + 2000);
      const r = insChunk.run(doc.id, doc.domain, doc.entityId ?? null, ord++, sec.heading, piece, estimateTokens(piece));
      const cid = Number(r.lastInsertRowid);
      insFts.run(cid, cjkTokenize(`${doc.title} ${sec.heading}`), cjkTokenize(piece));
      cids.push(cid);
    }
  }
  return cids;
}

describe("kb bilingual tokenizer (tokenize.ts)", () => {
  it("tokenizes mixed Chinese/English text into lowercase ASCII words and overlapping CJK bigrams", () => {
    const out = cjkTokenize("Noise-NK 协议 v2.1 加密握手与 SQLite_WAL 并发");
    assert.equal(out, "noise-nk v2.1 sqlite_wal 协议 加密 密握 握手 手与 并发");

    // Single CJK character is preserved intact; single ASCII character is dropped by 2+ char word rule
    assert.equal(cjkTokenize("水 a b"), "水");
    assert.equal(cjkTokenize("   !!! ??? "), "");
  });

  it("uniqueQueryTokens deduplicates tokens and caps at 32", () => {
    const repeated = "alpha beta alpha beta 中文测试 中文测试";
    assert.deepEqual(uniqueQueryTokens(repeated), ["alpha", "beta", "中文", "文测", "测试"]);

    const many = Array.from({ length: 60 }, (_, i) => `tok${i}`).join(" ");
    const capped = uniqueQueryTokens(many);
    assert.equal(capped.length, 32);
    assert.equal(capped[0], "tok0");
    assert.equal(capped[31], "tok31");
  });

  it("estimateTokens returns 0 for empty input and scales monotonically for ASCII, CJK, and mixed text", () => {
    assert.equal(estimateTokens(""), 0);
    const asciiEst = estimateTokens("hello world sqlite fts5");
    const cjkEst = estimateTokens("中文知识库混合检索测试");
    assert.ok(asciiEst > 0 && asciiEst < 20);
    assert.ok(cjkEst > 0 && cjkEst <= 12);
    assert.ok(estimateTokens("中文".repeat(200)) > estimateTokens("中文".repeat(20)));
  });
});

describe("kb hybrid search, FTS5 operator escaping, empty/long queries & hit truncation", () => {
  function buildSearchCorpus(): DatabaseSync {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO entities(id, kind, domain, name, summary, aliases_json) VALUES (?, 'repo', 'work:main', ?, ?, ?)",
    ).run("ent:repo:nexus", "Nexus Relay", "Encrypted tunnel relay", JSON.stringify(["Nexus", "中继网关"]));

    insertDocWithSections(db, {
      id: "art:work:nexus-crypto",
      domain: "work:main",
      entityId: "ent:repo:nexus",
      title: "Nexus Noise NK 加密隧道规范",
      sections: [
        {
          heading: "握手流程",
          text: "Nexus 中继网关采用 Noise NK 双向加密握手协议，支持 SQLite WAL 本地只读并发查询与断点重连。".repeat(6),
        },
      ],
    });

    // Insert 12 work docs sharing a common keyword to test limit & truncation completeness
    for (let i = 1; i <= 12; i++) {
      insertDocWithSections(db, {
        id: `art:work:batch-${String(i).padStart(2, "0")}`,
        domain: "work:main",
        entityId: "ent:repo:nexus",
        title: `Telemetry Batch Report #${i}`,
        sections: [
          {
            heading: `Batch ${i}`,
            text: `COMMON_TRUNCATION_ANCHOR report ${i} detailing latency metrics and retry budgets. ${"x".repeat(420)}`,
          },
        ],
      });
    }
    return db;
  }

  it("safely escapes FTS5 special characters, quotes, operators, and column prefixes without throwing SQLite syntax errors", () => {
    const db = buildSearchCorpus();
    try {
      const nastyQueries = [
        "AND",
        "OR",
        "NOT",
        "NEAR",
        "NEAR(Noise NK, 3)",
        "NEAR/2 (\"Nexus\" -WAL*)",
        "Nexus*",
        "*Nexus*",
        "\"unclosed quote Nexus",
        "\"\"",
        "\"Noise\" AND (SQLite OR NOT *) -WAL:test",
        "-Nexus",
        "Noise - SQLite",
        "((()))",
        "(Nexus OR Relay)",
        "body_tok:Nexus",
        "heading_tok:握手",
        "nonexistent_col:Nexus",
        "Nexus^3",
        "C++ & C# / SQLite:FTS5",
        "***",
        "---",
        ":::",
        "\"加密握手\" AND (中继* OR NOT \"foo:bar\")",
      ];

      for (const q of nastyQueries) {
        const direct = searchKb(db, q, { scope: "work_only" });
        assert.ok(Array.isArray(direct.hits), `searchKb should return hits array for ${JSON.stringify(q)}`);

        const viaDispatch = dispatchKbTool(db, "kb_search", { query: q }, { scope: "work_only", readOnly: true });
        assert.equal(viaDispatch.ok, true, `dispatchKbTool(kb_search) must not fail on ${JSON.stringify(q)}: ${viaDispatch.error}`);
      }

      // Confirm real matches still work when mixed with FTS5 operators/punctuation
      const hitWithOps = searchKb(db, "\"Nexus\" AND (加密握手* OR body_tok:SQLite)", { scope: "work_only" });
      assert.ok(hitWithOps.hits.length >= 1);
      assert.equal(hitWithOps.hits[0]?.artifact_id, "art:work:nexus-crypto");
    } finally {
      db.close();
    }
  });

  it("handles empty, whitespace, punctuation-only, and extremely long ASCII/CJK queries gracefully and quickly", () => {
    const db = buildSearchCorpus();
    try {
      for (const empty of ["", "   ", "\n\t  ", "---", "***", "()", "\"\"", "a", "?"]) {
        const r = searchKb(db, empty, { scope: "work_only" });
        assert.equal(r.hits.length, 0);
        assert.equal(r.totalMatchedDocs, 0);
        assert.equal(r.completeness, "空查询");

        const d = dispatchKbTool(db, "kb_search", { query: empty }, { scope: "work_only", readOnly: true });
        assert.equal(d.ok, true);
        assert.equal(d.hitCount, 0);
      }

      // Very long ASCII query (10,000+ chars)
      const longAscii = `Nexus ${Array.from({ length: 1500 }, (_, i) => `word${i}`).join(" ")}`;
      const t0 = performance.now();
      const asciiRes = searchKb(db, longAscii, { scope: "work_only" });
      assert.ok(performance.now() - t0 < 500, "long ASCII query should complete quickly");
      assert.ok(asciiRes.hits.length >= 1);

      // Very long unbroken CJK query (20,000+ chars) must stay capped and fast
      const longCjk = "加密握手协议本地只读并发查询断点重连".repeat(1200);
      const t1 = performance.now();
      const cjkRes = searchKb(db, longCjk, { scope: "work_only" });
      const cjkElapsed = performance.now() - t1;
      assert.ok(cjkElapsed < 500, `long unbroken CJK query took ${Math.round(cjkElapsed)}ms, expected < 500ms`);
      assert.ok(cjkRes.hits.length >= 1);
      assert.equal(cjkRes.hits[0]?.artifact_id, "art:work:nexus-crypto");
    } finally {
      db.close();
    }
  });

  it("enforces hit limit, snippet truncation (<= 260 chars), partial completeness reporting, and synonym expansion", () => {
    const db = buildSearchCorpus();
    try {
      const partial = searchKb(db, "COMMON_TRUNCATION_ANCHOR", { limit: 3, scope: "work_only" });
      assert.equal(partial.hits.length, 3);
      assert.equal(partial.totalMatchedDocs, 12);
      assert.match(partial.completeness, /^部分（共 12 篇命中，返回前 3 篇/);
      for (const h of partial.hits) {
        assert.ok(h.snippet.length <= 260, `snippet must be truncated to <= 260 chars, got ${h.snippet.length}`);
      }

      const full = searchKb(db, "COMMON_TRUNCATION_ANCHOR", { limit: 20, scope: "work_only" });
      assert.equal(full.hits.length, 12);
      assert.match(full.completeness, /^有据（全部 12 篇命中/);

      // Bilingual synonym expansion: querying English "tunnel" expands to "中继"/"加密"/"noise" and hits Nexus doc
      const syn = searchKb(db, "tunnel", { scope: "work_only", mode: "ontology_boosted" });
      assert.ok(syn.expandedTerms.length > 0);
      assert.ok(syn.hits.some((h) => h.artifact_id === "art:work:nexus-crypto"));

      // raw_bm25 disables synonym expansion and ontology boosting
      const raw = searchKb(db, "tunnel", { scope: "work_only", mode: "raw_bm25" });
      assert.deepEqual(raw.expandedTerms, []);
      assert.deepEqual(raw.routedDomains, []);
    } finally {
      db.close();
    }
  });
});

describe("kb large document PageIndex kb_outline, offset kb_read_chunk & graceful kb_browse", () => {
  it("kb_outline lists multi-chunk section ranges and kb_read_chunk reads default head or exact offset chunk without leaking sibling chunks", () => {
    const db = openDb(":memory:");
    try {
      // Build a large multi-section doc where Section 2 spans 3 chunks (> 4200 chars)
      const sec1Body = `SECTION_ONE_MARKER_A01 ${"Introductory architecture context for the handbook. ".repeat(15)}`;
      const sec2Part1 = `SECTION_TWO_OFFSET_0_MARKER_B01 ${"Alpha-segment payload data. ".repeat(68)}`;
      const sec2Part2 = `SECTION_TWO_OFFSET_1_MARKER_B02 ${"Beta-segment payload data. ".repeat(68)}`;
      const sec2Part3 = `SECTION_TWO_OFFSET_2_MARKER_B03 ${"Gamma-segment payload data. ".repeat(40)}`;
      const sec2Body = `${sec2Part1}${sec2Part2}${sec2Part3}`;
      assert.ok(sec2Body.length > 4200, "Section 2 must be large enough to split into >= 3 chunks");
      const sec3Body = `SECTION_THREE_TAIL_MARKER_C01 Final appendix checklist and verification notes.`;

      const largeId = "art:work:large-handbook";
      const largeCids = insertDocWithSections(db, {
        id: largeId,
        domain: "work:main",
        title: "Large Architecture Handbook",
        sections: [
          { heading: "1. Introduction", text: sec1Body },
          { heading: "2. Deep Specification", text: sec2Body },
          { heading: "3. Appendix", text: sec3Body },
        ],
      });
      assert.ok(largeCids.length >= 5, `expected >= 5 chunks for large doc, got ${largeCids.length}`);

      const siblingId = "art:work:sibling-doc";
      const siblingCids = insertDocWithSections(db, {
        id: siblingId,
        domain: "work:main",
        title: "Sibling Doc",
        sections: [{ heading: "Only Section", text: "SIBLING_EXCLUSIVE_TOKEN_999" }],
      });

      // 1. kb_outline returns 3 logical sections; section 2 spans multiple chunks (startChunk..endChunk)
      const outline = getDocumentOutline(db, largeId, "work_only");
      assert.equal(outline.found, true);
      assert.equal(outline.sections.length, 3);
      assert.equal(outline.sections[0]?.heading, "1. Introduction");
      assert.equal(outline.sections[0]?.chunkCount, 1);

      const sec2 = outline.sections[1]!;
      assert.equal(sec2.heading, "2. Deep Specification");
      assert.ok(sec2.chunkCount >= 3, `expected >= 3 chunks in section 2, got ${sec2.chunkCount}`);
      assert.ok(sec2.endChunk > sec2.startChunk);
      assert.ok(outline.markdown.includes(`chunk#${sec2.startChunk}..#${sec2.endChunk}`));
      assert.ok(outline.estTokens < outline.fullDocTokens, "outline must save tokens vs full doc");

      const outlineViaTool = dispatchKbTool(db, "kb_outline", { artifact_id: largeId }, { scope: "work_only", readOnly: true });
      assert.equal(outlineViaTool.ok, true);
      assert.equal(outlineViaTool.hitCount, 3);

      // 2. kb_read_chunk without chunk_id returns only the first 2 chunks (saves tokens, omits tail section)
      const head = readChunk(db, largeId, undefined, "work_only");
      assert.ok(head.markdown.includes("SECTION_ONE_MARKER_A01"));
      assert.ok(head.markdown.includes("SECTION_TWO_OFFSET_0_MARKER_B01"));
      assert.ok(!head.markdown.includes("SECTION_THREE_TAIL_MARKER_C01"));
      assert.ok(head.estTokens < head.fullDocTokens);

      // 3. kb_read_chunk with exact middle offset chunk_id reads ONLY that chunk
      const midCid = sec2.startChunk + 1;
      const mid = dispatchKbTool(
        db,
        "kb_read_chunk",
        { artifact_id: largeId, chunk_id: midCid },
        { scope: "work_only", readOnly: true },
      );
      assert.equal(mid.ok, true);
      assert.equal(mid.hitCount, 1);
      assert.ok(mid.text.includes(`[chunk#${midCid}]`));
      assert.ok(mid.text.includes("SECTION_TWO_OFFSET_1_MARKER_B02"));
      assert.ok(!mid.text.includes("SECTION_ONE_MARKER_A01"));
      assert.ok(!mid.text.includes("SECTION_THREE_TAIL_MARKER_C01"));

      // 4. kb_read_chunk with last section chunk_id reads ONLY Appendix
      const tailCid = outline.sections[2]!.startChunk;
      const tail = dispatchKbTool(
        db,
        "kb_read_chunk",
        { artifact_id: largeId, chunk_id: tailCid },
        { scope: "work_only", readOnly: true },
      );
      assert.equal(tail.ok, true);
      assert.ok(tail.text.includes("SECTION_THREE_TAIL_MARKER_C01"));
      assert.ok(!tail.text.includes("SECTION_TWO_OFFSET_0_MARKER_B01"));

      // 5. Passing another artifact's chunk_id MUST NOT leak sibling content
      const crossChunk = readChunk(db, largeId, siblingCids[0], "work_only");
      assert.ok(!crossChunk.markdown.includes("SIBLING_EXCLUSIVE_TOKEN_999"));

      // 6. Unknown artifact_id returns graceful not-found message for both kb_outline and kb_read_chunk
      const missingOutline = dispatchKbTool(db, "kb_outline", { artifact_id: "art:does-not-exist" }, { scope: "work_only", readOnly: true });
      assert.equal(missingOutline.ok, true);
      assert.equal(missingOutline.hitCount, 0);
      assert.ok(missingOutline.text.includes("未找到原件"));

      const missingChunk = dispatchKbTool(db, "kb_read_chunk", { artifact_id: "art:does-not-exist" }, { scope: "work_only", readOnly: true });
      assert.equal(missingChunk.ok, true);
      assert.equal(missingChunk.hitCount, 0);
      assert.ok(missingChunk.text.includes("未找到原件"));
    } finally {
      db.close();
    }
  });

  it("kb_browse handles unknown and empty targets gracefully without crashing or returning random entities", () => {
    const db = openDb(":memory:");
    try {
      db.prepare(
        "INSERT INTO entities(id, kind, domain, name, summary, aliases_json) VALUES ('ent:repo:only', 'repo', 'work:main', 'OnlyRepo', 'Sole entity', '[]')",
      ).run();

      // Unknown target under owner scope
      const unknownOwner = dispatchKbTool(db, "kb_browse", { target: "ent:unknown:404" }, { scope: "owner", readOnly: true });
      assert.equal(unknownOwner.ok, true);
      assert.equal(unknownOwner.hitCount, 0);
      assert.ok(unknownOwner.text.includes("未找到匹配的实体或域"));
      assert.ok(!unknownOwner.text.includes("OnlyRepo"));

      // Unknown target under work_only scope
      const unknownWork = dispatchKbTool(db, "kb_browse", { target: "ent:unknown:404" }, { scope: "work_only", readOnly: true });
      assert.equal(unknownWork.ok, true);
      assert.equal(unknownWork.hitCount, 0);
      assert.ok(unknownWork.text.includes("当前权限域 `work_only` 下无可见内容"));

      // Empty or whitespace target MUST NOT match `LIKE '%%'` against OnlyRepo
      const emptyBrowse = browseTarget(db, "   ", "owner");
      assert.equal(emptyBrowse.entity, null);
      assert.equal(emptyBrowse.artifacts.length, 0);
      assert.ok(!emptyBrowse.markdown.includes("OnlyRepo"));
    } finally {
      db.close();
    }
  });
});
