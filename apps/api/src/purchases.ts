import type { AccessControl } from '@aera/access';
import { licenseKeyOf, liveAndTrashed, type Database, type TenantDb } from '@aera/db';
import type { OrderKind, Viewer } from '@aera/domain';

/** What an order sold, as the order keeps it. */
export interface SoldItem {
  readonly id: string;
  readonly kind: OrderKind;
  readonly postId: string | null;
  readonly productId: string | null;
}

/** What a buyer sees of what they bought: its title and a licence key. */
export interface BoughtView {
  /** Null for a tip, a message or an attachment, or where the buyer may no longer see it. */
  readonly title: string | null;
  /** The licence key of a paid product order, while the product can be seen. */
  readonly licenseKey: string | null;
}

/**
 * Titles and licence keys of the orders a viewer bought at one creator. The
 * one access check decides per post and product; what it refuses (a post in
 * the trash, a locked product) is not read, and the order keeps no title.
 */
export async function boughtViews(
  access: AccessControl,
  db: Database,
  viewer: Viewer,
  creatorId: string,
  orders: readonly SoldItem[],
): Promise<ReadonlyMap<string, BoughtView>> {
  const tenant = db.forCreator(creatorId);
  const ids = (kind: 'post' | 'product') => [
    ...new Set(
      orders.flatMap((order) => {
        const id = kind === 'post' ? order.postId : order.productId;
        return order.kind === kind && id !== null ? [id] : [];
      }),
    ),
  ];
  const allowed = async (kind: 'post' | 'product') => {
    const wanted = ids(kind);
    if (wanted.length === 0) return [];
    const decisions = await access.canAccessMany(viewer, creatorId, kind, wanted);
    return wanted.filter((id) => decisions.get(id)?.allowed === true);
  };
  const [postIds, productIds] = await Promise.all([allowed('post'), allowed('product')]);
  // Also what went to the trash since: it stays for its buyers (F-59).
  const [posts, products] = await Promise.all([
    postIds.length === 0
      ? []
      : liveAndTrashed((trash) =>
          tenant.post.findMany({
            where: { id: { in: postIds }, ...trash },
            select: { id: true, title: true },
          }),
        ),
    productIds.length === 0
      ? []
      : liveAndTrashed((trash) =>
          tenant.product.findMany({
            where: { id: { in: productIds }, ...trash },
            select: { id: true, name: true },
          }),
        ),
  ]);
  const postTitles = new Map(posts.map((row) => [row.id, row.title]));
  const productNames = new Map(products.map((row) => [row.id, row.name]));

  const views = new Map<string, BoughtView>();
  for (const order of orders) {
    if (order.kind === 'post') {
      views.set(order.id, { title: postTitles.get(order.postId ?? '') ?? null, licenseKey: null });
    } else if (order.kind === 'product') {
      // The key only of a product the viewer may open now.
      const name = productNames.get(order.productId ?? '') ?? null;
      const licenseKey = name === null ? null : await licenseKeyOf(tenant, order.id);
      views.set(order.id, { title: name, licenseKey });
    } else {
      views.set(order.id, { title: null, licenseKey: null });
    }
  }
  return views;
}

/** A checked file of a bought product, for the download route. */
export interface ProductFileView {
  readonly mediaId: string;
  readonly fileName: string;
  readonly byteSize: number;
}

/**
 * The checked files of products, in their order. Callers pass only products
 * the access check allowed; the download itself is checked again. A product
 * in the trash (F-59) has the files that went there with it.
 */
export async function productFilesOf(
  tenant: TenantDb,
  productIds: readonly string[],
): Promise<ReadonlyMap<string, ProductFileView[]>> {
  const files = new Map<string, ProductFileView[]>();
  if (productIds.length === 0) return files;
  // Nested reads skip the trash filter of the tenant: it is named here.
  const rows = await tenant.productFile.findMany({
    where: { productId: { in: [...productIds] }, media: { status: 'ready' } },
    orderBy: [{ productId: 'asc' }, { position: 'asc' }],
    select: {
      productId: true,
      product: { select: { deletedAt: true } },
      media: { select: { id: true, fileName: true, byteSize: true, deletedAt: true } },
    },
  });
  for (const row of rows) {
    const gone = row.media.deletedAt;
    const withProduct =
      gone === null ||
      (row.product.deletedAt !== null && gone.getTime() === row.product.deletedAt.getTime());
    if (!withProduct) continue;
    const list = files.get(row.productId) ?? [];
    list.push({
      mediaId: row.media.id,
      fileName: row.media.fileName,
      byteSize: Number(row.media.byteSize),
    });
    files.set(row.productId, list);
  }
  return files;
}
