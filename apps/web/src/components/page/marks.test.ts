import { parseText } from '@aera/domain';
import { describe, expect, it } from 'vitest';
import {
  insertLink,
  linkMark,
  linkStart,
  readLinkAddress,
  toggleEmphasis,
  toggleList,
  type Edited,
} from './marks';

/** The text with the selection shown as brackets, for short expectations. */
const shown = ({ text, start, end }: Edited) =>
  `${text.slice(0, start)}⟨${text.slice(start, end)}⟩${text.slice(end)}`;

describe('toggleEmphasis', () => {
  it('marks the selection and keeps it selected', () => {
    expect(shown(toggleEmphasis('Ein neuer Bogen', 4, 9, 'strong'))).toBe('Ein **⟨neuer⟩** Bogen');
    expect(shown(toggleEmphasis('Ein neuer Bogen', 4, 9, 'em'))).toBe('Ein *⟨neuer⟩* Bogen');
  });

  it('leaves spaces at the edges outside the mark', () => {
    expect(shown(toggleEmphasis('Ein neuer Bogen', 3, 10, 'strong'))).toBe('Ein **⟨neuer⟩** Bogen');
    const read = parseText(toggleEmphasis('Ein neuer Bogen', 3, 10, 'strong').text);
    expect(read).toEqual([
      {
        kind: 'paragraph',
        lines: [
          [
            { kind: 'text', text: 'Ein ' },
            { kind: 'strong', children: [{ kind: 'text', text: 'neuer' }] },
            { kind: 'text', text: ' Bogen' },
          ],
        ],
      },
    ]);
  });

  it('takes the mark off when it is around the selection or inside it', () => {
    expect(shown(toggleEmphasis('Ein **neuer** Bogen', 6, 11, 'strong'))).toBe('Ein ⟨neuer⟩ Bogen');
    expect(shown(toggleEmphasis('Ein **neuer** Bogen', 4, 13, 'strong'))).toBe('Ein ⟨neuer⟩ Bogen');
    expect(shown(toggleEmphasis('Ein *neuer* Bogen', 5, 10, 'em'))).toBe('Ein ⟨neuer⟩ Bogen');
  });

  it('tells bold and italic apart', () => {
    // Italic inside bold is added, not mistaken for the bold mark.
    expect(shown(toggleEmphasis('Ein **neuer** Bogen', 6, 11, 'em'))).toBe(
      'Ein ***⟨neuer⟩*** Bogen',
    );
    expect(shown(toggleEmphasis('Ein ***neuer*** Bogen', 7, 12, 'em'))).toBe(
      'Ein **⟨neuer⟩** Bogen',
    );
    expect(shown(toggleEmphasis('Ein ***neuer*** Bogen', 7, 12, 'strong'))).toBe(
      'Ein *⟨neuer⟩* Bogen',
    );
  });

  it('puts both marks at the cursor when nothing is chosen', () => {
    expect(shown(toggleEmphasis('Ein ', 4, 4, 'strong'))).toBe('Ein **⟨⟩**');
    expect(shown(toggleEmphasis('Ein ', 4, 4, 'em'))).toBe('Ein *⟨⟩*');
  });

  it('marks each line on its own', () => {
    const edited = toggleEmphasis('Eins\n\n zwei ', 0, 11, 'strong');
    expect(edited.text).toBe('**Eins**\n\n **zwei** ');
    expect(parseText(edited.text).map((block) => block.kind)).toEqual(['paragraph', 'paragraph']);
  });
});

describe('links', () => {
  it('reads an address and gives one without a scheme https', () => {
    expect(readLinkAddress(' https://geige.ch/bogen ')).toBe('https://geige.ch/bogen');
    expect(readLinkAddress('geige.ch')).toBe('https://geige.ch');
    expect(readLinkAddress('http://geige.ch')).toBe('http://geige.ch');
    expect(readLinkAddress('https://de.wikipedia.org/wiki/Geige_(Instrument)')).toBe(
      'https://de.wikipedia.org/wiki/Geige_%28Instrument%29',
    );
  });

  it('refuses what is no web address', () => {
    expect(readLinkAddress('')).toBeNull();
    expect(readLinkAddress('javascript:alert(1)')).toBeNull();
    expect(readLinkAddress('mailto:mira@geige.ch')).toBeNull();
    expect(readLinkAddress('geige ch')).toBeNull();
    expect(readLinkAddress(`https://geige.ch/${'a'.repeat(2000)}`)).toBeNull();
  });

  it('writes a link the text reads back', () => {
    expect(linkMark(' Mein [Bogen]\n', 'https://geige.ch')).toBe(
      '[Mein \\[Bogen\\]](https://geige.ch)',
    );
    const edited = insertLink('Siehe hier.', 6, 10, 'hier', 'https://geige.ch');
    expect(shown(edited)).toBe('Siehe [hier](https://geige.ch)⟨⟩.');
    expect(parseText(edited.text)).toEqual([
      {
        kind: 'paragraph',
        lines: [
          [
            { kind: 'text', text: 'Siehe ' },
            { kind: 'link', href: 'https://geige.ch', children: [{ kind: 'text', text: 'hier' }] },
            { kind: 'text', text: '.' },
          ],
        ],
      },
    ]);
    const odd = insertLink(
      '',
      0,
      0,
      'Geige [alt]',
      readLinkAddress('de.wikipedia.org/wiki/Geige_(alt)') ?? '',
    );
    expect(parseText(odd.text)).toEqual([
      {
        kind: 'paragraph',
        lines: [
          [
            {
              kind: 'link',
              href: 'https://de.wikipedia.org/wiki/Geige_%28alt%29',
              children: [{ kind: 'text', text: 'Geige [alt]' }],
            },
          ],
        ],
      },
    ]);
  });

  it('starts the dialog with the chosen text or address', () => {
    expect(linkStart('meinem Shop')).toEqual({ label: 'meinem Shop', address: '' });
    expect(linkStart('https://geige.ch')).toEqual({ label: '', address: 'https://geige.ch' });
    expect(linkStart('www.geige.ch')).toEqual({ label: '', address: 'www.geige.ch' });
  });
});

describe('toggleList', () => {
  it('turns the touched lines into a list and back', () => {
    const text = 'Dabei:\nBogen\nSaiten\n\nMehr';
    const listed = toggleList(text, 9, 15);
    expect(listed.text).toBe('Dabei:\n- Bogen\n- Saiten\n\nMehr');
    expect(shown(listed)).toBe('Dabei:\n⟨- Bogen\n- Saiten⟩\n\nMehr');
    expect(toggleList(listed.text, listed.start, listed.end).text).toBe(text);
  });

  it('completes a list where some lines are items already', () => {
    expect(toggleList('- Bogen\nSaiten', 0, 14).text).toBe('- Bogen\n- Saiten');
  });

  it('starts an item on an empty line', () => {
    expect(shown(toggleList('Dabei:\n', 7, 7))).toBe('Dabei:\n- ⟨⟩');
  });

  it('touches only the line of the cursor', () => {
    expect(toggleList('Eins\nZwei\nDrei', 6, 6).text).toBe('Eins\n- Zwei\nDrei');
  });
});
