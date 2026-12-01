import type { z } from 'zod';

/*
 * Reads a JSON object out of a model reply and fits it to a zod schema. Pure.
 *
 * Models with structured output return exactly the schema. Self-hosted and
 * smaller models often don't: reasoning before the answer, Markdown fences,
 * prose around the JSON, trailing commas, "High" for "high", a number as a
 * string, a missing list, or one bad item in an otherwise good list. Rejecting
 * the whole reply for any of these loses a meeting's minutes, so small slips
 * are repaired here, guided by the schema; only replies that miss most of the
 * schema are rejected (and then retried once by the caller).
 */

export type ParsedReply<T> = { ok: true; value: T } | { ok: false; reason: string };

export interface RepairOptions {
  /** Value for a boolean the reply left out, by field name; other missing booleans become false. */
  booleanDefaults?: Readonly<Record<string, boolean>>;
}

/** Removes reasoning and Markdown fences around the answer. */
export function stripReasoning(content: string): string {
  let text = content.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '');
  // R1-style chat templates send the opening <think> as part of the prompt, so
  // the reply can hold only the closing tag: drop everything up to it.
  const closing = text.search(/<\/(think|thinking|reasoning)>(?![\s\S]*<\/(think|thinking|reasoning)>)/i);
  if (closing !== -1) text = text.slice(text.indexOf('>', closing) + 1);
  return text.replace(/```(?:json)?/gi, '').trim();
}

/** Each balanced {...} in the text, outermost only, in order. String contents are skipped. */
function jsonObjectSlices(text: string): string[] {
  const slices: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = depth > 0;
    else if (char === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (char === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) slices.push(text.slice(start, i + 1));
    }
  }
  return slices;
}

/** Removes commas before a closing bracket, outside strings. */
function withoutTrailingCommas(json: string): string {
  let result = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < json.length; i += 1) {
    const char = json[i];
    if (inString) {
      result += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    if (char === ',' && /^\s*[}\]]/.test(json.slice(i + 1))) continue;
    result += char;
  }
  return result;
}

function parseLoose(slice: string): unknown {
  try {
    return JSON.parse(slice);
  } catch {
    try {
      return JSON.parse(withoutTrailingCommas(slice));
    } catch {
      return undefined;
    }
  }
}

// --- Fitting a value to a schema ---------------------------------------------

interface Def {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  entries?: Record<string, string | number>;
}

const defOf = (schema: z.ZodType): Def => (schema as unknown as { _zod: { def: Def } })._zod.def;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const keyForm = (key: string) => key.toLowerCase().replace(/[_\-\s]/g, '');
const NULLISH_TEXT = new Set(['', 'null', 'none', 'n/a', 'na', 'unknown', 'tbd', '-', 'nil']);
/** Used when an enum value is unrecognized: the most neutral option the enum has. */
const NEUTRAL_ENUM_VALUES = ['medium', 'other', 'new', 'planned'];

/** A field by exact name, or by the same name in another case style ("key_points" for "keyPoints"). */
function field(source: Record<string, unknown>, key: string): unknown {
  if (key in source) return source[key];
  const wanted = keyForm(key);
  const match = Object.keys(source).find((candidate) => keyForm(candidate) === wanted);
  return match === undefined ? undefined : source[match];
}

function fit(value: unknown, schema: z.ZodType, key: string | null, options: RepairOptions): unknown {
  const def = defOf(schema);
  switch (def.type) {
    case 'nullable': {
      if (value === null || value === undefined) return null;
      if (typeof value === 'string' && NULLISH_TEXT.has(value.trim().toLowerCase())) return null;
      const inner = fit(value, def.innerType!, key, options);
      return def.innerType!.safeParse(inner).success ? inner : null;
    }
    case 'optional':
      return value === undefined ? undefined : fit(value, def.innerType!, key, options);
    case 'object': {
      // A bare string where an object belongs (key points written as plain text)
      // becomes the object's first required text field.
      const textField = Object.entries(def.shape ?? {}).find(([, child]) => defOf(child).type === 'string')?.[0];
      const source = isRecord(value) ? value : typeof value === 'string' && textField ? { [textField]: value } : {};
      return Object.fromEntries(
        Object.entries(def.shape ?? {}).map(([name, child]) => [name, fit(field(source, name), child, name, options)]),
      );
    }
    case 'array': {
      const items = Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value];
      // One malformed item shouldn't cost the rest of the list.
      return items.map((item) => fit(item, def.element!, null, options)).filter((item) => def.element!.safeParse(item).success);
    }
    case 'string':
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').join('; ');
      if (isRecord(value)) {
        const text = field(value, 'text') ?? field(value, 'name') ?? field(value, 'value');
        if (typeof text === 'string') return text;
      }
      return '';
    case 'number': {
      if (typeof value === 'number') return value;
      const parsed = typeof value === 'string' ? Number.parseFloat(value) : Number.NaN;
      return Number.isFinite(parsed) ? parsed : value;
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'number') return value !== 0;
      if (typeof value === 'string') {
        const text = value.trim().toLowerCase();
        if (['true', 'yes', 'y', '1'].includes(text)) return true;
        if (['false', 'no', 'n', '0'].includes(text)) return false;
      }
      return key !== null && options.booleanDefaults && key in options.booleanDefaults ? options.booleanDefaults[key] : false;
    }
    case 'enum': {
      const allowed = Object.values(def.entries ?? {}).map(String);
      if (typeof value === 'string') {
        const text = value.trim().toLowerCase();
        const match = allowed.find((option) => option.toLowerCase() === text);
        if (match) return match;
      }
      return NEUTRAL_ENUM_VALUES.find((option) => allowed.includes(option)) ?? allowed[0];
    }
    default:
      return value;
  }
}

/** How many of the schema's top-level fields the reply actually contains. */
function coverage(value: Record<string, unknown>, schema: z.ZodType): { present: number; missing: string[] } {
  const keys = Object.keys(defOf(schema).shape ?? {});
  const missing = keys.filter((key) => field(value, key) === undefined);
  return { present: keys.length - missing.length, missing };
}

/**
 * Finds the JSON object in a reply and fits it to `schema`. A reply must
 * contain at least a third of the schema's top-level fields (and at least
 * one); missing fields are then filled with empty values.
 */
export function parseModelJson<T>(content: string, schema: z.ZodType<T>, options: RepairOptions = {}): ParsedReply<T> {
  const slices = jsonObjectSlices(stripReasoning(content));
  if (slices.length === 0) return { ok: false, reason: 'the reply contained no JSON object' };

  const keyCount = Object.keys(defOf(schema).shape ?? {}).length;
  const needed = Math.max(1, Math.ceil(keyCount / 3));
  let reason = 'the reply was not valid JSON';

  for (const slice of slices) {
    const parsed = parseLoose(slice);
    if (!isRecord(parsed)) continue;
    // Some models wrap the answer: {"minutes": {...}}.
    const values = Object.values(parsed);
    const candidates = values.length === 1 && isRecord(values[0]) ? [parsed, values[0]] : [parsed];

    for (const candidate of candidates) {
      const { present, missing } = coverage(candidate, schema);
      if (keyCount > 0 && present < needed) {
        reason = `the JSON object was missing most fields (${missing.slice(0, 6).join(', ')})`;
        continue;
      }
      const result = schema.safeParse(fit(candidate, schema, null, options));
      if (result.success) return { ok: true, value: result.data };
      reason = `the JSON did not match the schema: ${result.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.') || 'root'} ${issue.message}`)
        .join('; ')}`;
    }
  }
  return { ok: false, reason };
}
