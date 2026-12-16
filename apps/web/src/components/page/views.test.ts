import { describe, expect, it } from 'vitest';
import { shownEnough, ViewQueue, viewsPath } from './views';

describe('views of posts (F-72)', () => {
  it('reports to the page by its address', () => {
    expect(viewsPath('mara lind')).toBe('/v1/pages/mara%20lind/views');
  });

  it('counts a card half on screen, or one that fills half the screen', () => {
    expect(shownEnough(0.5, 100, 800)).toBe(true);
    expect(shownEnough(0.49, 100, 800)).toBe(false);
    // A long post never shows half of itself, but fills the screen.
    expect(shownEnough(0.2, 400, 800)).toBe(true);
    expect(shownEnough(0.2, 399, 800)).toBe(false);
    expect(shownEnough(0.2, 400, 0)).toBe(false);
  });

  it('sends each post once a visit, with what it showed, in batches the API takes', () => {
    const sent: string[][] = [];
    const queue = new ViewQueue(
      (posts) => sent.push(posts.map((post) => `${post.id}${post.preview ? '?' : ''}`)),
      2,
    );
    expect(queue.add({ id: 'a', preview: true })).toBe(true);
    // Once bought, the same post is no second view.
    expect(queue.add({ id: 'a', preview: false })).toBe(false);
    queue.add({ id: 'b', preview: false });
    queue.add({ id: 'c', preview: true });
    queue.flush();
    expect(sent).toEqual([['a?', 'b'], ['c?']]);
    queue.flush();
    expect(queue.add({ id: 'b', preview: false })).toBe(false);
    queue.add({ id: 'd', preview: false });
    queue.flush();
    expect(sent).toEqual([['a?', 'b'], ['c?'], ['d']]);
  });
});
