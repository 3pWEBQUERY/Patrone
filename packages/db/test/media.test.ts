import { describe, expect, it } from 'vitest';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { SOFT_DELETE_MODELS } from '../src/tenant.js';
import { SOFT_DELETE_TABLES } from '../src/trash.js';
import { createCreator, runSql, useDatabase } from './helpers.js';

/**
 * Uploaded files (section 4): bound to their creator, hidden once deleted
 * unless a query asks for the trash, and moving only forward.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const READY = {
  status: 'ready' as const,
  contentType: 'image/jpeg',
  width: 1200,
  height: 800,
  variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 2048 }],
};

async function newMedia(overrides: Record<string, unknown> = {}) {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const media = await tenant.media.create({
    data: {
      creatorId: creator.id,
      uploadedBy: owner.id,
      purpose: 'image',
      fileName: 'Sonnenuntergang.jpg',
      declaredType: 'image/jpeg',
      byteSize: 2048n,
      uploadExpiresAt: new Date(Date.now() + HOUR),
      ...overrides,
    },
  });
  return { creator, owner, tenant, media };
}

const finish = { processedAt: new Date() };

describe('media in a creator context', () => {
  it('belongs to the creator that uploads it', async () => {
    const { creator, media } = await newMedia();
    expect(media).toMatchObject({
      creatorId: creator.id,
      status: 'awaiting_upload',
      deletedAt: null,
    });

    const other = await createCreator(ctx.client);
    const outsider = ctx.db.forCreator(other.creator.id);
    expect(await outsider.media.findUnique({ where: { id: media.id } })).toBeNull();
    expect(await outsider.media.count()).toBe(0);
  });

  it('stays out of every query once deleted, except the ones that ask for the trash', async () => {
    const { tenant, media } = await newMedia();
    const kept = await tenant.media.create({
      data: {
        creatorId: media.creatorId,
        uploadedBy: media.uploadedBy,
        purpose: 'file',
        fileName: 'Noten.pdf',
        declaredType: 'application/pdf',
        byteSize: 10n,
        uploadExpiresAt: new Date(Date.now() + HOUR),
      },
    });
    await tenant.media.update({ where: { id: media.id }, data: { deletedAt: new Date() } });

    expect(await tenant.media.findUnique({ where: { id: media.id } })).toBeNull();
    expect((await tenant.media.findMany()).map((row) => row.id)).toEqual([kept.id]);
    expect(await tenant.media.count()).toBe(1);
    // Deleting twice finds nothing to delete.
    await expect(
      tenant.media.update({ where: { id: media.id }, data: { deletedAt: new Date() } }),
    ).rejects.toThrow();

    const trash = await tenant.media.findMany({ where: { deletedAt: { not: null } } });
    expect(trash.map((row) => row.id)).toEqual([media.id]);

    // Restoring names the trash on purpose.
    await tenant.media.update({
      where: { id: media.id, deletedAt: { not: null } },
      data: { deletedAt: null },
    });
    expect(await tenant.media.count()).toBe(2);
  });

  it('keeps the trash filter and the trash job in step', () => {
    // Tables are the plural of their model, except media.
    const tableOf = (model: string) => (model === 'Media' ? 'media' : `${model.toLowerCase()}s`);
    expect([...SOFT_DELETE_MODELS].map(tableOf).sort()).toEqual([...SOFT_DELETE_TABLES].sort());
  });
});

describe('media rules (AE007 and checks)', () => {
  it('keep the length of audio and video only, positive, and fixed once ready', async () => {
    const { tenant, media } = await newMedia({ purpose: 'audio', declaredType: 'audio/mpeg' });
    await tenant.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    await expect(
      tenant.media.update({ where: { id: media.id }, data: { durationMs: 0 } }),
    ).rejects.toThrow(/media_duration_ms_valid/);
    await tenant.media.update({
      where: { id: media.id },
      data: {
        ...READY,
        contentType: 'audio/mpeg',
        width: null,
        height: null,
        durationMs: 90_500,
        ...finish,
      },
    });
    const later = await tenant.media
      .update({ where: { id: media.id }, data: { durationMs: 1000 } })
      .catch((reason: unknown) => translateDbError(reason));
    expect(later).toMatchObject({ rule: 'mediaChange' });

    const picture = await newMedia();
    await expect(
      picture.tenant.media.update({ where: { id: picture.media.id }, data: { durationMs: 1000 } }),
    ).rejects.toThrow(/media_duration_ms_valid/);
  });

  it('only move forward: awaiting upload, processing, ready or rejected', async () => {
    const { tenant, media } = await newMedia();
    await tenant.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    await tenant.media.update({ where: { id: media.id }, data: { ...READY, ...finish } });

    for (const status of ['awaiting_upload', 'processing'] as const) {
      const error = await tenant.media
        .update({ where: { id: media.id }, data: { status, processedAt: null } })
        .catch((reason: unknown) => translateDbError(reason));
      expect(error).toBeInstanceOf(DbRuleViolation);
      expect(error).toMatchObject({ rule: 'mediaChange' });
    }
    // A ready file can still go to the trash and back.
    await tenant.media.update({ where: { id: media.id }, data: { deletedAt: new Date() } });
  });

  it('cannot skip the check or be described anew once finished', async () => {
    const { tenant, media } = await newMedia();
    const skip = await tenant.media
      .update({ where: { id: media.id }, data: { ...READY, ...finish } })
      .catch((reason: unknown) => translateDbError(reason));
    expect(skip).toMatchObject({ rule: 'mediaChange' });

    await tenant.media.update({
      where: { id: media.id },
      data: { status: 'rejected', rejection: 'upload_missing', ...finish },
    });
    const again = await tenant.media
      .update({ where: { id: media.id }, data: { rejection: 'infected' } })
      .catch((reason: unknown) => translateDbError(reason));
    expect(again).toMatchObject({ rule: 'mediaChange' });
  });

  it('keep who uploaded what for what', async () => {
    const { creator, media } = await newMedia();
    const other = await createCreator(ctx.client);
    for (const [column, value] of [
      ['uploaded_by', other.owner.id],
      ['purpose', 'avatar'],
      ['file_name', 'anders.jpg'],
      ['byte_size', 1],
      ['declared_type', 'image/png'],
    ] as const) {
      await expect(
        runSql(ctx.url, `UPDATE media SET ${column} = $1 WHERE id = $2`, [value, media.id]),
      ).rejects.toMatchObject({ code: 'AE007' });
    }
    expect(creator.id).toBe(media.creatorId);
  });

  it('refuse rows that make no sense', async () => {
    const { tenant, media } = await newMedia();
    const cases: [string, Record<string, unknown>][] = [
      ['media_byte_size_positive', { byteSize: 0n }],
      ['media_file_name_present', { fileName: '   ' }],
      ['media_declared_type_length', { declaredType: '' }],
      ['media_rejection_matches_status', { rejection: 'infected' }],
      ['media_dimensions_positive', { width: 0 }],
      ['media_upload_expiry_after_start', { uploadExpiresAt: new Date(Date.now() - HOUR) }],
      ['media_finished_when_processed', { processedAt: new Date() }],
    ];
    for (const [constraint, data] of cases) {
      await expect(
        tenant.media.create({
          data: {
            creatorId: media.creatorId,
            uploadedBy: media.uploadedBy,
            purpose: 'image',
            fileName: 'x.jpg',
            declaredType: 'image/jpeg',
            byteSize: 1n,
            uploadExpiresAt: new Date(Date.now() + HOUR),
            ...data,
          },
        }),
        constraint,
      ).rejects.toThrow(constraint);
    }

    await tenant.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    await expect(
      tenant.media.update({
        where: { id: media.id },
        data: { ...READY, contentType: null, ...finish },
      }),
    ).rejects.toThrow('media_ready_is_described');
    await expect(
      tenant.media.update({ where: { id: media.id }, data: { ...READY, variants: [], ...finish } }),
    ).rejects.toThrow('media_ready_is_described');
    await expect(
      runSql(ctx.url, `UPDATE media SET variants = '{}'::jsonb WHERE id = $1`, [media.id]),
    ).rejects.toMatchObject({ constraint: 'media_variants_array' });
  });
});
