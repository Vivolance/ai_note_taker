import { findEntityIndex, type KnownEntity, normalizeEntityName, resolveEntities, selectEntitiesForPrompt } from '../entities';

const known = (overrides: Partial<KnownEntity> & Pick<KnownEntity, 'id' | 'name'>): KnownEntity => ({
  type: 'person',
  aliases: [normalizeEntityName(overrides.name)],
  lastSeenAt: 0,
  mentionCount: 1,
  ...overrides,
});

const acme = known({ id: 'acme', name: 'Acme Corp', type: 'organization', aliases: ['acme'] });
const john = known({ id: 'john', name: 'John Tan', aliases: ['john tan', 'jt'], lastSeenAt: 5 });
const johnLee = known({ id: 'john-lee', name: 'John Lee', aliases: ['john lee'], lastSeenAt: 9 });
const wang = known({ id: 'wang', name: '王伟', aliases: ['王伟'] });

describe('normalizeEntityName', () => {
  it('drops case, punctuation, titles and company suffixes', () => {
    expect(normalizeEntityName('Acme Pte. Ltd.')).toBe('acme');
    expect(normalizeEntityName('ACME Corp')).toBe('acme');
    expect(normalizeEntityName('Dr.  John   Tan')).toBe('john tan');
    expect(normalizeEntityName("O'Brien & Sons Sdn Bhd")).toBe('obrien sons');
    expect(normalizeEntityName('王伟')).toBe('王伟');
  });

  it('never strips a name down to nothing', () => {
    expect(normalizeEntityName('Co')).toBe('co');
    expect(normalizeEntityName('Dr')).toBe('dr');
  });
});

describe('selectEntitiesForPrompt', () => {
  const transcript = '[00:00] S1: Acme wants the migration started. [00:20] S2: John will call 王伟 later.';

  it('picks entities named in the transcript (incl. first names and CJK), then related ones', () => {
    const selected = selectEntitiesForPrompt([acme, john, johnLee, wang], transcript, new Set(), 10);
    expect(selected.map((entity) => entity.id).sort()).toEqual(['acme', 'john', 'john-lee', 'wang']);
  });

  it('skips unrelated entities and ranks named over related', () => {
    const other = known({ id: 'other', name: 'Priya Nair', lastSeenAt: 99 });
    const related = known({ id: 'related', name: 'Mei Ling', lastSeenAt: 99 });
    const selected = selectEntitiesForPrompt([other, related, acme], transcript, new Set(['related']), 10);
    expect(selected.map((entity) => entity.id)).toEqual(['acme', 'related']);
  });

  it('respects the limit', () => {
    expect(selectEntitiesForPrompt([acme, john, wang], transcript, new Set(), 2)).toHaveLength(2);
  });
});

describe('resolveEntities', () => {
  it('uses the model link, then an unambiguous name match, else creates a new entity', () => {
    const resolved = resolveEntities(
      [
        { existingId: 'john', name: 'Johnny', type: 'person', aliases: [], speakerLabel: 'S2' },
        { existingId: null, name: 'ACME Pte Ltd', type: 'organization', aliases: [], speakerLabel: null },
        { existingId: null, name: 'Priya', type: 'person', aliases: [], speakerLabel: null },
      ],
      [acme, john],
    );
    expect(resolved.map((entity) => [entity.name, entity.entityId])).toEqual([
      ['Johnny', 'john'],
      ['ACME Pte Ltd', 'acme'],
      ['Priya', null],
    ]);
    expect(resolved[0]).toMatchObject({ keys: ['johnny'], speakerLabel: 'S2' });
  });

  it('never merges a person with an organization, or on an ambiguous name', () => {
    const resolved = resolveEntities(
      [
        { existingId: 'acme', name: 'Acme', type: 'person', aliases: [], speakerLabel: null },
        { existingId: null, name: 'Sam', type: 'person', aliases: [], speakerLabel: null },
      ],
      [acme, known({ id: 'sam-1', name: 'Sam', aliases: ['sam'] }), known({ id: 'sam-2', name: 'Sam', aliases: ['sam'] })],
    );
    expect(resolved.map((entity) => entity.entityId)).toEqual([null, null]);
  });

  it('merges the same entity named twice in one meeting', () => {
    const resolved = resolveEntities(
      [
        { existingId: null, name: 'Acme', type: 'organization', aliases: [], speakerLabel: null },
        { existingId: null, name: 'Acme Corporation', type: 'organization', aliases: ['ACME'], speakerLabel: null },
      ],
      [],
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0].keys).toEqual(['acme']);
  });
});

describe('findEntityIndex', () => {
  const resolved = resolveEntities(
    [
      { existingId: null, name: 'John Tan', type: 'person', aliases: [], speakerLabel: null },
      { existingId: null, name: 'Acme Corp', type: 'organization', aliases: [], speakerLabel: null },
    ],
    [],
  );

  it('matches full names, normalized names and unique first names', () => {
    expect(findEntityIndex(resolved, 'john tan')).toBe(0);
    expect(findEntityIndex(resolved, 'ACME')).toBe(1);
    expect(findEntityIndex(resolved, 'John')).toBe(0);
    expect(findEntityIndex(resolved, 'Priya')).toBe(-1);
  });
});
