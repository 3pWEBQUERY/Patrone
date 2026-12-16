import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { as, signIn, type Identity } from './sign-in.js';

/**
 * Collections, keywords and the search over a creator's posts (section 10,
 * I-5) through the API. What a fan finds follows what the one access check
 * and the glass let them see: the search shows nothing locked, a keyword
 * finds a post only where its title is shown.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock = new Date();

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const tick = () => {
  clock = new Date(clock.getTime() + MINUTE);
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000 },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      now: () => clock,
    },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

interface Collection {
  id: string;
  title: string;
  description: string;
  kind: string;
  posts: number;
  parts: { id: string; title: string; status: string }[];
}

interface Editor {
  collections: Collection[];
  posts: { posts: { id: string; tags: string[]; collectionIds: string[] }[] };
}

interface FanPost {
  id: string;
  title: string | null;
  open: boolean;
  tags: string[];
  body: { free: string; locked: string | null };
  series: { id: string; title: string; part: number; parts: number; next: string | null } | null;
}

interface FanPosts {
  posts: FanPost[];
  next: string | null;
}

interface FanPage {
  sections: ({ kind: string } & Partial<FanPosts> & {
      collections?: { id: string; title: string; description: string; kind: string }[];
    })[];
}

let people = 0;

/** A creator through the onboarding; «Etwas anderes» puts the posts on the page. */
async function creator(): Promise<{ who: Identity; creatorId: string; address: string }> {
  people += 1;
  const remoteAddress = `198.40.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, `${unique('sammlung')}@example.test`, { remoteAddress });
  const address = unique('ordnung');
  const put = async (path: string, payload: object) => {
    const response = await test.app.inject(
      as(who, { method: 'PUT', url: `/v1/onboarding/${path}`, payload }),
    );
    if (response.statusCode !== 200) {
      throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
    }
    return response.json<{ creator: { id: string } }>();
  };
  const opened = await put('name', {
    name: 'Mara Lindqvist',
    address,
    birthDate: { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  await put('types', { types: ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  return { who, creatorId: opened.creator.id, address };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
}

async function refused(
  who: Identity,
  method: Method,
  url: string,
  payload: object | undefined,
  status: number,
  code: string,
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

const publicAccess = { audience: 'public', tierIds: [], single: false, later: null };
const members = { ...publicAccess, audience: 'members' };

function post(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Heute im Studio.', locked: '' },
    media: [],
    pollOptions: [],
    linkUrl: null,
    access: publicAccess,
    priceKind: 'fixed',
    prices: [],
    status: 'published',
    publishAt: null,
    visibility: 'glass',
    glass: null,
    tags: [],
    collectionIds: [],
    email: false,
    ...overrides,
  };
}

/** A post published a minute after the one before: the order is the order of creation. */
async function createPost(who: Identity, creatorId: string, payload: object): Promise<string> {
  tick();
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/posts`, payload);
  return id;
}

async function createCollection(
  who: Identity,
  creatorId: string,
  title: string,
  description = '',
): Promise<{ id: string; page: Editor }> {
  const response = await send(who, 'POST', `/v1/creators/${creatorId}/collections`, {
    title,
    description,
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; page: Editor }>();
}

async function paidTier(who: Identity, creatorId: string): Promise<string> {
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    name: unique('Stufe'),
    benefits: [],
    seatLimit: null,
    prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
  });
  return id;
}

const editor = (who: Identity, creatorId: string) =>
  ok<Editor>(who, 'GET', `/v1/creators/${creatorId}/page`);

const editedPost = async (who: Identity, creatorId: string, postId: string) => {
  const found = (await editor(who, creatorId)).posts.posts.find((entry) => entry.id === postId);
  if (found === undefined) throw new Error('the post is not on the first page');
  return found;
};

/** The posts a viewer finds: `as` is the team's preview, a guest or a tier. */
function findPosts(who: Identity, address: string, query: Record<string, string>) {
  const search = new URLSearchParams(query).toString();
  return ok<FanPosts>(who, 'GET', `/v1/pages/${address}/posts?${search}`);
}

const idsOf = (found: FanPosts) => found.posts.map((entry) => entry.id);

describe('collections in «Mein Bereich»', () => {
  it('are made, renamed, moved to the trash and back, the newest first', async () => {
    const { who, creatorId } = await creator();
    const recipes = await createCollection(who, creatorId, '  Rezepte ', ' Aus der Küche. ');
    expect(recipes.page.collections).toEqual([
      {
        id: recipes.id,
        title: 'Rezepte',
        description: 'Aus der Küche.',
        kind: 'collection',
        posts: 0,
        parts: [],
      },
    ]);
    const studio = await createCollection(who, creatorId, 'Studio');
    expect(studio.page.collections.map((entry) => entry.title)).toEqual(['Studio', 'Rezepte']);

    const url = `/v1/creators/${creatorId}/collections`;
    await refused(
      who,
      'POST',
      url,
      { title: 'rezepte', description: '' },
      409,
      'collection_title_taken',
    );
    await refused(who, 'POST', url, { title: '  ', description: '' }, 422, 'title_missing');
    await refused(
      who,
      'POST',
      url,
      { title: 'a'.repeat(61), description: '' },
      422,
      'title_too_long',
    );
    await refused(
      who,
      'POST',
      url,
      { title: 'Neu', description: 'a'.repeat(281) },
      422,
      'description_too_long',
    );

    const renamed = await ok<Editor>(who, 'PUT', `${url}/${recipes.id}`, {
      title: 'Rezepte und Tipps',
      description: '',
    });
    expect(renamed.collections[1]).toMatchObject({ title: 'Rezepte und Tipps', description: '' });
    // Its own title, in another case, is no conflict.
    await ok(who, 'PUT', `${url}/${recipes.id}`, { title: 'rezepte und tipps', description: '' });
    await refused(
      who,
      'PUT',
      `${url}/${recipes.id}`,
      { title: 'STUDIO', description: '' },
      409,
      'collection_title_taken',
    );
    await refused(
      who,
      'PUT',
      `${url}/${crypto.randomUUID()}`,
      { title: 'Neu', description: '' },
      404,
      'not_found',
    );

    // A post goes in it; the trash hides it from the post, «Rückgängig» brings it back.
    const postId = await createPost(who, creatorId, post({ collectionIds: [recipes.id] }));
    expect((await editedPost(who, creatorId, postId)).collectionIds).toEqual([recipes.id]);
    expect((await editor(who, creatorId)).collections[1]?.posts).toBe(1);
    const deleted = await ok<Editor>(who, 'DELETE', `${url}/${recipes.id}`);
    expect(deleted.collections.map((entry) => entry.id)).toEqual([studio.id]);
    expect((await editedPost(who, creatorId, postId)).collectionIds).toEqual([]);
    // Deleting again, or restoring one out of the trash, changes nothing.
    await ok(who, 'DELETE', `${url}/${recipes.id}`);
    const restored = await ok<Editor>(who, 'POST', `${url}/${recipes.id}/restore`);
    expect(restored.collections.map((entry) => [entry.id, entry.posts])).toEqual([
      [studio.id, 0],
      [recipes.id, 1],
    ]);
    expect((await editedPost(who, creatorId, postId)).collectionIds).toEqual([recipes.id]);
    await ok(who, 'POST', `${url}/${recipes.id}/restore`);

    await refused(who, 'DELETE', `${url}/${crypto.randomUUID()}`, undefined, 404, 'not_found');
    await refused(
      who,
      'POST',
      `${url}/${crypto.randomUUID()}/restore`,
      undefined,
      404,
      'not_found',
    );
  });

  it('count posts out of the trash only, drafts included', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createCollection(who, creatorId, 'Archiv');
    await createPost(who, creatorId, post({ collectionIds: [id], status: 'draft' }));
    const gone = await createPost(who, creatorId, post({ collectionIds: [id] }));
    expect((await editor(who, creatorId)).collections[0]?.posts).toBe(2);
    await ok(who, 'DELETE', `/v1/creators/${creatorId}/posts/${gone}`);
    expect((await editor(who, creatorId)).collections[0]?.posts).toBe(1);
  });

  it('come back from the trash within the retention period only', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createCollection(who, creatorId, 'Alt');
    const url = `/v1/creators/${creatorId}/collections/${id}`;
    await ok(who, 'DELETE', url);
    // In the trash a day longer than it is kept (the session would not last that long).
    await client.collection.update({
      where: { id },
      data: { deletedAt: new Date(clock.getTime() - (test.config.trashRetentionDays + 1) * DAY) },
    });
    await refused(who, 'POST', `${url}/restore`, undefined, 404, 'not_found');
  });

  it('are at most 30, the trash not counted, and come back under a free title only', async () => {
    const { who, creatorId } = await creator();
    const url = `/v1/creators/${creatorId}/collections`;
    const ids: string[] = [];
    for (let index = 0; index < 30; index += 1) {
      ids.push((await createCollection(who, creatorId, `Sammlung ${index}`)).id);
    }
    await refused(who, 'POST', url, { title: 'Zu viel', description: '' }, 409, 'collections_full');
    const [first] = ids;
    if (first === undefined) throw new Error('no collection');
    await ok(who, 'DELETE', `${url}/${first}`);
    await createCollection(who, creatorId, 'Ersatz');
    await refused(who, 'POST', `${url}/${first}/restore`, undefined, 409, 'collections_full');

    // With room again, the title is taken meanwhile.
    await ok(who, 'DELETE', `${url}/${ids[1]}`);
    await createCollection(who, creatorId, 'SAMMLUNG 0');
    await ok(who, 'DELETE', `${url}/${ids[2]}`);
    await refused(who, 'POST', `${url}/${first}/restore`, undefined, 409, 'collection_title_taken');
  });

  it('take only the creator’s own posts, each collection once, none from the trash', async () => {
    const { who, creatorId } = await creator();
    const other = await creator();
    const own = await createCollection(who, creatorId, 'Eigene');
    const foreign = await createCollection(other.who, other.creatorId, 'Fremde');
    const url = `/v1/creators/${creatorId}/posts`;
    await refused(
      who,
      'POST',
      url,
      post({ collectionIds: [foreign.id] }),
      422,
      'collection_unknown',
    );
    await refused(
      who,
      'POST',
      url,
      post({ collectionIds: [own.id, own.id] }),
      422,
      'collections_repeated',
    );
    await ok(who, 'DELETE', `/v1/creators/${creatorId}/collections/${own.id}`);
    await refused(who, 'POST', url, post({ collectionIds: [own.id] }), 422, 'collection_unknown');
  });

  it('keep their posts while in the trash, also when a post is saved meanwhile', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createCollection(who, creatorId, 'Pause');
    const postId = await createPost(who, creatorId, post({ collectionIds: [id] }));
    await ok(who, 'DELETE', `/v1/creators/${creatorId}/collections/${id}`);
    // The dialog lists no collection in the trash, so it saves none.
    await ok(who, 'PUT', `/v1/creators/${creatorId}/posts/${postId}`, post({ collectionIds: [] }));
    await ok(who, 'POST', `/v1/creators/${creatorId}/collections/${id}/restore`);
    expect((await editedPost(who, creatorId, postId)).collectionIds).toEqual([id]);
  });
});

describe('keywords of a post', () => {
  it('are kept in their order, without «#», each once in any case', async () => {
    const { who, creatorId } = await creator();
    const postId = await createPost(
      who,
      creatorId,
      post({ tags: ['#Analog', ' Studio Session ', 'tape_loop', 'Zürich-2026'] }),
    );
    expect((await editedPost(who, creatorId, postId)).tags).toEqual([
      'Analog',
      'Studio Session',
      'tape_loop',
      'Zürich-2026',
    ]);
    await ok(who, 'PUT', `/v1/creators/${creatorId}/posts/${postId}`, post({ tags: ['Tape'] }));
    expect((await editedPost(who, creatorId, postId)).tags).toEqual(['Tape']);

    const url = `/v1/creators/${creatorId}/posts`;
    await refused(who, 'POST', url, post({ tags: ['Analog', 'analog'] }), 422, 'tags_repeated');
    await refused(who, 'POST', url, post({ tags: ['#'] }), 422, 'tags_invalid');
    await refused(who, 'POST', url, post({ tags: ['Ana!log'] }), 422, 'tags_invalid');
    await refused(who, 'POST', url, post({ tags: ['a'.repeat(31)] }), 422, 'tags_too_long');
    const eleven = Array.from({ length: 11 }, (_, index) => `Wort ${index}`);
    await refused(who, 'POST', url, post({ tags: eleven }), 422, 'tags_too_many');
  });
});

describe('what fans find', () => {
  /**
   * A page with posts the glass shows in each way, two collections with a
   * live post and one with a draft only.
   */
  async function library() {
    const { who, creatorId, address } = await creator();
    const tier = await paidTier(who, creatorId);
    const archive = await createCollection(who, creatorId, 'Archiv', 'Alles von früher.');
    const studio = await createCollection(who, creatorId, 'Studio');
    const drafts = await createCollection(who, creatorId, 'Entwürfe');
    const gone = await createCollection(who, creatorId, 'Gelöscht');
    const diary = await createPost(
      who,
      creatorId,
      post({
        title: 'Studio Tagebuch',
        body: { free: 'Heute im Studio.', locked: '' },
        tags: ['Analog'],
        collectionIds: [archive.id, gone.id],
      }),
    );
    const tape = await createPost(
      who,
      creatorId,
      post({
        title: 'Bandmaschine',
        body: { free: 'Ein Anriss über Bänder.', locked: 'Das Geheimwort heisst Zebra.' },
        access: members,
        tags: ['Analog'],
        collectionIds: [studio.id],
      }),
    );
    const titled = await createPost(
      who,
      creatorId,
      post({
        title: 'Titel Pelikan',
        body: { free: 'Nur Mitglieder lesen Flamingo.', locked: '' },
        access: members,
        visibility: 'title',
      }),
    );
    const untitled = await createPost(
      who,
      creatorId,
      post({
        title: 'Verborgener Kranich',
        body: { free: 'Frei lesbar: Leguan.', locked: 'Mehr dahinter.' },
        access: members,
        tags: ['Analog'],
        glass: {
          strength: 2,
          showTitle: false,
          showDate: true,
          showMediaCount: true,
          showDuration: true,
          showFileDetails: true,
          text: '',
          teaser: 'none',
          showCommentCount: true,
        },
      }),
    );
    const hidden = await createPost(
      who,
      creatorId,
      post({
        title: 'Ganz versteckter Otter',
        body: { free: 'Auch versteckt.', locked: '' },
        access: members,
        visibility: 'hidden',
      }),
    );
    const draft = await createPost(
      who,
      creatorId,
      post({ title: 'Entwurf Studio', status: 'draft', collectionIds: [drafts.id, archive.id] }),
    );
    await ok(who, 'DELETE', `/v1/creators/${creatorId}/collections/${gone.id}`);
    return {
      who,
      creatorId,
      address,
      tier,
      collections: { archive, studio, drafts, gone },
      posts: { diary, tape, titled, untitled, hidden, draft },
    };
  }

  it('see keywords where the title is shown, and the collections with a live post', async () => {
    const { who, address, tier, collections, posts } = await library();
    const page = await ok<FanPage>(who, 'GET', `/v1/pages/${address}?as=guest`);
    const section = page.sections.find((entry) => entry.kind === 'posts');
    expect(section?.collections).toEqual([
      { id: collections.studio.id, title: 'Studio', description: '', kind: 'collection' },
      {
        id: collections.archive.id,
        title: 'Archiv',
        description: 'Alles von früher.',
        kind: 'collection',
      },
    ]);
    const tagsOf = (found: FanPost[]) =>
      Object.fromEntries(found.map((entry) => [entry.id, entry.tags]));
    expect(tagsOf(section?.posts ?? [])).toEqual({
      [posts.diary]: ['Analog'],
      [posts.tape]: ['Analog'],
      [posts.titled]: [],
      [posts.untitled]: [],
    });
    const member = await findPosts(who, address, { as: tier });
    expect(tagsOf(member.posts)[posts.untitled]).toEqual(['Analog']);
  });

  it('narrow by a keyword only where they see it', async () => {
    const { who, address, tier, posts } = await library();
    const guest = await findPosts(who, address, { as: 'guest', tag: 'analog' });
    expect(idsOf(guest)).toEqual([posts.tape, posts.diary]);
    expect(idsOf(await findPosts(who, address, { as: 'guest', tag: '#ANALOG' }))).toEqual([
      posts.tape,
      posts.diary,
    ]);
    expect(idsOf(await findPosts(who, address, { as: tier, tag: 'Analog' }))).toEqual([
      posts.untitled,
      posts.tape,
      posts.diary,
    ]);
    expect(idsOf(await findPosts(who, address, { as: 'guest', tag: 'Unbekannt' }))).toEqual([]);
    // An empty keyword narrows nothing.
    expect(idsOf(await findPosts(who, address, { as: 'guest', tag: ' # ' }))).toHaveLength(4);
  });

  it('narrow by a collection, without drafts, never to one in the trash', async () => {
    const { who, address, collections, posts } = await library();
    expect(
      idsOf(await findPosts(who, address, { as: 'guest', collection: collections.archive.id })),
    ).toEqual([posts.diary]);
    expect(
      idsOf(await findPosts(who, address, { as: 'guest', collection: collections.drafts.id })),
    ).toEqual([]);
    for (const collection of [collections.gone.id, crypto.randomUUID()]) {
      const response = await send(
        who,
        'GET',
        `/v1/pages/${address}/posts?collection=${collection}`,
      );
      expect(response.statusCode).toBe(404);
    }
    const other = await library();
    const response = await send(
      who,
      'GET',
      `/v1/pages/${address}/posts?collection=${other.collections.archive.id}`,
    );
    expect(response.statusCode).toBe(404);
  });

  it('find nothing locked: only words in what they may see count', async () => {
    const { who, address, tier, posts } = await library();
    const search = (q: string, viewer = 'guest') => findPosts(who, address, { as: viewer, q });

    // Locked text: for readers only.
    expect(idsOf(await search('zebra'))).toEqual([]);
    expect(idsOf(await search('zebra', tier))).toEqual([posts.tape]);
    const team = await ok<FanPosts>(who, 'GET', `/v1/pages/${address}/posts?q=zebra`);
    expect(idsOf(team)).toEqual([posts.tape]);

    // The title and the part above the mark, as far as the glass shows them.
    const found = await search('bandmasch');
    expect(idsOf(found)).toEqual([posts.tape]);
    expect(found.posts[0]).toMatchObject({ open: false, body: { locked: null } });
    expect(idsOf(await search('pelikan'))).toEqual([posts.titled]);
    expect(idsOf(await search('flamingo'))).toEqual([]);
    expect(idsOf(await search('flamingo', tier))).toEqual([posts.titled]);
    expect(idsOf(await search('kranich'))).toEqual([]);
    expect(idsOf(await search('leguan'))).toEqual([posts.untitled]);
    expect(idsOf(await search('leguan kranich'))).toEqual([]);
    expect(idsOf(await search('Leguan, Kranich!', tier))).toEqual([posts.untitled]);
    expect(idsOf(await search('otter'))).toEqual([]);
    expect(idsOf(await search('otter', tier))).toEqual([posts.hidden]);

    // Keywords count with the title.
    expect(idsOf(await search('analog'))).toEqual([posts.tape, posts.diary]);
    // Drafts are not found, by anyone.
    expect(idsOf(await search('entwurf', tier))).toEqual([]);
    const raw = await send(who, 'GET', `/v1/pages/${address}/posts?as=guest&q=zebra`);
    expect(raw.body).not.toContain('Zebra');

    // Words without a letter or digit find nothing; no words narrow nothing.
    expect(idsOf(await search('?!*'))).toEqual([]);
    expect(idsOf(await search('   '))).toHaveLength(4);
  });

  it('search together with a keyword and a collection', async () => {
    const { who, address, collections, posts } = await library();
    expect(
      idsOf(await findPosts(who, address, { as: 'guest', q: 'studio', tag: 'analog' })),
    ).toEqual([posts.diary]);
    expect(
      idsOf(
        await findPosts(who, address, {
          as: 'guest',
          q: 'bänder',
          collection: collections.studio.id,
        }),
      ),
    ).toEqual([posts.tape]);
    expect(
      idsOf(
        await findPosts(who, address, {
          as: 'guest',
          q: 'bänder',
          collection: collections.archive.id,
        }),
      ),
    ).toEqual([]);
  });

  it('page through the hits with a cursor', async () => {
    const { who, creatorId, address } = await creator();
    const ids: string[] = [];
    for (let index = 0; index < 23; index += 1) {
      ids.push(
        await createPost(
          who,
          creatorId,
          post({ title: `Folge ${index}`, body: { free: 'Eine Serie.', locked: '' } }),
        ),
      );
    }
    await createPost(who, creatorId, post({ title: 'Etwas anderes' }));
    const newestFirst = [...ids].reverse();
    const first = await findPosts(who, address, { as: 'guest', q: 'serie' });
    expect(idsOf(first)).toEqual(newestFirst.slice(0, 20));
    expect(first.next).not.toBeNull();
    const second = await findPosts(who, address, {
      as: 'guest',
      q: 'serie',
      cursor: first.next ?? '',
    });
    expect(idsOf(second)).toEqual(newestFirst.slice(20));
    expect(second.next).toBeNull();
  });
});

describe('series (F-47)', () => {
  async function series(who: Identity, creatorId: string, title: string): Promise<string> {
    const response = await send(who, 'POST', `/v1/creators/${creatorId}/collections`, {
      title,
      description: 'In fünf Teilen.',
      kind: 'series',
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string }>().id;
  }

  const partsOf = async (who: Identity, creatorId: string, id: string) =>
    (await editor(who, creatorId)).collections.find((entry) => entry.id === id)?.parts;

  it('are made as a series, keep the parts in an order the creator sets', async () => {
    const { who, creatorId, address } = await creator();
    const { id: plain } = await createCollection(who, creatorId, 'Rezepte');
    const id = await series(who, creatorId, 'Die Reise');
    const made = await editor(who, creatorId);
    expect(made.collections.find((entry) => entry.id === plain)).toMatchObject({
      kind: 'collection',
      parts: [],
    });
    expect(made.collections.find((entry) => entry.id === id)).toMatchObject({
      kind: 'series',
      description: 'In fünf Teilen.',
      parts: [],
    });

    const one = await createPost(who, creatorId, post({ title: 'Teil eins', collectionIds: [id] }));
    const two = await createPost(who, creatorId, post({ title: 'Teil zwei', collectionIds: [id] }));
    const three = await createPost(
      who,
      creatorId,
      post({ title: 'Teil drei', collectionIds: [id, plain] }),
    );
    const draft = await createPost(
      who,
      creatorId,
      post({ title: 'Entwurf', status: 'draft', collectionIds: [id] }),
    );
    // New parts go last; the editor lists drafts too.
    expect(await partsOf(who, creatorId, id)).toEqual([
      { id: one, title: 'Teil eins', status: 'published' },
      { id: two, title: 'Teil zwei', status: 'published' },
      { id: three, title: 'Teil drei', status: 'published' },
      { id: draft, title: 'Entwurf', status: 'draft' },
    ]);

    // Fans find the parts in order, numbered among what they find, without the draft.
    const inSeries = await findPosts(who, address, { as: 'guest', collection: id });
    expect(idsOf(inSeries)).toEqual([one, two, three]);
    expect(inSeries.posts.map((entry) => entry.series)).toEqual([
      { id, title: 'Die Reise', part: 1, parts: 3, next: two },
      { id, title: 'Die Reise', part: 2, parts: 3, next: three },
      { id, title: 'Die Reise', part: 3, parts: 3, next: null },
    ]);
    // A collection stays newest first; the place in the series shows there too.
    const inPlain = await findPosts(who, address, { as: 'guest', collection: plain });
    expect(inPlain.posts.map((entry) => entry.series?.part)).toEqual([3]);
    const all = await findPosts(who, address, { as: 'guest' });
    expect(idsOf(all)).toEqual([three, two, one]);
    const page = await ok<FanPage>(who, 'GET', `/v1/pages/${address}?as=guest`);
    const section = page.sections.find((entry) => entry.kind === 'posts');
    expect(section?.collections?.map((entry) => [entry.title, entry.kind])).toEqual([
      ['Die Reise', 'series'],
      ['Rezepte', 'collection'],
    ]);

    // A new order: each part once, as they are now.
    const url = `/v1/creators/${creatorId}/collections/${id}/order`;
    await ok(who, 'PUT', url, { postIds: [three, one, draft, two] });
    const reordered = await findPosts(who, address, { as: 'guest', collection: id });
    expect(idsOf(reordered)).toEqual([three, one, two]);
    expect(reordered.posts[0]?.series).toMatchObject({ part: 1, parts: 3, next: one });
    await refused(who, 'PUT', url, { postIds: [three, one, two] }, 409, 'series_order_stale');
    await refused(
      who,
      'PUT',
      url,
      { postIds: [three, one, draft, two, two] },
      409,
      'series_order_stale',
    );
    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/collections/${plain}/order`,
      { postIds: [three] },
      409,
      'collection_not_series',
    );
    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/collections/00000000-0000-7000-8000-000000000000/order`,
      { postIds: [] },
      404,
      'not_found',
    );

    // A post is in one series at most.
    const other = await series(who, creatorId, 'Zweite Reise');
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ collectionIds: [id, other] }),
      422,
      'series_one',
    );
  });

  it('count only the parts a reader finds, and page through them in order', async () => {
    const { who, creatorId, address } = await creator();
    const tier = await paidTier(who, creatorId);
    const id = await series(who, creatorId, 'Lange Reise');
    const one = await createPost(who, creatorId, post({ title: 'Eins', collectionIds: [id] }));
    // Hidden from those without access (M-8): not counted for them.
    const hidden = await createPost(
      who,
      creatorId,
      post({
        title: 'Geheim',
        access: members,
        visibility: 'hidden',
        body: { free: '', locked: 'Nur für Mitglieder.' },
        collectionIds: [id],
      }),
    );
    const three = await createPost(who, creatorId, post({ title: 'Drei', collectionIds: [id] }));
    const guest = await findPosts(who, address, { as: 'guest', collection: id });
    expect(idsOf(guest)).toEqual([one, three]);
    expect(guest.posts[0]?.series).toMatchObject({ part: 1, parts: 2, next: three });
    expect(JSON.stringify(guest)).not.toContain(hidden);
    const member = await findPosts(who, address, { as: tier, collection: id });
    expect(idsOf(member)).toEqual([one, hidden, three]);
    expect(member.posts[0]?.series).toMatchObject({ part: 1, parts: 3, next: hidden });

    // More parts than a page: the next page goes on in the series' order.
    const more: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      more.push(
        await createPost(who, creatorId, post({ title: `Teil ${i}`, collectionIds: [id] })),
      );
    }
    const first = await findPosts(who, address, { as: 'guest', collection: id });
    expect(idsOf(first)).toEqual([one, three, ...more.slice(0, 18)]);
    expect(first.next).not.toBeNull();
    const second = await findPosts(who, address, {
      as: 'guest',
      collection: id,
      cursor: first.next ?? '',
    });
    expect(idsOf(second)).toEqual(more.slice(18));
    expect(second.next).toBeNull();
    expect(second.posts.at(-1)?.series).toMatchObject({ part: 22, parts: 22, next: null });
    // A search in a series finds the newest first, as every search does.
    const searched = await findPosts(who, address, { as: 'guest', collection: id, q: 'Teil' });
    expect(searched.posts[0]?.id).toBe(more.at(-1));
  });
});
