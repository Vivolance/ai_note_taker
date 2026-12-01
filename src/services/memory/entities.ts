import type { EntityType } from '@/domain/types';

/*
 * Entity resolution: decides whether a person, organization or project named
 * in a new meeting is one the memory already knows. Pure and on-device.
 *
 * The model sees a short list of likely known entities (picked here from the
 * transcript text, at no token cost) and links to them by ref. Anything it
 * doesn't link is matched here by normalized name. Only an unambiguous match
 * merges: a duplicate entity can be merged later, but a wrong merge would mix
 * two people's plans.
 */

const KEEP_CHARS = /[^a-z0-9À-ɏ぀-ヿ㐀-䶿一-鿿가-힯]+/g;
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/;
const HONORIFIC = /^(mr|mrs|ms|miss|mx|dr|prof|sir|madam|mdm|dato|datuk|tan sri) /;
const ORG_SUFFIX =
  / (inc|incorporated|ltd|limited|llc|llp|plc|pte|pty|corp|corporation|co|company|gmbh|sdn|bhd|berhad|sa|ag|group|holdings)$/;

/** "Acme Pte. Ltd." → "acme", "Dr. John  Tan" → "john tan", "王伟" → "王伟". */
export function normalizeEntityName(name: string): string {
  let value = ` ${name.normalize('NFKC').toLowerCase().replace(/['’`]/g, '').replace(KEEP_CHARS, ' ')} `
    .replace(/\s+/g, ' ')
    .trim();
  const stripped = value.replace(HONORIFIC, '');
  if (stripped) value = stripped;
  for (let previous = ''; previous !== value; ) {
    previous = value;
    const next = value.replace(ORG_SUFFIX, '');
    if (next) value = next;
  }
  return value;
}

export interface KnownEntity {
  id: string;
  name: string;
  type: EntityType;
  /** Normalized names, including the normalized name itself. */
  aliases: readonly string[];
  lastSeenAt: number;
  mentionCount: number;
}

/** Normalized text with single spaces and a leading/trailing space, for whole-word matching. */
function searchable(text: string): string {
  return ` ${normalizeTextForMatch(text)} `;
}

function normalizeTextForMatch(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/['’`]/g, '').replace(KEEP_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

/** Keys that identify an entity in text: its aliases, plus first names of people (3+ letters). */
function matchKeys(entity: KnownEntity): string[] {
  const keys = new Set(entity.aliases);
  if (entity.type === 'person') {
    for (const alias of entity.aliases) {
      const first = alias.split(' ')[0];
      if (first && alias.includes(' ') && (first.length >= 3 || CJK.test(first))) keys.add(first);
    }
  }
  return [...keys].filter((key) => key.length >= 2);
}

function mentionedIn(haystack: string, key: string): boolean {
  // CJK has no spaces between words, so match it as a substring.
  return CJK.test(key) ? haystack.includes(key) : haystack.includes(` ${key} `);
}

/**
 * The known entities worth showing the model for this meeting: those named in
 * the transcript first, then those from related meetings, by recency.
 */
export function selectEntitiesForPrompt(
  known: readonly KnownEntity[],
  transcript: string,
  relatedEntityIds: ReadonlySet<string>,
  limit: number,
): KnownEntity[] {
  const haystack = searchable(transcript);
  const scored = known.flatMap((entity) => {
    const named = matchKeys(entity).some((key) => mentionedIn(haystack, key));
    const related = relatedEntityIds.has(entity.id);
    if (!named && !related) return [];
    return [{ entity, score: (named ? 2 : 0) + (related ? 1 : 0) }];
  });
  scored.sort((a, b) => b.score - a.score || b.entity.lastSeenAt - a.entity.lastSeenAt);
  return scored.slice(0, limit).map((entry) => entry.entity);
}

export interface ExtractedEntity {
  /** Set when the model linked it to a known entity. */
  existingId: string | null;
  name: string;
  type: EntityType;
  aliases: readonly string[];
  speakerLabel: string | null;
}

export interface ResolvedEntity {
  /** The known entity this is, or null for a new one. */
  entityId: string | null;
  name: string;
  type: EntityType;
  /** All normalized names, to store as aliases. */
  keys: string[];
  speakerLabel: string | null;
}

const compatible = (a: EntityType, b: EntityType) => a === b || a === 'other' || b === 'other';

/**
 * Links each extracted entity to a known one (by the model's ref, else an
 * unambiguous name match) and merges duplicates within the meeting.
 */
export function resolveEntities(extracted: readonly ExtractedEntity[], known: readonly KnownEntity[]): ResolvedEntity[] {
  const knownById = new Map(known.map((entity) => [entity.id, entity]));
  const byAlias = new Map<string, KnownEntity[]>();
  for (const entity of known) {
    for (const alias of entity.aliases) byAlias.set(alias, [...(byAlias.get(alias) ?? []), entity]);
  }

  const resolved: ResolvedEntity[] = [];
  for (const entity of extracted) {
    const keys = [...new Set([entity.name, ...entity.aliases].map(normalizeEntityName).filter(Boolean))];
    if (keys.length === 0) continue;

    let entityId: string | null = null;
    const linked = entity.existingId ? knownById.get(entity.existingId) : undefined;
    if (linked && compatible(linked.type, entity.type)) {
      entityId = linked.id;
    } else {
      const candidates = new Map<string, KnownEntity>();
      for (const key of keys) {
        for (const match of byAlias.get(key) ?? []) {
          if (compatible(match.type, entity.type)) candidates.set(match.id, match);
        }
      }
      if (candidates.size === 1) entityId = [...candidates.keys()][0];
    }

    // The same entity named twice in one meeting ("Acme" and "Acme Corp").
    const duplicate = resolved.find(
      (other) =>
        compatible(other.type, entity.type) &&
        ((entityId !== null && other.entityId === entityId) || other.keys.some((key) => keys.includes(key))),
    );
    if (duplicate) {
      duplicate.keys = [...new Set([...duplicate.keys, ...keys])];
      duplicate.entityId ??= entityId;
      duplicate.speakerLabel ??= entity.speakerLabel;
      continue;
    }
    resolved.push({ entityId, name: entity.name.trim(), type: entity.type, keys, speakerLabel: entity.speakerLabel });
  }
  return resolved;
}

/** Index of the resolved entity a name refers to, or -1. */
export function findEntityIndex(resolved: readonly ResolvedEntity[], name: string): number {
  const key = normalizeEntityName(name);
  if (!key) return -1;
  const exact = resolved.findIndex((entity) => entity.keys.includes(key));
  if (exact !== -1) return exact;
  // "John" for "John Tan", when only one person matches.
  const partial = resolved.flatMap((entity, index) =>
    entity.keys.some((candidate) => candidate.split(' ').includes(key)) ? [index] : [],
  );
  return partial.length === 1 ? partial[0] : -1;
}
