import { describe, expect, it } from 'vitest';
import {
  withChannelMessage,
  channelAccessBody,
  channelAnchor,
  channelOfHash,
  channelPaths,
  channelSocketMessage,
  isChannelError,
  movedChannels,
  shownChannel,
  withMessage,
  withNews,
  withOlder,
  withoutMessage,
  type ChatMessageView,
  type FanChannel,
} from './model';

function message(id: string, createdAt: string, extra: Partial<ChatMessageView> = {}) {
  return {
    id,
    channelId: 'k1',
    parentId: null,
    author: { name: 'Lina', creator: false, person: null },
    body: `Text ${id}`,
    createdAt,
    editedAt: null,
    removed: false,
    held: false,
    replyCount: 0,
    lastReplyAt: null,
    mine: false,
    canEdit: false,
    canDelete: false,
    canReport: false,
    canRemove: false,
    canReply: true,
    reactions: [],
    canReact: true,
    mentions: [],
    pictures: [],
    ...extra,
  } satisfies ChatMessageView;
}

function channel(id: string, news = false): FanChannel {
  return { id, name: id, description: '', locked: false, read: null, write: null, news };
}

describe('the addresses of the channels', () => {
  it('names each route of the API', () => {
    expect(channelPaths.channels('c1')).toBe('/v1/creators/c1/channels');
    expect(channelPaths.messages('c1', 'k1')).toBe('/v1/creators/c1/channels/k1/messages');
    expect(channelPaths.messages('c1', 'k1', 'm1')).toBe(
      '/v1/creators/c1/channels/k1/messages?before=m1',
    );
    expect(channelPaths.message('c1', 'k1', 'm1')).toBe('/v1/creators/c1/channels/k1/messages/m1');
    expect(channelPaths.thread('c1', 'k1', 'm1')).toBe(
      '/v1/creators/c1/channels/k1/messages/m1/thread',
    );
    expect(channelPaths.thread('c1', 'k1', 'm1', 'm2')).toBe(
      '/v1/creators/c1/channels/k1/messages/m1/thread?after=m2',
    );
    expect(channelPaths.read('c1', 'k1')).toBe('/v1/creators/c1/channels/k1/read');
    expect(channelPaths.media('c1', 'k1')).toBe('/v1/creators/c1/channels/k1/media');
    expect(channelPaths.mediaOne('c1', 'k1', 'p1')).toBe('/v1/creators/c1/channels/k1/media/p1');
    expect(channelPaths.picture('c1', 'p1', 'w480')).toBe('/v1/creators/c1/media/p1/files/w480');
    expect(channelPaths.reaction('c1', 'k1', 'm1', 'thumbs_up')).toBe(
      '/v1/creators/c1/channels/k1/messages/m1/reactions/thumbs_up',
    );
    expect(channelPaths.live('c1')).toBe('/v1/creators/c1/channels/live');
    expect(channelPaths.studio('c1')).toBe('/v1/creators/c1/studio/channels');
    expect(channelPaths.studioOrder('c1')).toBe('/v1/creators/c1/studio/channels/order');
    expect(channelPaths.studioChannel('c1', 'k1')).toBe('/v1/creators/c1/studio/channels/k1');
  });
});

describe('the address of a channel or a thread (F-98)', () => {
  const channel = '01900000-0000-7000-8000-000000000004';
  const thread = '01900000-0000-7000-8000-000000000005';

  it('names the channel, and the thread, and reads them back', () => {
    expect(channelAnchor(channel)).toBe(`kanal-${channel}`);
    expect(channelAnchor(channel, thread)).toBe(`kanal-${channel}-thread-${thread}`);
    expect(channelOfHash(`#${channelAnchor(channel)}`)).toEqual({
      channelId: channel,
      threadId: null,
    });
    expect(channelOfHash(`#${channelAnchor(channel, thread)}`)).toEqual({
      channelId: channel,
      threadId: thread,
    });
  });

  it('takes no other hash', () => {
    for (const hash of [
      '',
      '#',
      `#thema-${channel}`,
      '#kanal-x',
      `#kanal-${channel}-thread-`,
      `#kanal-${channel}x`,
    ]) {
      expect(channelOfHash(hash)).toBeNull();
    }
  });
});

describe('the socket of the channels', () => {
  it('reads ready and messages, and nothing else', () => {
    expect(channelSocketMessage('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(
      channelSocketMessage('{"type":"message","channelId":"k1","messageId":"m1","parentId":null}'),
    ).toEqual({ type: 'message', channelId: 'k1', messageId: 'm1', parentId: null });
    expect(
      channelSocketMessage('{"type":"message","channelId":"k1","messageId":"m2","parentId":"m1"}'),
    ).toEqual({ type: 'message', channelId: 'k1', messageId: 'm2', parentId: 'm1' });
    expect(channelSocketMessage('{"type":"message","channelId":"k1"}')).toBeNull();
    expect(channelSocketMessage('{"type":"conversation"}')).toBeNull();
    expect(channelSocketMessage('not json')).toBeNull();
    expect(channelSocketMessage('null')).toBeNull();
    expect(channelSocketMessage(42)).toBeNull();
  });
});

describe('keeping the messages', () => {
  const a = message('a', '2026-12-19T10:00:00.000Z');
  const b = message('b', '2026-12-19T10:01:00.000Z');
  const c = message('c', '2026-12-19T10:01:00.000Z');

  it('puts a new message in order, the newest last, and replaces one it has', () => {
    expect(withMessage([a, c], b).map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    const edited = { ...b, body: 'Anders', editedAt: '2026-12-19T10:02:00.000Z' };
    expect(withMessage([a, b, c], edited)).toEqual([a, edited, c]);
  });

  it('keeps a deleted message while its thread has answers', () => {
    // A message as it is, also without answers, takes its place.
    expect(withChannelMessage([a], b)).toEqual([a, b]);
    const gone = { ...b, body: null, removed: true };
    expect(withChannelMessage([a, b], gone).map((entry) => entry.id)).toEqual(['a']);
    const answered = { ...gone, replyCount: 2 };
    expect(withChannelMessage([a, b], answered)).toEqual([a, answered]);
    expect(withoutMessage([a, b], 'a')).toEqual([b]);
  });

  it('puts older ones before, each once', () => {
    expect(withOlder({ messages: [b, c], more: true }, { messages: [a, b], more: false })).toEqual({
      messages: [a, b, c],
      more: false,
    });
  });
});

describe('the list of channels', () => {
  it('marks news and moves channels', () => {
    const list = [channel('k1'), channel('k2', true)];
    expect(withNews(list, 'k2', false)[1]?.news).toBe(false);
    expect(withNews(list, 'k1', true)[0]?.news).toBe(true);
    expect(withNews(list, 'k1', false)[0]).toBe(list[0]);
    expect(movedChannels(list, 'k2', -1).map((entry) => entry.id)).toEqual(['k2', 'k1']);
    expect(movedChannels(list, 'k1', -1).map((entry) => entry.id)).toEqual(['k1', 'k2']);
    expect(movedChannels(list, 'k9', 1).map((entry) => entry.id)).toEqual(['k1', 'k2']);
  });

  it('shows the channel asked for where it is there, else the first', () => {
    const list = [channel('k1'), channel('k2')];
    expect(shownChannel(list, 'k2')).toBe('k2');
    expect(shownChannel(list, 'gone')).toBe('k1');
    expect(shownChannel(list, null)).toBe('k1');
    expect(shownChannel([], null)).toBeNull();
  });
});

describe('access and errors', () => {
  it('sends tiers only for «Einzelne Stufen»', () => {
    expect(
      channelAccessBody({
        read: { audience: 'members', tierIds: ['t1'] },
        write: { audience: 'tiers', tierIds: ['t1'] },
      }),
    ).toEqual({
      read: { audience: 'members', tierIds: [] },
      write: { audience: 'tiers', tierIds: ['t1'] },
    });
  });

  it('knows its own codes', () => {
    expect(isChannelError('channel_not_empty')).toBe(true);
    expect(isChannelError('message_too_long')).toBe(true);
    expect(isChannelError('message_deleted')).toBe(true);
    expect(isChannelError('reaction_unknown')).toBe(true);
    expect(isChannelError('message_images_too_many')).toBe(true);
    expect(isChannelError('upload_rejected')).toBe(true);
    expect(isChannelError('forum_name_empty')).toBe(false);
  });
});
