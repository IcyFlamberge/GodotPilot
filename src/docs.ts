import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DOCS_DIR } from "./config.js";

/**
 * Offline Godot 4.8 documentation.
 *
 * Primary source: extension_api.json dumped by
 *   godot --headless --dump-extension-api-with-docs
 * which contains the full class reference WITH descriptions.
 * Fallback: per-class XML files from --doctool (API without prose).
 */

export interface MethodDoc {
  name: string;
  qualifiers: string;
  returns: { type: string; enum?: string };
  params: { index: number; name: string; type: string; default?: string }[];
  description: string;
}

export interface MemberDoc {
  name: string;
  type: string;
  setter?: string;
  getter?: string;
  default?: string;
  description: string;
}

export interface SignalDoc {
  name: string;
  description: string;
}

export interface ConstantDoc {
  name: string;
  value: string;
  enum?: string;
  description?: string;
}

export interface EnumDoc {
  name: string;
  isBitfield: boolean;
  values: { name: string; value: number; description: string }[];
}

export interface ClassDoc {
  name: string;
  inherits: string;
  brief: string;
  description: string;
  methods: MethodDoc[];
  members: MemberDoc[];
  signals: SignalDoc[];
  constants: ConstantDoc[];
  enums: EnumDoc[];
  annotations: { name: string; description: string }[];
}

interface ClassIndexEntry {
  name: string;
  inherits: string;
  brief: string;
  methods: string[];
  members: string[];
  signals: string[];
  constants: string[];
  enums: string[];
  kind: "class" | "builtin" | "global";
}

const JSON_PATH = join(DOCS_DIR, "extension_api.json");

interface ExtApiMethod {
  name: string;
  is_const?: boolean;
  is_vararg?: boolean;
  is_static?: boolean;
  is_virtual?: boolean;
  return_value?: { type?: string; enum?: string };
  arguments?: { name: string; type: string; default_value?: string }[];
  description?: string;
}

interface ExtApiMember {
  name: string;
  type: string;
  setter?: string;
  getter?: string;
  default_value?: string;
  description?: string;
}

interface ExtApiSignal {
  name: string;
  arguments?: { name: string; type: string }[];
  description?: string;
}

interface ExtApiConstant {
  name: string;
  value: number;
  enum?: string;
  description?: string;
}

interface ExtApiEnum {
  name: string;
  is_bitfield?: boolean;
  values?: { name: string; value: number; description?: string }[];
}

interface ExtApiClass {
  name: string;
  inherits?: string;
  brief_description?: string;
  description?: string;
  methods?: ExtApiMethod[];
  properties?: ExtApiMember[];
  members?: ExtApiMember[];
  signals?: ExtApiSignal[];
  constants?: ExtApiConstant[];
  enums?: ExtApiEnum[];
}

interface ExtApi {
  classes?: ExtApiClass[];
  builtin_classes?: ExtApiClass[];
  global_enums?: ExtApiEnum[];
  utility_functions?: ExtApiMethod[];
}

let indexCache: ClassIndexEntry[] | null = null;
let byName: Map<string, ClassIndexEntry> | null = null;
let extApi: ExtApi | null = null;
const docCache = new Map<string, ClassDoc>();

function loadExtApi(): ExtApi | null {
  if (extApi) return extApi;
  if (!existsSync(JSON_PATH)) return null;
  try {
    extApi = JSON.parse(readFileSync(JSON_PATH, "utf8")) as ExtApi;
    return extApi;
  } catch {
    return null;
  }
}

function xmlFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) xmlFiles(full, out);
    else if (entry.endsWith(".xml")) out.push(full);
  }
  return out;
}

function firstMatch(text: string, re: RegExp): string {
  const m = text.match(re);
  return m ? m[1] : "";
}

function collectNames(text: string, re: RegExp): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}

function classEntryFromApi(c: ExtApiClass, kind: ClassIndexEntry["kind"]): ClassIndexEntry {
  return {
    name: c.name,
    inherits: c.inherits ?? "",
    brief: cleanBbcode(c.brief_description ?? ""),
    methods: (c.methods ?? []).map((m) => m.name),
    members: (c.properties ?? c.members ?? []).map((m) => m.name),
    signals: (c.signals ?? []).map((s) => s.name),
    constants: (c.constants ?? []).map((x) => x.name),
    enums: (c.enums ?? []).map((e) => e.name),
    kind,
  };
}

function buildIndex(): ClassIndexEntry[] {
  if (indexCache) return indexCache;
  const entries: ClassIndexEntry[] = [];
  const api = loadExtApi();
  if (api) {
    for (const c of api.classes ?? []) entries.push(classEntryFromApi(c, "class"));
    for (const c of api.builtin_classes ?? []) entries.push(classEntryFromApi(c, "builtin"));
    entries.push({
      name: "@GlobalScope",
      inherits: "",
      brief: "Global scope: global enums, constants and utility functions.",
      methods: (api.utility_functions ?? []).map((m) => m.name),
      members: [],
      signals: [],
      constants: [],
      enums: (api.global_enums ?? []).map((e) => e.name),
      kind: "global",
    });
  } else {
    for (const file of xmlFiles(DOCS_DIR)) {
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const name = firstMatch(text, /<class\s+name="([^"]+)"/);
      if (!name) continue;
      entries.push({
        name,
        inherits: firstMatch(text, /<class\s+[^>]*inherits="([^"]+)"/),
        brief: cleanBbcode(firstMatch(text, /<brief_description>([\s\S]*?)<\/brief_description>/)),
        methods: collectNames(text, /<method\s+name="([^"]+)"/g),
        members: collectNames(text, /<member\s+name="([^"]+)"/g),
        signals: collectNames(text, /<signal\s+name="([^"]+)"/g),
        constants: collectNames(text, /<constant\s+name="([^"]+)"/g),
        enums: [],
        kind: "class",
      });
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  indexCache = entries;
  byName = new Map(entries.map((e) => [e.name, e]));
  return entries;
}

export function cleanBbcode(input: string): string {
  if (!input) return "";
  const text = input
    .replace(/\[method\s+([^\]]+)\]/g, "$1()")
    .replace(/\[member\s+([^\]]+)\]/g, "$1")
    .replace(/\[signal\s+([^\]]+)\]/g, "$1")
    .replace(/\[constant\s+([^\]]+)\]/g, "$1")
    .replace(/\[param\s+([^\]]+)\]/g, "$1")
    .replace(/\[enum\s+([^\]]+)\]/g, "$1")
    .replace(/\[annotation\s+([^\]]+)\]/g, "$1")
    .replace(/\[codeblock\][\s\S]*?\[\/codeblock\]/g, " ")
    .replace(/\[code\]([\s\S]*?)\[\/code\]/g, "`$1`")
    .replace(/\[url[^\]]*\]([\s\S]*?)\[\/url\]/g, "$1")
    .replace(/\[(?:b|i|u|kbd|br)\]/g, "")
    .replace(/\[\/(?:b|i|u|kbd|code|url)\]/g, "")
    .replace(/\[\/?[a-zA-Z_]+(?:\s+[^\]]*)?\]/g, "");
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function methodFromApi(m: ExtApiMethod): MethodDoc {
  return {
    name: m.name,
    qualifiers: [m.is_const ? "const" : "", m.is_static ? "static" : "", m.is_virtual ? "virtual" : "", m.is_vararg ? "vararg" : ""]
      .filter(Boolean)
      .join(" "),
    returns: { type: m.return_value?.type ?? "void", enum: m.return_value?.enum },
    params: (m.arguments ?? []).map((a, i) => ({
      index: i,
      name: a.name,
      type: a.type,
      default: a.default_value,
    })),
    description: cleanBbcode(m.description ?? ""),
  };
}

function docFromApiClass(c: ExtApiClass): ClassDoc {
  return {
    name: c.name,
    inherits: c.inherits ?? "",
    brief: cleanBbcode(c.brief_description ?? ""),
    description: cleanBbcode(c.description ?? ""),
    methods: (c.methods ?? []).map(methodFromApi),
    members: (c.properties ?? c.members ?? []).map((m) => ({
      name: m.name,
      type: m.type,
      setter: m.setter,
      getter: m.getter,
      default: m.default_value,
      description: cleanBbcode(m.description ?? ""),
    })),
    signals: (c.signals ?? []).map((s) => ({
      name: s.name,
      description: cleanBbcode(s.description ?? ""),
    })),
    constants: (c.constants ?? []).map((x) => ({
      name: x.name,
      value: String(x.value),
      enum: x.enum,
      description: cleanBbcode(x.description ?? ""),
    })),
    enums: (c.enums ?? []).map((e) => ({
      name: e.name,
      isBitfield: !!e.is_bitfield,
      values: (e.values ?? []).map((v) => ({ name: v.name, value: v.value, description: cleanBbcode(v.description ?? "") })),
    })),
    annotations: [],
  };
}

function docFromApi(name: string): ClassDoc | null {
  const api = loadExtApi();
  if (!api) return null;
  const cls = (api.classes ?? []).find((c) => c.name === name);
  if (cls) return docFromApiClass(cls);
  const builtin = (api.builtin_classes ?? []).find((c) => c.name === name);
  if (builtin) return docFromApiClass(builtin);
  if (name === "@GlobalScope") {
    return {
      name: "@GlobalScope",
      inherits: "",
      brief: "Global scope: global enums, constants and utility functions.",
      description: "",
      methods: (api.utility_functions ?? []).map(methodFromApi),
      members: [],
      signals: [],
      constants: [],
      enums: (api.global_enums ?? []).map((e) => ({
        name: e.name,
        isBitfield: !!e.is_bitfield,
        values: (e.values ?? []).map((v) => ({ name: v.name, value: v.value, description: cleanBbcode(v.description ?? "") })),
      })),
      annotations: [],
    };
  }
  return null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function docFromXml(file: string, name: string): ClassDoc {
  const text = readFileSync(file, "utf8");
  const methods: MethodDoc[] = [];
  for (const m of text.matchAll(/<method\s+name="([^"]+)"([^>]*)>([\s\S]*?)<\/method>/g)) {
    const body = m[3];
    const params: MethodDoc["params"] = [];
    for (const p of body.matchAll(/<param\s+([^/>]+)\/?>/g)) {
      const attrs = p[1];
      params.push({
        index: Number(firstMatch(attrs, /index="(\d+)"/)),
        name: firstMatch(attrs, /name="([^"]+)"/),
        type: firstMatch(attrs, /type="([^"]+)"/),
        default: attrs.includes('default="') ? decodeXmlEntities(firstMatch(attrs, /default="([^"]*)"/)) : undefined,
      });
    }
    const ret = body.match(/<return\s+([^/>]+)\/?>/);
    methods.push({
      name: m[1],
      qualifiers: firstMatch(m[2], /qualifiers="([^"]+)"/),
      returns: { type: ret ? firstMatch(ret[1], /type="([^"]+)"/) : "void" },
      params: params.sort((a, b) => a.index - b.index),
      description: cleanBbcode(firstMatch(body, /<description>([\s\S]*?)<\/description>/)),
    });
  }
  const members: MemberDoc[] = [];
  for (const m of text.matchAll(/<member\s+([^>]+)>([\s\S]*?)<\/member>/g)) {
    const attrs = m[1];
    members.push({
      name: firstMatch(attrs, /name="([^"]+)"/),
      type: firstMatch(attrs, /type="([^"]+)"/),
      setter: attrs.includes('setter="') ? firstMatch(attrs, /setter="([^"]+)"/) : undefined,
      getter: attrs.includes('getter="') ? firstMatch(attrs, /getter="([^"]+)"/) : undefined,
      default: attrs.includes('default="') ? decodeXmlEntities(firstMatch(attrs, /default="([^"]*)"/)) : undefined,
      description: cleanBbcode(m[2]),
    });
  }
  const signals: SignalDoc[] = [];
  for (const m of text.matchAll(/<signal\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/signal>/g)) {
    signals.push({ name: m[1], description: cleanBbcode(firstMatch(m[2], /<description>([\s\S]*?)<\/description>/)) });
  }
  const constants: ConstantDoc[] = [];
  for (const m of text.matchAll(/<constant\s+([^>]+)>([\s\S]*?)<\/constant>/g)) {
    const attrs = m[1];
    constants.push({
      name: firstMatch(attrs, /name="([^"]+)"/),
      value: decodeXmlEntities(firstMatch(attrs, /value="([^"]*)"/)),
      enum: attrs.includes('enum="') ? firstMatch(attrs, /enum="([^"]+)"/) : undefined,
    });
  }
  const annotations: { name: string; description: string }[] = [];
  for (const m of text.matchAll(/<annotation\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/annotation>/g)) {
    annotations.push({ name: m[1], description: cleanBbcode(firstMatch(m[2], /<description>([\s\S]*?)<\/description>/)) });
  }
  return {
    name,
    inherits: firstMatch(text, /<class\s+[^>]*inherits="([^"]+)"/),
    brief: cleanBbcode(firstMatch(text, /<brief_description>([\s\S]*?)<\/brief_description>/)),
    description: cleanBbcode(firstMatch(text, /<description>([\s\S]*?)<\/description>/)),
    methods,
    members,
    signals,
    constants,
    enums: [],
    annotations,
  };
}

export function getClassDoc(name: string): ClassDoc | null {
  buildIndex();
  const entry = byName?.get(name) ?? byName?.get(name.replace(/^@/, ""));
  if (!entry) return null;
  const cached = docCache.get(entry.name);
  if (cached) return cached;
  let doc: ClassDoc | null = null;
  if (loadExtApi()) doc = docFromApi(entry.name);
  if (!doc) {
    const xml = xmlFiles(DOCS_DIR).find((f) => f.endsWith(`/${entry.name}.xml`) || f.endsWith(`\\${entry.name}.xml`));
    if (xml) doc = docFromXml(xml, entry.name);
  }
  if (!doc) return null;
  if (docCache.size > 50) docCache.clear();
  docCache.set(entry.name, doc);
  return doc;
}

export interface SearchHit {
  class: string;
  inherits: string;
  brief: string;
  matchedIn: string[];
  score: number;
}

export function searchDocs(query: string, limit = 10): SearchHit[] {
  const entries = buildIndex();
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const hits: SearchHit[] = [];
  for (const e of entries) {
    let score = 0;
    const matchedIn = new Set<string>();
    const nameLc = e.name.toLowerCase();
    if (nameLc === q) score += 200;
    else if (nameLc.startsWith(q)) score += 120;
    else if (nameLc.includes(q)) score += 80;
    const check = (list: string[], field: string, weight: number) => {
      for (const item of list) {
        const il = item.toLowerCase();
        if (il === q) {
          score += weight * 2;
          matchedIn.add(field);
        } else if (il.includes(q)) {
          score += weight;
          matchedIn.add(field);
        }
      }
    };
    check(e.methods, "method", 30);
    check(e.members, "member", 25);
    check(e.signals, "signal", 25);
    check(e.constants, "constant", 10);
    check(e.enums, "enum", 15);
    if (tokens.length > 1) {
      const briefLc = e.brief.toLowerCase();
      if (tokens.every((t) => briefLc.includes(t))) {
        score += 15;
        matchedIn.add("brief");
      }
      for (const t of tokens) {
        if (e.methods.some((m) => m.toLowerCase().includes(t))) {
          score += 5;
          matchedIn.add("method");
        }
        if (e.members.some((m) => m.toLowerCase().includes(t))) {
          score += 4;
          matchedIn.add("member");
        }
      }
    } else if (e.brief.toLowerCase().includes(q)) {
      score += 10;
      matchedIn.add("brief");
    }
    if (score > 0) hits.push({ class: e.name, inherits: e.inherits, brief: e.brief, matchedIn: [...matchedIn], score });
  }
  hits.sort((a, b) => b.score - a.score || a.class.localeCompare(b.class));
  return hits.slice(0, limit);
}

export function listClasses(prefix?: string, limit = 200): string[] {
  const entries = buildIndex();
  const p = prefix?.toLowerCase();
  return entries
    .map((e) => e.name)
    .filter((n) => !p || n.toLowerCase().startsWith(p))
    .slice(0, limit);
}

export function docsAvailable(): boolean {
  if (existsSync(JSON_PATH)) return true;
  try {
    return statSync(DOCS_DIR).isDirectory() && xmlFiles(DOCS_DIR).length > 0;
  } catch {
    return false;
  }
}
