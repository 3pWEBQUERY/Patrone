import { describe, expect, it } from 'vitest';
import { DEFAULT_GLASS, PAGE_SECTIONS } from '@aera/domain';
import { GLASS_SELECT, glassColumns, glassOfPage } from '../src/glass.js';
import { readSectionOrder, saveSectionLayout } from '../src/pages.js';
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
