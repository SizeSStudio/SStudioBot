// Drawing and editing a config form the hub describes (protocol/api/config-form.ts; the old console's lib/form.js).
// The hub owns the rules (zod, widening, hash); this only reads and writes values by path and turns typed text into
// the field's type. Plain TS (tests).
import type { FormField, FormSpec } from "../../../../protocol/api/config-form.ts";

export type Path = (string | number)[];
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A field's key "." means its entries sit directly in the parent (jobs.yaml): it adds no path segment. */
export const keyPath = (f: Pick<FormField, "key">): Path => (f.key === "." ? [] : f.key.split("."));

export function getAt(v: unknown, path: Path): unknown {
  let cur = v;
  for (const k of path) {
    if (Array.isArray(cur) && typeof k === "number") cur = cur[k];
    else if (isObj(cur)) cur = cur[String(k)];
    else return undefined;
  }
  return cur;
}

/** A copy with `path` set (undefined deletes the key); untouched branches are shared. */
export function setAt(v: unknown, path: Path, value: unknown): unknown {
  if (path.length === 0) return value;
  const [k, ...rest] = path as [string | number, ...Path];
  if (typeof k === "number") {
    const arr = Array.isArray(v) ? [...v] : [];
    if (value === undefined && rest.length === 0) arr.splice(k, 1);
    else arr[k] = setAt(arr[k], rest, value);
    return arr;
  }
  const o: Obj = isObj(v) ? { ...v } : {};
  const next = setAt(o[k], rest, value);
  if (next === undefined) delete o[k]; else o[k] = next;
  return o;
}

/** showIf: shown when the sibling key's value is one of `in` (a missing value counts as the field's default). */
export function visible(f: FormField, parent: unknown, siblings: readonly FormField[] = []): boolean {
  if (!f.showIf) return true;
  const sib = siblings.find((s) => s.key === f.showIf!.key);
  const v = getAt(parent, f.showIf.key.split(".")) ?? sib?.default;
  return f.showIf.in.some((x) => x === v);
}

/** What the input box shows for a value. */
export function display(f: FormField, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (f.type === "tags" || f.type === "multiselect") return Array.isArray(v) ? v.map(String).join(", ") : String(v);
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Typed text → the field's value; `error` when it can't be (the hub checks the rest). Empty → undefined (unset). */
export function parseInput(f: FormField, text: string): { value: unknown } | { error: string } {
  const t = text.trim();
  if (t === "") return { value: undefined };
  switch (f.type) {
    case "number": {
      const n = Number(t);
      if (!Number.isFinite(n)) return { error: "要一个数" };
      if (f.integer && !Number.isInteger(n)) return { error: "要整数" };
      return { value: n };
    }
    case "bool": return t === "true" || t === "是" ? { value: true } : t === "false" || t === "否" ? { value: false } : { error: "是或否" };
    case "tags":
    case "multiselect":
      return { value: t.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean) };
    case "kv": {
      try { const o = JSON.parse(t); return isObj(o) ? { value: o } : { error: "要 {键: 值}" }; } catch { return { error: "要 {键: 值}（JSON）" }; }
    }
    default: return { value: t };
  }
}

/** Fields that loosen something when changed get the widening note beside them (the hub still decides). */
export const widenNote = (f: FormField): string | null => (f.widen ? f.widen.note : null);

/** Every field with a path, depth first (sections → groups); lists and maps stop at their own row. */
export function flatFields(spec: FormSpec, advanced = false): { f: FormField; path: Path; section: string }[] {
  const out: { f: FormField; path: Path; section: string }[] = [];
  const walk = (fs: readonly FormField[], base: Path, section: string) => {
    for (const f of fs) {
      if (f.advanced && !advanced) continue;
      const p = [...base, ...keyPath(f)];
      out.push({ f, path: p, section });
      if (f.type === "group" && f.fields) walk(f.fields, p, section);
    }
  };
  for (const s of spec.sections) if (advanced || !s.advanced) walk(s.fields, [], s.title);
  return out;
}
