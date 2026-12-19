import { describe, expect, it } from 'vitest';
import { DEFAULT_GLASS, FAQ_MAX_ENTRIES, PAGE_SECTIONS } from '@aera/domain';
import { GLASS_SELECT, glassColumns, glassOfPage } from '../src/glass.js';
import {
  deleteFaqEntry,
  moveFaqEntry,
  readFaq,
  readSectionOrder,
  readSectionSwitches,
  saveFaqEntry,
  saveSectionLayout,
} from '../src/pages.js';
import { runSql, useDatabase } from './helpers.js';

/**
 * The page of section 6: description and «Über mich» on the page, the
 * order of the sections, and finding a page by its address.
 */

const ctx = useDatabase();

let counter = 0;
const address = () => `seite-${Date.now().toString(36)}${(counter++).toString(36)}`;

async function opened() {
  const user = await ctx.client.user.create({
    data: { email: `${address()}@example.test` },
  });
  const slug = address();
  const { creatorId } = await ctx.db.onboarding.openCreator({
    userId: user.id,
    address: slug,
    name: 'Mara Lindqvist',
    accentColor: '#ffb38c',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: false,
    at: new Date('2026-12-11T09:00:00.000Z'),
  });
  return { slug, creatorId, tenant: ctx.db.forCreator(creatorId) };
}

async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: '23514', constraint });
}

describe('finding a page by its address', () => {
  it('returns the creator behind an address and nothing for others', async () => {
    const { slug, creatorId } = await opened();
    await expect(ctx.db.pages.creatorAt(slug)).resolves.toBe(creatorId);
    await expect(ctx.db.pages.creatorAt('gibt-es-nicht')).resolves.toBeNull();
  });
});

describe('texts of the page', () => {
  it('starts with an empty description and «Über mich», and saves both', async () => {
    const { tenant, creatorId } = await opened();
    const page = await tenant.page.findUniqueOrThrow({ where: { creatorId } });
    expect(page.tagline).toBe('');
    expect(page.about).toBe('');
    const saved = await tenant.page.update({
      where: { creatorId },
      data: { tagline: 'Musik aus dem Nachtbus.', about: 'Erster Absatz.\n\nZweiter.' },
    });
    expect(saved.about).toBe('Erster Absatz.\n\nZweiter.');
  });

  it('keeps the description on one trimmed line of at most 140 characters', async () => {
    const { creatorId } = await opened();
    const update = (tagline: string) =>
      runSql(ctx.url, 'UPDATE pages SET tagline = $1 WHERE creator_id = $2', [tagline, creatorId]);
    await expect(update('x'.repeat(140))).resolves.toBeDefined();
    await expectCheck(update('x'.repeat(141)), 'pages_tagline_length');
    await expectCheck(update(' davor'), 'pages_tagline_length');
    await expectCheck(update('zwei\nZeilen'), 'pages_tagline_length');
  });

  it('keeps «Über mich» at 1200 characters at most, with line breaks', async () => {
    const { creatorId } = await opened();
    const update = (about: string) =>
      runSql(ctx.url, 'UPDATE pages SET about = $1 WHERE creator_id = $2', [about, creatorId]);
    await expect(update(`Hallo\n\n${'x'.repeat(1193)}`)).resolves.toBeDefined();
    await expectCheck(update('x'.repeat(1201)), 'pages_about_length');
  });
});

describe('order of the sections', () => {
  it('reads the default order while nothing is stored', async () => {
    const { tenant } = await opened();
    await expect(readSectionOrder(tenant)).resolves.toEqual([...PAGE_SECTIONS]);
  });

  it('stores the order and the areas together and reads them back', async () => {
    const { tenant, creatorId } = await opened();
    await saveSectionLayout(tenant, {
      shown: ['tips', 'about', 'posts'],
      areasOn: ['tips'],
      areasOff: ['membership'],
    });
    await expect(readSectionOrder(tenant)).resolves.toEqual([
      'tips',
      'about',
      'posts',
      'membership',
      'shop',
      'courses',
      'forum',
      'channels',
      'events',
      'faq',
    ]);
    const creator = await tenant.creator.findUniqueOrThrow({ where: { id: creatorId } });
    expect(creator.areasOn).toEqual(['tips']);
    expect(creator.areasOff).toEqual(['membership']);

    // A second layout replaces the first one whole.
    await saveSectionLayout(tenant, { shown: ['about'], areasOn: [], areasOff: [] });
    await expect(readSectionOrder(tenant)).resolves.toEqual([...PAGE_SECTIONS]);
  });

  it('keeps one place per section and creator', async () => {
    const { tenant, creatorId } = await opened();
    await saveSectionLayout(tenant, { shown: ['about'], areasOn: [], areasOff: [] });
    await expect(
      tenant.pageSection.update({
        where: { creatorId_kind: { creatorId, kind: 'tips' } },
        data: { position: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expectCheck(
      runSql(
        ctx.url,
        `UPDATE page_sections SET position = -1 WHERE creator_id = $1 AND kind = 'tips'`,
        [creatorId],
      ),
      'page_sections_position_positive',
    );
  });

  it('leaves the order of other creators alone', async () => {
    const a = await opened();
    const b = await opened();
    await saveSectionLayout(a.tenant, { shown: ['tips', 'about'], areasOn: [], areasOff: [] });
    await saveSectionLayout(b.tenant, { shown: ['about'], areasOn: [], areasOff: [] });
    await expect(readSectionOrder(a.tenant)).resolves.toEqual([
      'tips',
      'about',
      'membership',
      'posts',
      'shop',
      'courses',
      'forum',
      'channels',
      'events',
      'faq',
    ]);
  });

  it('refuses rows of a creator that has no page', async () => {
    const { creatorId } = await opened();
    const other = await ctx.client.creator.create({ data: { slug: address() } });
    await expect(
      ctx.client.pageSection.create({ data: { creatorId: other.id, kind: 'about', position: 0 } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    expect(creatorId).not.toBe(other.id);
  });
});

describe('the FAQ (S-3, F-05)', () => {
  it('is on the page exactly while the stored layout holds it', async () => {
    const { tenant, creatorId } = await opened();
    await expect(readSectionSwitches(tenant, creatorId, ['posts'])).resolves.toEqual({
      areas: ['posts'],
      own: [],
    });
    await saveSectionLayout(tenant, { shown: ['faq', 'about'], areasOn: [], areasOff: [] });
    await expect(readSectionSwitches(tenant, creatorId, [])).resolves.toEqual({
      areas: [],
      own: ['faq'],
    });
    expect((await readSectionOrder(tenant)).slice(0, 2)).toEqual(['faq', 'about']);
    await saveSectionLayout(tenant, { shown: ['about'], areasOn: [], areasOff: [] });
    const page = await tenant.page.findUniqueOrThrow({ where: { creatorId } });
    expect(page.faqShown).toBe(false);
  });

  it('adds at the end, changes, moves and removes questions', async () => {
    const { tenant } = await opened();
    const first = await saveFaqEntry(tenant, { id: null, question: 'Eins?', answer: 'Ja.' });
    const second = await saveFaqEntry(tenant, { id: null, question: 'Zwei?', answer: 'Nein.' });
    const third = await saveFaqEntry(tenant, {
      id: null,
      question: 'Drei?',
      answer: 'Vielleicht.',
    });
    if (first.kind !== 'saved' || second.kind !== 'saved' || third.kind !== 'saved') {
      throw new Error('not saved');
    }
    const ids = async () => (await readFaq(tenant)).map((entry) => entry.question);
    await expect(ids()).resolves.toEqual(['Eins?', 'Zwei?', 'Drei?']);

    await expect(
      saveFaqEntry(tenant, { id: second.id, question: 'Zwei!', answer: 'Doch.' }),
    ).resolves.toEqual({ kind: 'saved', id: second.id });
    await expect(moveFaqEntry(tenant, third.id, -1)).resolves.toBe(true);
    await expect(ids()).resolves.toEqual(['Eins?', 'Drei?', 'Zwei!']);
    await expect(moveFaqEntry(tenant, first.id, -1)).resolves.toBe(true);
    await expect(ids()).resolves.toEqual(['Eins?', 'Drei?', 'Zwei!']);

    await expect(deleteFaqEntry(tenant, third.id)).resolves.toBe(true);
    await expect(deleteFaqEntry(tenant, third.id)).resolves.toBe(false);
    await expect(moveFaqEntry(tenant, third.id, 1)).resolves.toBe(false);
    await expect(
      saveFaqEntry(tenant, { id: third.id, question: 'Weg?', answer: 'Ja.' }),
    ).resolves.toEqual({ kind: 'not_found' });
    // A question added after a removal goes to the end.
    await saveFaqEntry(tenant, { id: null, question: 'Vier?', answer: 'Ja.' });
    await expect(ids()).resolves.toEqual(['Eins?', 'Zwei!', 'Vier?']);
  });

  it('holds no more questions than the limit, even when added at once', async () => {
    const { tenant } = await opened();
    const results = await Promise.all(
      Array.from({ length: FAQ_MAX_ENTRIES + 3 }, (_, index) =>
        saveFaqEntry(tenant, { id: null, question: `Frage ${index}?`, answer: 'Ja.' }),
      ),
    );
    expect(results.filter((result) => result.kind === 'saved')).toHaveLength(FAQ_MAX_ENTRIES);
    expect(results.filter((result) => result.kind === 'full')).toHaveLength(3);
    await expect(readFaq(tenant)).resolves.toHaveLength(FAQ_MAX_ENTRIES);
  });

  it('keeps each creator’s questions to itself', async () => {
    const a = await opened();
    const b = await opened();
    const saved = await saveFaqEntry(a.tenant, { id: null, question: 'Nur A?', answer: 'Ja.' });
    if (saved.kind !== 'saved') throw new Error('not saved');
    await expect(
      saveFaqEntry(b.tenant, { id: saved.id, question: 'Von B?', answer: 'Ja.' }),
    ).resolves.toEqual({ kind: 'not_found' });
    await expect(moveFaqEntry(b.tenant, saved.id, 1)).resolves.toBe(false);
    await expect(deleteFaqEntry(b.tenant, saved.id)).resolves.toBe(false);
    await expect(readFaq(b.tenant)).resolves.toEqual([]);
    await expect(readFaq(a.tenant)).resolves.toEqual([
      { id: saved.id, question: 'Nur A?', answer: 'Ja.' },
    ]);
  });

  it('keeps a question to one trimmed line and an answer within its length', async () => {
    const { creatorId } = await opened();
    const row = (question: string, answer: string, position = 0) =>
      runSql(
        ctx.url,
        `INSERT INTO faq_entries (id, creator_id, position, question, answer, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
        [creatorId, position, question, answer],
      );
    await expectCheck(row(' Wie?', 'Ja.'), 'faq_entries_question_length');
    await expectCheck(row('Wie\noft?', 'Ja.'), 'faq_entries_question_length');
    await expectCheck(row('', 'Ja.'), 'faq_entries_question_length');
    await expectCheck(row('x'.repeat(201), 'Ja.'), 'faq_entries_question_length');
    await expectCheck(row('Wie?', ''), 'faq_entries_answer_length');
    await expectCheck(row('Wie?', 'Ja.\n'), 'faq_entries_answer_length');
    await expectCheck(row('Wie?', 'x'.repeat(2001)), 'faq_entries_answer_length');
    await expectCheck(row('Wie?', 'Ja.', -1), 'faq_entries_position_positive');
    await expect(row('x'.repeat(200), `Ja.\n\n${'x'.repeat(1995)}`)).resolves.toBeDefined();
  });
});

describe('the frosted glass of the page (M-7)', () => {
  it('starts as the template shows it and keeps what the creator sets', async () => {
    const { tenant, creatorId } = await opened();
    const page = await tenant.page.findUniqueOrThrow({
      where: { creatorId },
      select: GLASS_SELECT,
    });
    expect(glassOfPage(page)).toEqual(DEFAULT_GLASS);
    const own = {
      strength: 3 as const,
      showTitle: false,
      showDate: true,
      showMediaCount: false,
      showDuration: true,
      showFileDetails: false,
      text: '  Neue   Folge jeden Freitag.  ',
      teaser: 'long' as const,
      showCommentCount: false,
    };
    const saved = await tenant.page.update({
      where: { creatorId },
      data: glassColumns(own),
      select: GLASS_SELECT,
    });
    expect(glassOfPage(saved)).toEqual({ ...own, text: 'Neue Folge jeden Freitag.' });
  });

  it('keeps the strength between 1 and 3 and the text to one trimmed line of 120', async () => {
    const { creatorId } = await opened();
    const set = (column: string, value: unknown) =>
      runSql(ctx.url, `UPDATE pages SET ${column} = $1 WHERE creator_id = $2`, [value, creatorId]);
    await expect(set('glass_strength', 1)).resolves.toBeDefined();
    await expectCheck(set('glass_strength', 0), 'pages_glass_strength_valid');
    await expectCheck(set('glass_strength', 4), 'pages_glass_strength_valid');
    await expect(set('glass_text', 'x'.repeat(120))).resolves.toBeDefined();
    await expectCheck(set('glass_text', 'x'.repeat(121)), 'pages_glass_text_valid');
    await expectCheck(set('glass_text', ' davor'), 'pages_glass_text_valid');
    await expectCheck(set('glass_text', 'zwei\nZeilen'), 'pages_glass_text_valid');
  });
});

describe('publishing a page (MB-8)', () => {
  const AT = new Date('2026-12-11T12:00:00.000Z');
  const actor = (userId: string) => ({ kind: 'user' as const, userId });

  it('is a draft at first and goes live once, with an audit entry', async () => {
    const { slug, creatorId } = await opened();
    const owner = await ctx.client.creatorMember.findFirstOrThrow({ where: { creatorId } });
    expect(await ctx.db.pages.publicationAt(slug)).toEqual({ creatorId, publishedAt: null });
    expect(await ctx.db.pages.publicationAt(`${slug}-x`)).toBeNull();

    const change = { at: AT, actor: actor(owner.userId), reason: 'Seite veröffentlicht' };
    const adult = { ...change, needsConsent: false };
    expect(await ctx.db.pages.publish(creatorId, { ...adult, requestId: 'req-1' })).toEqual({
      kind: 'published',
      at: AT,
    });
    expect(await ctx.db.pages.publish(creatorId, adult)).toEqual({ kind: 'live_already' });
    expect(await ctx.db.pages.publicationAt(slug)).toEqual({ creatorId, publishedAt: AT });

    const later = new Date(AT.getTime() + 60_000);
    expect(await ctx.db.pages.unpublish(creatorId, { ...change, at: later })).toBe(true);
    expect(await ctx.db.pages.unpublish(creatorId, { ...change, at: later })).toBe(false);
    expect(await ctx.db.pages.publicationAt(slug)).toEqual({ creatorId, publishedAt: null });

    const audit = await ctx.client.auditLog.findMany({
      where: { creatorId, targetType: 'page' },
      orderBy: { occurredAt: 'asc' },
      select: { action: true, actorUserId: true, targetId: true, requestId: true },
    });
    expect(audit).toEqual([
      {
        action: 'page.published',
        actorUserId: owner.userId,
        targetId: creatorId,
        requestId: 'req-1',
      },
      {
        action: 'page.unpublished',
        actorUserId: owner.userId,
        targetId: creatorId,
        requestId: null,
      },
    ]);
  });

  it('touches only the page it was asked for', async () => {
    const one = await opened();
    const other = await opened();
    const owner = await ctx.client.creatorMember.findFirstOrThrow({
      where: { creatorId: one.creatorId },
    });
    await ctx.db.pages.publish(one.creatorId, {
      at: AT,
      actor: actor(owner.userId),
      reason: 'Seite veröffentlicht',
      needsConsent: false,
    });
    expect((await ctx.db.pages.publicationAt(other.slug))?.publishedAt).toBeNull();
  });

  it('keeps what search engines show to one trimmed line of limited length', async () => {
    const { creatorId } = await opened();
    const set = (column: 'seo_title' | 'seo_description', text: string) =>
      runSql(ctx.url, `UPDATE pages SET ${column} = $1 WHERE creator_id = $2`, [text, creatorId]);
    await expect(set('seo_title', 'M'.repeat(70))).resolves.toBeDefined();
    await expect(set('seo_description', 'd'.repeat(160))).resolves.toBeDefined();
    await expectCheck(set('seo_title', 'M'.repeat(71)), 'pages_seo_title_valid');
    await expectCheck(set('seo_title', ' Mara'), 'pages_seo_title_valid');
    await expectCheck(set('seo_title', 'Mara\nLindqvist'), 'pages_seo_title_valid');
    await expectCheck(set('seo_description', 'd'.repeat(161)), 'pages_seo_description_valid');
    await expectCheck(set('seo_description', 'Musik '), 'pages_seo_description_valid');
    await expectCheck(set('seo_description', 'Musik\r'), 'pages_seo_description_valid');
  });
});

describe('the plan of a creator (F-12)', () => {
  it('starts on standard, shows «Erstellt mit Aera», and logs each change of plan', async () => {
    const { creatorId, tenant } = await opened();
    const admin = await ctx.client.user.create({ data: { email: `${address()}@example.test` } });
    const creator = await tenant.creator.findUniqueOrThrow({
      where: { id: creatorId },
      select: { plan: true },
    });
    expect(creator.plan).toBe('standard');
    const page = await tenant.page.findUniqueOrThrow({
      where: { creatorId },
      select: { madeWith: true },
    });
    expect(page.madeWith).toBe(true);

    const by = { actorUserId: admin.id, reason: 'Pro vereinbart.' };
    await expect(ctx.db.pages.setPlan(creatorId, 'pro', by)).resolves.toEqual({ changed: true });
    await expect(ctx.db.pages.setPlan(creatorId, 'pro', by)).resolves.toEqual({ changed: false });
    await expect(
      ctx.db.pages.setPlan(creatorId, 'standard', { ...by, reason: 'Pro beendet.' }),
    ).resolves.toEqual({ changed: true });
    await expect(ctx.db.pages.setPlan(crypto.randomUUID(), 'pro', by)).resolves.toBeNull();

    const logged = await ctx.client.auditLog.findMany({
      where: { action: 'plan.changed', targetId: creatorId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { actorUserId: true, creatorId: true, reason: true, metadata: true },
    });
    expect(logged).toEqual([
      {
        actorUserId: admin.id,
        creatorId,
        reason: 'Pro vereinbart.',
        metadata: { from: 'standard', to: 'pro' },
      },
      {
        actorUserId: admin.id,
        creatorId,
        reason: 'Pro beendet.',
        metadata: { from: 'pro', to: 'standard' },
      },
    ]);
  });
});
