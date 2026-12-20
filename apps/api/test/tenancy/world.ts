import {
  addCalendarMonths,
  buildJournal,
  dayOf,
  formatCalendarDate,
  money,
  PLATFORM_TIME_ZONE,
} from '@aera/domain';
import {
  answerConversation,
  attachProviderRefund,
  completeRefund,
  openMembership,
  openOrder,
  postJournal,
  raiseTestStreamAlert,
  renewStreamAlertLink,
  setPostCollections,
  setPostMedia,
  setPostRules,
  setPostTags,
  requestRefund,
  ringForInboxAnswer,
  ringForMentions,
  saveInboxSettings,
  saveReplyTemplate,
  writeAsFan,
  type Database,
  type PrismaClient,
  createPromoCode,
} from '@aera/db';
import { payTestMembership } from '@aera/db/testing';
import { hashToken, newToken } from '../../src/auth/tokens.js';

/**
 * Two creators. A holds data that must never reach an outsider; B is the
 * outsider who, from section 3 on, is signed in while probing A.
 */
export interface World {
  readonly a: {
    readonly creatorId: string;
    readonly slug: string;
    readonly ownerId: string;
    readonly ownerEmail: string;
    readonly fanId: string;
    readonly fanEmail: string;
    readonly entitlementId: string;
    readonly tierId: string;
    readonly tierName: string;
    readonly pageName: string;
    /** Description and «Über mich» of A's page, a draft only A's team sees. */
    readonly pageTagline: string;
    readonly pageAbout: string;
    /** A question of A's FAQ (F-05), on a page that hides the FAQ. */
    readonly faqEntryId: string;
    readonly faqQuestion: string;
    readonly faqAnswer: string;
    /** The request for consent of A's guardian, and whom it asks. */
    readonly consentId: string;
    readonly guardianName: string;
    readonly guardianEmail: string;
    readonly transactionId: string;
    readonly idempotencyKey: string;
    readonly ownerSessionId: string;
    readonly ownerPasskeyId: string;
    /** The passkey's credential id as browsers send it (base64url). */
    readonly ownerCredentialId: string;
    /** A protected file of A, checked and ready. */
    readonly mediaId: string;
    readonly mediaFileName: string;
    readonly productId: string;
    readonly productName: string;
    readonly productFileId: string;
    readonly productFileName: string;
    readonly licenseKey: string;
    /** A post for members with a locked text and A's protected picture. */
    readonly membersPostId: string;
    readonly membersPostTitle: string;
    readonly membersPostFree: string;
    readonly membersPostLocked: string;
    /** A public poll, live, with an answer A's fan chose. */
    readonly pollPostId: string;
    readonly pollTitle: string;
    readonly pollOptionId: string;
    readonly pollOptionLabel: string;
    /** A comment of A's fan under the poll (F-46). */
    readonly commentId: string;
    readonly commentBody: string;
    /** A saved price for posts. */
    readonly priceTemplateId: string;
    readonly priceTemplateName: string;
    /** A collection holding the members' post, which carries a keyword. */
    readonly collectionId: string;
    readonly collectionTitle: string;
    readonly collectionDescription: string;
    readonly postTag: string;
    /** The team's note on A's fan (ST-4). */
    readonly memberNote: string;
    /** A sign-in link A's owner asked for and has not used; a secret, not a marker. */
    readonly pendingLinkToken: string;
    /** A's profile picture: public by design, so not a marker. */
    readonly avatarId: string;
    /** An audio post for members, where A's fan stopped listening. */
    readonly audioPostId: string;
    readonly audioPostTitle: string;
    readonly audioMediaId: string;
    readonly audioFileName: string;
    /** A ready export of the data of A's fan. */
    readonly exportId: string;
    /** A's payout account at the provider, its status reason and a payout. */
    readonly providerAccountId: string;
    readonly payoutReason: string;
    readonly payoutId: string;
    readonly providerPayoutId: string;
    readonly payoutAmount: string;
    /** Two open tips for A (section 19): one of A's fan, one of a guest. */
    readonly orderId: string;
    readonly guestOrderId: string;
    readonly guestEmail: string;
    readonly tipMessage: string;
    /** A fan's and a guest's memberships of A, waiting for the checkout (section 20). */
    readonly membershipId: string;
    readonly guestMembershipId: string;
    readonly guestMemberEmail: string;
    /** A paid membership of A with its numbered receipt (section 20, F-64). */
    readonly paidMembershipId: string;
    readonly paidMemberEmail: string;
    readonly membershipPaymentId: string;
    readonly membershipReceiptNumber: string;
    /** A part of that invoice refunded, with its credit note (section 22). */
    readonly membershipLedgerPaymentId: string;
    readonly refundId: string;
    readonly refundReason: string;
    readonly providerRefundId: string;
    readonly creditNoteNumber: string;
    /** A's fan wrote to A, and A's team answered with a paid picture (section 24). */
    readonly conversationId: string;
    readonly fanMessageId: string;
    readonly fanMessage: string;
    readonly answerId: string;
    readonly answer: string;
    readonly attachmentId: string;
    readonly attachmentMediaId: string;
    readonly attachmentFileName: string;
    /** A paid message of A's fan, still at the checkout: only the fan sees it. */
    readonly messageOrderId: string;
    readonly unpaidMessage: string;
    /** A reply template of A's team (F-73 point 8). */
    readonly templateId: string;
    readonly templateName: string;
    readonly templateBody: string;
    /** A short link of A's page (F-48), with its code and the channel's name. */
    readonly shortLinkId: string;
    readonly shortLinkCode: string;
    readonly shortLinkName: string;
    /** A promo code of A (F-92). */
    readonly promoCodeId: string;
    readonly promoCode: string;
    /** A test alert of A's stream (section 25, F-74). */
    readonly streamAlertId: string;
    /** A's chat channel for its tier (F-98): a fan's message and an answer in its thread. */
    readonly channelId: string;
    readonly channelName: string;
    readonly channelDescription: string;
    readonly channelMessageId: string;
    readonly channelMessageBody: string;
    readonly channelReplyId: string;
    readonly channelReplyBody: string;
    /** A picture of A's fan in that message (F-98). */
    readonly channelPictureId: string;
    readonly channelPictureFileName: string;
    /** A's forum for members (F-94): an area, a fan's picture topic and answer, a poll. */
    readonly forumId: string;
    readonly forumName: string;
    readonly forumDescription: string;
    readonly forumTopicId: string;
    readonly forumTopicTitle: string;
    readonly forumTopicBody: string;
    readonly forumPictureId: string;
    readonly forumPictureFileName: string;
    readonly forumReplyId: string;
    readonly forumReplyBody: string;
    readonly forumPollId: string;
    readonly forumPollTitle: string;
    readonly forumOptionId: string;
    readonly forumOptionLabel: string;
    /** A's label and rule (F-95). */
    readonly forumLabelId: string;
    readonly forumLabelName: string;
    readonly forumRule: string;
    /** A member's open report on the fan's answer, for A's team (F-95). */
    readonly forumReportId: string;
    readonly forumReportDescription: string;
    /** A member's open report on the fan's channel message, for A's team (F-98). */
    readonly channelReportId: string;
    readonly channelReportDescription: string;
    /** A fan's message the word filter holds for A's team (F-98 point 4). */
    readonly channelHeldId: string;
    readonly channelHeldBody: string;
    /** A's word filter and an answer of A's fan that waits for A's team (F-95). */
    readonly forumFilterWord: string;
    readonly forumHeldReplyId: string;
    readonly forumHeldReplyBody: string;
    /** Rows of the bell at A: the team's mention, the fan's answer (F-96 point 2). */
    readonly bellMentionId: string;
    readonly bellAnswerId: string;
  };
  readonly b: { readonly creatorId: string; readonly ownerId: string; readonly ownerEmail: string };
  /** The secret link of A's guardian; a secret, not a marker. */
  readonly consentToken: string;
  /** The purchase key of the browser A's guest paid in; a secret, not a marker. */
  readonly purchaseKey: string;
  /** The token of A's browser source for the stream; a secret, not a marker. */
  readonly streamToken: string;
  /** Signs in during the probes; has no entitlement at A. */
  readonly outsiderFanEmail: string;
  /** Every value of A that an outsider must never see. */
  readonly markers: readonly string[];
}

export async function seedWorld(client: PrismaClient, db: Database): Promise<World> {
  const ownerA = await client.user.create({ data: { email: 'inhaberin-a@example.test' } });
  const fanA = await client.user.create({ data: { email: 'fan-von-a@example.test' } });
  // A came through the onboarding: a page, an offer, and a request for consent.
  const { creatorId: creatorAId } = await db.onboarding.openCreator({
    userId: ownerA.id,
    address: 'geheim-kanal-a',
    name: 'Geheime Küche von A',
    accentColor: '#6b4a7a',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: true,
    at: new Date(),
  });
  const creatorA = await client.creator.findUniqueOrThrow({ where: { id: creatorAId } });
  const tenantA = db.forCreator(creatorA.id);
  const page = await tenantA.page.update({
    where: { creatorId: creatorA.id },
    data: {
      tagline: 'Geheimrezepte-Kurzbeschreibung-A',
      about: 'Über-mich-Geheimtext-von-A',
    },
  });
  const faqEntry = await tenantA.faqEntry.create({
    data: {
      creatorId: creatorA.id,
      position: 0,
      question: 'Geheime-FAQ-Frage-von-A?',
      answer: 'Geheime-FAQ-Antwort-von-A',
    },
  });
  const tier = await tenantA.tier.create({
    data: { creatorId: creatorA.id, name: 'Geheimbund-Stufe-A', position: 0 },
  });
  const tierPrice = await tenantA.price.create({
    data: {
      creatorId: creatorA.id,
      tierId: tier.id,
      amount: 1_350,
      currency: 'CHF',
      interval: 'month',
    },
  });
  await tenantA.creatorOnboarding.update({
    where: { creatorId: creatorA.id },
    data: { firstOffer: 'tier', tierId: tier.id },
  });
  const consentToken = newToken();
  const consent = await tenantA.guardianConsent.create({
    data: {
      creatorId: creatorA.id,
      userId: ownerA.id,
      guardianName: 'Vormund-von-A',
      guardianEmail: 'vormund-von-a@example.test',
      tokenHash: new Uint8Array(hashToken(consentToken)),
    },
  });
  const tierId = tier.id;
  const entitlement = await client.entitlement.create({
    data: {
      userId: fanA.id,
      creatorId: creatorA.id,
      resourceType: 'tier',
      resourceId: tierId,
      sourceType: 'manual',
      startsAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  });
  const memberNote = await tenantA.memberNote.create({
    data: {
      creatorId: creatorA.id,
      userId: fanA.id,
      text: 'Geheime-Notiz-zu-Fan-A',
      updatedByUserId: ownerA.id,
    },
  });
  const posted = await postJournal(
    db,
    buildJournal({
      kind: 'payment',
      creatorId: creatorA.id,
      idempotencyKey: 'matrix:evt_geheim_a',
      occurredAt: new Date('2026-12-02T00:00:00.000Z'),
      lines: [
        { account: 'processor_balance', amount: money(1000, 'CHF') },
        { account: 'creator_payable', amount: money(-1000, 'CHF') },
      ],
    }),
  );

  // A's owner is signed in on one device and has a link waiting in another.
  const now = new Date();
  const inTenMinutes = new Date(now.getTime() + 10 * 60 * 1000);
  const firstLink = newToken();
  const browser = newToken();
  await db.accounts.createSignInLink({
    email: ownerA.email,
    locale: 'de-CH',
    tokenHash: hashToken(firstLink),
    browserHash: hashToken(browser),
    createdAt: now,
    expiresAt: inTenMinutes,
  });
  const signedIn = await db.accounts.signInWithLink({
    tokenHash: hashToken(firstLink),
    browserHash: hashToken(browser),
    now,
    session: {
      tokenHash: hashToken(newToken()),
      expiresAt: inTenMinutes,
      userAgent: 'Gerät von A',
    },
  });
  if (signedIn.status !== 'signed_in') throw new Error(`seeding A's session: ${signedIn.status}`);
  const credentialId = new Uint8Array(32).map(() => Math.floor(Math.random() * 256));
  const passkey = await db.accounts.addPasskey(ownerA.id, {
    credentialId,
    publicKey: new Uint8Array(77).fill(4),
    counter: 3n,
    transports: ['internal'],
    deviceType: 'multiDevice',
    backedUp: true,
  });
  const pendingLinkToken = newToken();
  await db.accounts.createSignInLink({
    email: ownerA.email,
    locale: 'de-CH',
    tokenHash: hashToken(pendingLinkToken),
    browserHash: hashToken(newToken()),
    createdAt: now,
    expiresAt: inTenMinutes,
  });

  // A protected file and the profile picture, as the worker leaves them.
  const ready = async (
    purpose: 'image' | 'avatar' | 'file' | 'forum_image' | 'channel_image',
    fileName: string,
    names: string[],
    uploadedBy: string = ownerA.id,
  ) => {
    const media = await client.media.create({
      data: {
        creatorId: creatorA.id,
        uploadedBy,
        purpose,
        fileName,
        declaredType: 'image/jpeg',
        byteSize: 4096n,
        uploadExpiresAt: inTenMinutes,
      },
    });
    await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    await client.media.update({
      where: { id: media.id },
      data: {
        status: 'ready',
        contentType: 'image/jpeg',
        width: 800,
        height: 600,
        processedAt: now,
        variants: names.map((name) => ({ name, contentType: 'image/webp', byteSize: 512 })),
      },
    });
    return media;
  };
  const media = await ready('image', 'Geheimes-Rezept-von-A.jpg', ['original', 'w480', 'blur-3']);
  const avatar = await ready('avatar', 'Profilbild.jpg', ['original', 's400']);

  // A product with a file and a licence key, sold for CHF 24.
  const productFile = await ready('file', 'Geheimes-Sample-Paket-A.zip', ['original']);
  const product = await tenantA.product.create({
    data: { creatorId: creatorA.id, name: 'Geheimes-Produkt-von-A' },
  });
  await tenantA.price.create({
    data: { creatorId: creatorA.id, productId: product.id, amount: 2_400, currency: 'CHF' },
  });
  await tenantA.productFile.create({
    data: { creatorId: creatorA.id, productId: product.id, mediaId: productFile.id, position: 1 },
  });
  const licenseKey = await tenantA.licenseKey.create({
    data: { creatorId: creatorA.id, productId: product.id, value: 'GEHEIM-LIZENZ-A-7731' },
  });

  // Posts: one for members with a locked text and picture, one public poll.
  const published = { status: 'published' as const, publishedAt: new Date('2026-12-05T10:00:00Z') };
  const membersPost = await tenantA.post.create({
    data: {
      creatorId: creatorA.id,
      kind: 'image',
      title: 'Geheimer-Mitglieder-Beitrag-A',
      freeBody: 'Frei-lesbarer-Anriss-von-A',
      lockedBody: 'Gesperrter-Geheimtext-von-A',
      ...published,
    },
  });
  await setPostRules(
    tenantA,
    creatorA.id,
    membersPost.id,
    [{ kind: 'members', tierIds: [], availableFrom: null }],
    now,
  );
  await setPostMedia(tenantA, creatorA.id, membersPost.id, [{ mediaId: media.id, locked: true }]);
  await setPostTags(tenantA, creatorA.id, membersPost.id, ['Geheim-Schlagwort-A']);
  const collection = await tenantA.collection.create({
    data: {
      creatorId: creatorA.id,
      title: 'Geheime-Sammlung-A',
      description: 'Geheime-Sammlungsbeschreibung-A',
      position: 0,
    },
  });
  await setPostCollections(tenantA, creatorA.id, membersPost.id, [collection.id]);
  const pollPost = await tenantA.post.create({
    data: {
      creatorId: creatorA.id,
      kind: 'poll',
      title: 'Geheime-Umfrage-von-A',
      ...published,
    },
  });
  await setPostRules(
    tenantA,
    creatorA.id,
    pollPost.id,
    [{ kind: 'public', tierIds: [], availableFrom: null }],
    now,
  );
  const pollOption = await tenantA.pollOption.create({
    data: { creatorId: creatorA.id, postId: pollPost.id, position: 0, label: 'Geheime-Antwort-A' },
  });
  await tenantA.pollOption.create({
    data: { creatorId: creatorA.id, postId: pollPost.id, position: 1, label: 'Zweite Antwort' },
  });
  await tenantA.pollVote.create({
    data: { creatorId: creatorA.id, postId: pollPost.id, userId: fanA.id, optionId: pollOption.id },
  });
  const comment = await tenantA.postComment.create({
    data: {
      creatorId: creatorA.id,
      postId: pollPost.id,
      authorId: fanA.id,
      asCreator: false,
      body: 'Geheimer-Kommentar-A',
    },
  });
  await tenantA.postHeart.create({
    data: { creatorId: creatorA.id, postId: pollPost.id, userId: fanA.id },
  });
  // An audio post for members; A's fan stopped in it and exported their data.
  const audio = await client.media.create({
    data: {
      creatorId: creatorA.id,
      uploadedBy: ownerA.id,
      purpose: 'audio',
      fileName: 'Geheime-Folge-von-A.mp3',
      declaredType: 'audio/mpeg',
      byteSize: 8192n,
      uploadExpiresAt: inTenMinutes,
    },
  });
  await client.media.update({ where: { id: audio.id }, data: { status: 'processing' } });
  await client.media.update({
    where: { id: audio.id },
    data: {
      status: 'ready',
      contentType: 'audio/mpeg',
      durationMs: 600_000,
      processedAt: now,
      variants: [{ name: 'original', contentType: 'audio/mpeg', byteSize: 8192 }],
    },
  });
  const audioPost = await tenantA.post.create({
    data: {
      creatorId: creatorA.id,
      kind: 'audio',
      title: 'Geheime-Folge-Titel-A',
      ...published,
    },
  });
  await setPostRules(
    tenantA,
    creatorA.id,
    audioPost.id,
    [{ kind: 'members', tierIds: [], availableFrom: null }],
    now,
  );
  await setPostMedia(tenantA, creatorA.id, audioPost.id, [{ mediaId: audio.id, locked: true }]);
  await tenantA.playbackPosition.create({
    data: {
      creatorId: creatorA.id,
      userId: fanA.id,
      postId: audioPost.id,
      mediaId: audio.id,
      positionMs: 123_000,
      updatedAt: now,
    },
  });
  const { entry: asked } = await db.exports.request(fanA.id, 'de-CH', now);
  await db.exports.claim(asked.id, now, now);
  await db.exports.finish(asked.id, now, {
    byteSize: 2048,
    finishedAt: now,
    expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
  });

  // A's payout account, held by the guardian, with one payout (section 18).
  const payoutAccount = await tenantA.payoutAccount.create({
    data: {
      creatorId: creatorA.id,
      providerAccountId: 'acct_GeheimesKontoA',
      holder: 'guardian',
      guardianConsentId: consent.id,
      country: 'CH',
      transfersStatus: 'active',
      payoutsStatus: 'active',
      statusReasons: ['geheimer_grund_a'],
    },
  });
  const payout = await tenantA.payout.create({
    data: {
      creatorId: creatorA.id,
      payoutAccountId: payoutAccount.id,
      providerPayoutId: 'po_GeheimeAuszahlungA',
      // Eight digits: a shorter number turns up by chance in the random IDs of
      // a response (x-request-id) often enough to fail the matrix now and then.
      amount: 98_765_431n,
      currency: 'CHF',
      status: 'paid',
      arrivalAt: now,
      initiatedAt: now,
    },
  });

  const template = await tenantA.priceTemplate.create({
    data: { creatorId: creatorA.id, name: 'Geheime-Preisvorlage-A' },
  });
  await tenantA.priceTemplateAmount.create({
    data: { templateId: template.id, creatorId: creatorA.id, currency: 'CHF', amount: 300 },
  });

  // Two tips for A, still at the checkout: one of A's fan, one of a guest
  // whose browser keeps the purchase key (section 19).
  const tipMessage = 'Geheime-Trinkgeld-Nachricht-A';
  const order = await openOrder(tenantA, {
    kind: 'tip',
    tipMessage,
    amount: 700,
    currency: 'CHF',
    buyer: { kind: 'user', userId: fanA.id },
    locale: 'de-CH',
  });
  const purchaseKey = newToken();
  const guestEmail = 'gast-von-a@example.test';
  const guestOrder = await openOrder(tenantA, {
    kind: 'tip',
    tipMessage: null,
    amount: 900,
    currency: 'CHF',
    buyer: { kind: 'guest', email: guestEmail, claimHash: hashToken(purchaseKey) },
    locale: 'de-CH',
  });

  // A fan's and a guest's memberships of A, still at the checkout (section 20).
  const membership = await openMembership(tenantA, {
    tierId,
    priceId: tierPrice.id,
    buyer: { kind: 'user', userId: fanA.id },
    locale: 'de-CH',
    providerCustomerId: 'cus_geheim_fan_a',
  });
  const guestMemberEmail = 'gast-mitglied-von-a@example.test';
  const guestMembership = await openMembership(tenantA, {
    tierId,
    priceId: tierPrice.id,
    buyer: { kind: 'guest', email: guestMemberEmail, claimHash: hashToken(purchaseKey) },
    locale: 'de-CH',
    providerCustomerId: 'cus_geheim_gast_a',
  });

  const paidMember = await client.user.create({ data: { email: 'mitglied-von-a@example.test' } });
  const paid = await payTestMembership(
    tenantA,
    { tierId, priceId: tierPrice.id, userId: paidMember.id },
    new Date(Date.now() - 24 * 60 * 60 * 1000),
  );
  const membershipReceiptNumber = await db.memberships.assignReceiptNumber({
    paymentId: paid.payment.id,
    creatorId: creatorA.id,
    year: new Date().getUTCFullYear(),
  });
  const refundReason = 'Geheimer Erstattungsgrund von A';
  const { refund } = await requestRefund(tenantA, {
    paymentId: paid.payment.paymentId,
    amount: money(100, paid.payment.currency),
    origin: 'admin',
    requestedBy: ownerA.id,
    reason: refundReason,
    requestKey: null,
  });
  const providerRefundId = 're_geheim_a';
  await attachProviderRefund(tenantA, { refundId: refund.id, providerRefundId });
  await completeRefund(tenantA, {
    refundId: refund.id,
    at: new Date(),
    refundFeeBearer: 'platform',
  });
  const creditNoteNumber = await db.reversals.assignCreditNoteNumber({
    refundId: refund.id,
    creatorId: creatorA.id,
    year: new Date().getUTCFullYear(),
  });
  // A's statement for last month is ready (section 23): only A's team with
  // a second factor may download it.
  const lastMonth = addCalendarMonths(dayOf(PLATFORM_TIME_ZONE, new Date()), -1);
  await client.monthlyStatement.create({
    data: {
      creatorId: creatorA.id,
      month: new Date(`${formatCalendarDate(lastMonth)}T00:00:00Z`),
      readyAt: new Date(),
    },
  });

  // A's inbox (section 24): A's fan wrote, A's team answered with a picture
  // for CHF 12; a paid message of the fan waits at the checkout.
  await saveInboxSettings(tenantA, {
    writers: 'members_free',
    deadlineHours: 72,
    prices: [
      {
        currency: 'CHF',
        interval: null,
        kind: 'fixed',
        amount: 650,
        suggestedAmount: null,
        converted: false,
      },
    ],
    at: now,
  });
  const fanMessage = 'Geheime-Fan-Nachricht-an-A';
  const written = await writeAsFan(tenantA, { fanId: fanA.id, body: fanMessage, at: now });
  const attachmentMedia = await ready('image', 'Geheimer-Anhang-von-A.jpg', ['original', 'w480']);
  const answerText = 'Geheime-Antwort-von-A';
  const answered = await answerConversation(tenantA, {
    conversationId: written.conversationId,
    senderId: ownerA.id,
    body: answerText,
    at: new Date(now.getTime() + 1000),
    attachment: {
      mediaId: attachmentMedia.id,
      prices: [
        {
          currency: 'CHF',
          interval: null,
          kind: 'fixed',
          amount: 1_200,
          suggestedAmount: null,
          converted: false,
        },
      ],
    },
    timing: { delayDays: 7, newCreatorDays: 7 },
  });
  const attachmentId = answered.message.attachment?.id;
  if (attachmentId === undefined) throw new Error('The answer lost its attachment');
  const inboxPrice = await tenantA.price.findFirstOrThrow({
    where: { inboxCreatorId: creatorA.id, currency: 'CHF', supersededAt: null },
    select: { id: true },
  });
  const unpaidMessage = 'Geheime-unbezahlte-Nachricht-an-A';
  const messageOrder = await openOrder(tenantA, {
    kind: 'message',
    priceId: inboxPrice.id,
    messageBody: unpaidMessage,
    amount: 650,
    currency: 'CHF',
    buyer: { kind: 'user', userId: fanA.id },
    locale: 'de-CH',
  });
  const replyTemplate = await saveReplyTemplate(tenantA, {
    templateId: null,
    name: 'Geheime-Vorlage-A',
    body: 'Geheimer-Vorlagentext-von-A',
    quickSlot: 1,
  });

  const shortLink = await db.origins.createLink(
    creatorA.id,
    { code: 'zqxwvkt', name: 'Geheimer-Kanal-A' },
    5,
  );
  if (shortLink.kind !== 'created') throw new Error('The short link of A was not made');
  const promo = await createPromoCode(tenantA, {
    code: 'GEHEIMQZX7',
    kind: 'percent',
    percent: 35,
    months: 2,
    trialDays: null,
    tierId: null,
    endsAt: null,
    maxRedemptions: null,
    at: new Date(),
  });

  // A's chat channel (F-98): for A's tier, with a message of A's fan and an
  // answer in its thread.
  const chatChannel = await tenantA.chatChannel.create({
    data: {
      creatorId: creatorA.id,
      name: 'Geheimer-Chatkanal-A',
      description: 'Geheime-Kanalbeschreibung-A',
      position: 0,
      readAudience: 'tiers',
      readTierIds: [tierId],
      writeAudience: 'tiers',
      writeTierIds: [tierId],
    },
  });
  const chatMessage = await tenantA.chatMessage.create({
    data: {
      creatorId: creatorA.id,
      channelId: chatChannel.id,
      authorId: fanA.id,
      asCreator: false,
      body: 'Geheime-Kanalnachricht-A',
    },
  });
  const chatReply = await tenantA.chatMessage.create({
    data: {
      creatorId: creatorA.id,
      channelId: chatChannel.id,
      parentId: chatMessage.id,
      authorId: fanA.id,
      asCreator: false,
      body: 'Geheime-Threadantwort-A',
    },
  });
  await tenantA.chatRead.create({
    data: {
      creatorId: creatorA.id,
      channelId: chatChannel.id,
      userId: fanA.id,
      readAt: new Date(),
    },
  });
  const channelPicture = await ready(
    'channel_image',
    'Geheimes-Kanalbild-A.jpg',
    ['original', 'w480'],
    fanA.id,
  );
  await tenantA.chatMessageMedia.create({
    data: {
      messageId: chatMessage.id,
      mediaId: channelPicture.id,
      channelId: chatChannel.id,
      creatorId: creatorA.id,
      position: 0,
    },
  });

  // A's forum (F-94): an area for A's members with a picture topic of A's
  // fan, an answer to it, and a poll of A's team.
  const forum = await tenantA.forum.create({
    data: {
      creatorId: creatorA.id,
      name: 'Geheimer-Bereich-A',
      description: 'Geheime-Bereichsbeschreibung-A',
      position: 0,
      readAudience: 'tiers',
      readTierIds: [tierId],
      startAudience: 'tiers',
      startTierIds: [tierId],
      replyAudience: 'tiers',
      replyTierIds: [tierId],
    },
  });
  const forumPicture = await ready(
    'forum_image',
    'Geheimes-Forumbild-A.jpg',
    ['original', 'w480'],
    fanA.id,
  );
  const forumLabel = await tenantA.forumLabel.create({
    data: { creatorId: creatorA.id, name: 'Geheimes-Kennzeichen-A', position: 0 },
  });
  await tenantA.forumSettings.create({
    data: {
      creatorId: creatorA.id,
      rules: ['Geheime-Forumregel-A'],
      filterOn: true,
      filterWords: ['Geheimes-Filterwort-A'],
    },
  });
  const forumTopic = await tenantA.forumTopic.create({
    data: {
      creatorId: creatorA.id,
      forumId: forum.id,
      labelId: forumLabel.id,
      authorId: fanA.id,
      asCreator: false,
      kind: 'image',
      title: 'Geheimes-Forumthema-A',
      body: 'Geheimer-Thementext-A',
    },
  });
  await tenantA.forumTopicMedia.create({
    data: { creatorId: creatorA.id, topicId: forumTopic.id, mediaId: forumPicture.id, position: 0 },
  });
  const forumReply = await tenantA.forumReply.create({
    data: {
      creatorId: creatorA.id,
      topicId: forumTopic.id,
      authorId: fanA.id,
      asCreator: false,
      depth: 0,
      body: 'Geheime-Forumantwort-A',
    },
  });
  const forumHeldReply = await tenantA.forumReply.create({
    data: {
      creatorId: creatorA.id,
      topicId: forumTopic.id,
      authorId: fanA.id,
      asCreator: false,
      depth: 0,
      body: 'Geheime-wartende-Antwort-A',
      heldAt: new Date(),
      heldReason: 'filter',
    },
  });
  // A's team muted its fan in the forum: only A's team sees whom (F-95 point 4).
  const mutedAt = new Date();
  await tenantA.forumMute.create({
    data: {
      creatorId: creatorA.id,
      userId: fanA.id,
      mutedBy: ownerA.id,
      createdAt: mutedAt,
      mutedUntil: new Date(mutedAt.getTime() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  // A's fan follows and saved A's locked topic (FO-12): their lists are theirs alone.
  await tenantA.forumTopicFollow.create({
    data: {
      creatorId: creatorA.id,
      topicId: forumTopic.id,
      userId: fanA.id,
      following: true,
      seenAt: mutedAt,
      createdAt: mutedAt,
    },
  });
  await tenantA.forumTopicSave.create({
    data: { creatorId: creatorA.id, topicId: forumTopic.id, userId: fanA.id, savedAt: mutedAt },
  });
  // A's fan mentions the team of A in A's locked topic (F-96 point 4).
  const forumMention = await tenantA.forumMention.create({
    data: {
      creatorId: creatorA.id,
      topicId: forumTopic.id,
      userId: null,
      authorId: fanA.id,
      label: 'Geheimer-Seitenname-A',
      createdAt: mutedAt,
    },
  });
  const forumPoll = await tenantA.forumTopic.create({
    data: {
      creatorId: creatorA.id,
      forumId: forum.id,
      authorId: ownerA.id,
      asCreator: true,
      kind: 'poll',
      title: 'Geheime-Forumumfrage-A',
      body: '',
    },
  });
  const forumOption = await tenantA.forumPollOption.create({
    data: { creatorId: creatorA.id, topicId: forumPoll.id, position: 0, label: 'Geheime-Wahl-A' },
  });
  await tenantA.forumPollOption.create({
    data: { creatorId: creatorA.id, topicId: forumPoll.id, position: 1, label: 'Zweite-Wahl-A' },
  });
  // A member told A's team about the fan's answer (F-95): only the team reads it.
  const forumReport = await tenantA.forumReport.create({
    data: {
      creatorId: creatorA.id,
      topicId: forumTopic.id,
      replyId: forumReply.id,
      reporterId: paidMember.id,
      description: 'Geheime-Forummeldung-A',
    },
  });
  // A member's open report on the fan's channel message, for A's team (F-98 point 4).
  const channelReport = await tenantA.chatReport.create({
    data: {
      creatorId: creatorA.id,
      channelId: chatChannel.id,
      messageId: chatMessage.id,
      reporterId: paidMember.id,
      description: 'Geheime-Kanalmeldung-A',
    },
  });

  // The fan's message that waits for the team's release (F-98 point 4).
  const channelHeld = await tenantA.chatMessage.create({
    data: {
      creatorId: creatorA.id,
      channelId: chatChannel.id,
      authorId: fanA.id,
      asCreator: false,
      body: 'Geheime-Wartende-Kanalnachricht-A',
      heldAt: new Date(),
    },
  });

  // The bell (F-96 point 2): the team was named, and the fan got an answer.
  await ringForMentions(tenantA, {
    creatorId: creatorA.id,
    mentions: [forumMention],
    team: [ownerA.id],
    at: mutedAt,
  });
  await ringForInboxAnswer(tenantA, {
    creatorId: creatorA.id,
    conversationId: written.conversationId,
    fanId: fanA.id,
    at: new Date(),
  });
  const bellRows = await tenantA.bellItem.findMany({
    select: { id: true },
    orderBy: { kind: 'asc' },
  });
  const [bellMention, bellAnswer] = bellRows;
  if (bellMention === undefined || bellAnswer === undefined) throw new Error('The bell rang twice');

  const streamToken = newToken();
  await renewStreamAlertLink(tenantA, {
    tokenHash: new Uint8Array(hashToken(streamToken)),
    at: new Date(),
    mainCurrency: 'CHF',
  });
  const streamAlert = await raiseTestStreamAlert(tenantA, { kind: 'tip', at: new Date() });

  const ownerB = await client.user.create({ data: { email: 'inhaber-b@example.test' } });
  const { creatorId: creatorBId } = await db.onboarding.openCreator({
    userId: ownerB.id,
    address: 'kanal-b',
    name: 'Kanal B',
    accentColor: '#2c46b8',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: false,
    at: new Date(),
  });
  const creatorB = { id: creatorBId };

  const a = {
    creatorId: creatorA.id,
    slug: creatorA.slug,
    ownerId: ownerA.id,
    ownerEmail: ownerA.email,
    fanId: fanA.id,
    fanEmail: fanA.email,
    entitlementId: entitlement.id,
    tierId,
    tierName: tier.name,
    pageName: 'Geheime Küche von A',
    pageTagline: page.tagline,
    pageAbout: page.about,
    faqEntryId: faqEntry.id,
    faqQuestion: faqEntry.question,
    faqAnswer: faqEntry.answer,
    consentId: consent.id,
    guardianName: consent.guardianName,
    guardianEmail: consent.guardianEmail,
    transactionId: posted.journal.id,
    idempotencyKey: posted.journal.idempotencyKey,
    ownerSessionId: signedIn.sessionId,
    ownerPasskeyId: passkey.id,
    ownerCredentialId: Buffer.from(credentialId).toString('base64url'),
    mediaId: media.id,
    mediaFileName: media.fileName,
    productId: product.id,
    productName: product.name,
    productFileId: productFile.id,
    productFileName: productFile.fileName,
    licenseKey: licenseKey.value,
    membersPostId: membersPost.id,
    membersPostTitle: membersPost.title,
    membersPostFree: membersPost.freeBody,
    membersPostLocked: membersPost.lockedBody,
    pollPostId: pollPost.id,
    pollTitle: pollPost.title,
    pollOptionId: pollOption.id,
    pollOptionLabel: pollOption.label,
    commentId: comment.id,
    commentBody: 'Geheimer-Kommentar-A',
    priceTemplateId: template.id,
    priceTemplateName: template.name,
    collectionId: collection.id,
    collectionTitle: collection.title,
    collectionDescription: collection.description,
    postTag: 'Geheim-Schlagwort-A',
    memberNote: memberNote.text,
    audioPostId: audioPost.id,
    audioPostTitle: audioPost.title,
    audioMediaId: audio.id,
    audioFileName: audio.fileName,
    exportId: asked.id,
    providerAccountId: payoutAccount.providerAccountId,
    payoutReason: 'geheimer_grund_a',
    payoutId: payout.id,
    providerPayoutId: payout.providerPayoutId,
    payoutAmount: '98765431',
    orderId: order.id,
    guestOrderId: guestOrder.id,
    guestEmail,
    tipMessage,
    membershipId: membership.id,
    guestMembershipId: guestMembership.id,
    guestMemberEmail,
    paidMembershipId: paid.membership.id,
    paidMemberEmail: paidMember.email,
    membershipPaymentId: paid.payment.id,
    membershipReceiptNumber,
    membershipLedgerPaymentId: paid.payment.paymentId,
    refundId: refund.id,
    refundReason,
    providerRefundId,
    creditNoteNumber,
    conversationId: written.conversationId,
    fanMessageId: written.id,
    fanMessage,
    answerId: answered.message.id,
    answer: answerText,
    attachmentId,
    attachmentMediaId: attachmentMedia.id,
    attachmentFileName: attachmentMedia.fileName,
    messageOrderId: messageOrder.id,
    unpaidMessage,
    templateId: replyTemplate.id,
    templateName: replyTemplate.name,
    templateBody: replyTemplate.body,
    shortLinkId: shortLink.link.id,
    shortLinkCode: shortLink.link.code,
    shortLinkName: shortLink.link.name,
    promoCodeId: promo.id,
    promoCode: promo.code,
    streamAlertId: streamAlert.id,
    channelId: chatChannel.id,
    channelName: chatChannel.name,
    channelDescription: chatChannel.description,
    channelMessageId: chatMessage.id,
    channelMessageBody: 'Geheime-Kanalnachricht-A',
    channelReplyId: chatReply.id,
    channelReplyBody: 'Geheime-Threadantwort-A',
    channelPictureId: channelPicture.id,
    channelPictureFileName: channelPicture.fileName,
    forumId: forum.id,
    forumName: forum.name,
    forumDescription: forum.description,
    forumTopicId: forumTopic.id,
    forumTopicTitle: 'Geheimes-Forumthema-A',
    forumTopicBody: 'Geheimer-Thementext-A',
    forumPictureId: forumPicture.id,
    forumPictureFileName: forumPicture.fileName,
    forumReplyId: forumReply.id,
    forumReplyBody: 'Geheime-Forumantwort-A',
    forumPollId: forumPoll.id,
    forumPollTitle: 'Geheime-Forumumfrage-A',
    forumOptionId: forumOption.id,
    forumOptionLabel: forumOption.label,
    forumLabelId: forumLabel.id,
    forumLabelName: forumLabel.name,
    forumRule: 'Geheime-Forumregel-A',
    forumReportId: forumReport.id,
    forumReportDescription: 'Geheime-Forummeldung-A',
    channelReportId: channelReport.id,
    channelReportDescription: 'Geheime-Kanalmeldung-A',
    channelHeldId: channelHeld.id,
    channelHeldBody: 'Geheime-Wartende-Kanalnachricht-A',
    bellMentionId: bellMention.id,
    bellAnswerId: bellAnswer.id,
    forumFilterWord: 'Geheimes-Filterwort-A',
    forumHeldReplyId: forumHeldReply.id,
    forumHeldReplyBody: 'Geheime-wartende-Antwort-A',
  };
  return {
    a: { ...a, pendingLinkToken, avatarId: avatar.id },
    b: { creatorId: creatorB.id, ownerId: ownerB.id, ownerEmail: ownerB.email },
    consentToken,
    purchaseKey,
    streamToken,
    outsiderFanEmail: 'fan-ohne-zugriff@example.test',
    markers: Object.values(a),
  };
}

/** The markers of A found in a response (status line, headers and body). */
export function findLeaks(
  markers: readonly string[],
  response: { headers: Record<string, unknown>; body: string },
): string[] {
  const text = `${JSON.stringify(response.headers)}\n${response.body}`.toLowerCase();
  // UUIDs also count without dashes, as some encodings drop them.
  const compact = text.replaceAll('-', '');
  return markers.filter((marker) => {
    const needle = marker.toLowerCase();
    return text.includes(needle) || compact.includes(needle.replaceAll('-', ''));
  });
}
