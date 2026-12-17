import { expect, type Page } from '@playwright/test';
import { openPage, setUpSecondFactor, type Creator } from './creator';
import { pdfDocument } from './image';
import { pollGet } from './poll';

/**
 * A live page that sells (BAUPLAN section 19): a post sold on its own behind
 * the glass, a product with a file and licence keys, and tips. The payout is
 * set up at the Stripe stand-in, as selling requires. Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

const chf = (amount: number) => [
  { currency: 'CHF', amount, suggestedAmount: null, converted: false },
];

export interface ShopScene {
  readonly creator: Creator;
  readonly post: {
    readonly id: string;
    readonly title: string;
    readonly free: string;
    readonly locked: string;
  };
  readonly product: {
    readonly id: string;
    readonly name: string;
    readonly fileName: string;
    readonly keys: readonly string[];
  };
}

/** Sets up the payout as the creator would at Stripe, through its stand-in. */
export async function setUpPayout(page: Page, creator: Creator): Promise<void> {
  const base = `/v1/creators/${creator.creatorId}/payouts`;
  const link = await page.request.post(`${base}/link`, {
    headers: headersOf(creator),
    data: { country: 'CH', returnTo: 'page' },
  });
  expect(link.status(), 'POST payouts/link').toBe(200);
  const { url } = (await link.json()) as { url: string };
  // «Angaben bestätigen» on the stand-in's setup page.
  const confirmed = await page.request.post(url, { maxRedirects: 0 });
  expect(confirmed.status(), 'confirm at Stripe').toBe(303);
  const sync = await page.request.post(`${base}/sync`, { headers: headersOf(creator) });
  expect(sync.status(), 'POST payouts/sync').toBe(200);
}

/** Uploads a PDF as the product dialog does and waits until the worker has passed it. */
function uploadFile(page: Page, creator: Creator, fileName: string): Promise<string> {
  return uploadMedia(page, creator, {
    purpose: 'file',
    fileName,
    contentType: 'application/pdf',
    file: pdfDocument(),
  });
}

/** Uploads a file as the dialogs do and waits until the worker has passed it. */
export async function uploadMedia(
  page: Page,
  creator: Creator,
  upload: {
    purpose: 'file' | 'image' | 'product_image';
    fileName: string;
    contentType: string;
    file: Buffer;
  },
): Promise<string> {
  const { file, fileName } = upload;
  const base = `/v1/creators/${creator.creatorId}/media`;
  const start = await page.request.post(base, {
    headers: headersOf(creator),
    data: {
      purpose: upload.purpose,
      fileName,
      contentType: upload.contentType,
      byteSize: file.length,
    },
  });
  expect(start.status(), 'POST media').toBe(201);
  const { media, upload: target } = (await start.json()) as {
    media: { id: string };
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await page.request.put(target.url, { headers: target.headers, data: file });
  expect(put.ok(), 'PUT upload').toBe(true);
  const done = await page.request.post(`${base}/${media.id}/complete`, {
    headers: headersOf(creator),
  });
  expect(done.ok(), 'POST complete').toBe(true);
  await expect
    .poll(
      async () => {
        const response = await pollGet(page.request, `${base}/${media.id}`);
        if (response === null) return null;
        return ((await response.json()) as { status: string }).status;
      },
      { message: `${fileName} is checked`, timeout: 60_000 },
    )
    .toBe('ready');
  return media.id;
}

/** The page of {@link ShopScene}, live; the creator stays signed in on `page`. */
export async function shopScene(page: Page, label: string): Promise<ShopScene> {
  // Music: posts, shop and tips. The first offer comes below, sold on its own.
  const creator = await openPage(page, label, { noOffer: true });
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);

  const post = {
    title: 'Die Demo zum neuen Album',
    free: 'Wie der erste Song entstanden ist.',
    locked: 'Erst kam die Bassline, dann drei Nächte lang nichts.',
  };
  const written = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'purchase', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: chf(300),
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(written.status(), 'POST post').toBe(201);
  const postId = ((await written.json()) as { id: string }).id;

  const product = {
    name: 'Notenheft',
    fileName: 'notenheft.pdf',
    keys: ['AERA-E2E-0001', 'AERA-E2E-0002', 'AERA-E2E-0003'],
  };
  const fileId = await uploadFile(page, creator, product.fileName);
  const sold = await page.request.post(`/v1/creators/${creator.creatorId}/products`, {
    headers: headersOf(creator),
    data: {
      name: product.name,
      description: 'Alle Songs des Albums mit Akkorden.',
      priceKind: 'fixed',
      prices: chf(1200),
      fileIds: [fileId],
      licenseKeys: product.keys,
    },
  });
  expect(sold.status(), 'POST product').toBe(201);
  const productId = ((await sold.json()) as { id: string }).id;

  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status(), 'publish').toBe(200);
  return {
    creator,
    post: { id: postId, ...post },
    product: { id: productId, ...product },
  };
}
