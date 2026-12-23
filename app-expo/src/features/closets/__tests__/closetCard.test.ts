import { COVER_TILE_GAP, coverLayout, coverPhotos, isShared, nameProblem, renameProblem } from '../domain/closetCard';

const piece = (...urls: string[]) => ({ images: urls.map((url, position) => ({ url, position })) });

describe('a closet card', () => {
  it("covers with each of the newest pieces' first photo, leaving blanks when fewer than four", () => {
    expect(coverPhotos([piece('a1', 'a2'), piece('b1'), { images: [] }, piece('c1')])).toEqual([
      'a1',
      'b1',
      'c1',
      null,
    ]);
    expect(coverPhotos([])).toEqual([null, null, null, null]);
    // A piece's first photo by position, not by the order Core lists its images.
    expect(
      coverPhotos([
        {
          images: [
            { url: 'second', position: 2 },
            { url: 'first', position: 0 },
          ],
        },
      ])[0],
    ).toBe('first');
    expect(coverPhotos([piece('a'), piece('b'), piece('c'), piece('d'), piece('e')])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('staggers the covers by their place in the list, as in S-22 at a 173 column', () => {
    const covers = [0, 1, 2, 3].map((index) => coverLayout(index, 173));
    expect(covers.map((cover) => cover.height)).toEqual([236, 173, 196, 240]);
    // The design's rows: 131.7 over 101.3, 85 over 85, 96.5 over 96.5, 103 over 134.
    const rows = covers.map((cover) => [cover.topRow, cover.bottomRow].map((row) => Math.round(row * 10) / 10));
    expect(rows).toEqual([
      [131.6, 101.4],
      [85, 85],
      [96.5, 96.5],
      [103.1, 133.9],
    ]);
    // The two rows and the gap between them fill the cover.
    for (const cover of covers) expect(cover.topRow + COVER_TILE_GAP + cover.bottomRow).toBeCloseTo(cover.height, 6);
  });

  it('repeats the four covers down the list, and scales them with the column', () => {
    expect(coverLayout(4, 173)).toEqual(coverLayout(0, 173));
    expect(coverLayout(7, 173)).toEqual(coverLayout(3, 173));
    // A 360 screen has 158 columns: whole-dp heights.
    expect([0, 1, 2, 3].map((index) => coverLayout(index, 158).height)).toEqual([216, 158, 179, 219]);
  });

  it('is shared once anyone else is in it', () => {
    expect(isShared([{}])).toBe(false);
    expect(isShared([{}, {}])).toBe(true);
  });

  it('takes a name of 1 to 80 characters, trimmed', () => {
    expect(nameProblem('  ', 80)).toBe('empty');
    expect(nameProblem('x'.repeat(81), 80)).toBe('tooLong');
    expect(nameProblem(` ${'x'.repeat(80)} `, 80)).toBeNull();
  });

  it("refuses a name already in the person's closets, whatever its capitals and spaces", () => {
    const taken = ['Office wear', 'Diwali looks'];
    expect(nameProblem('Office wear', 80, taken)).toBe('taken');
    expect(nameProblem('  office   WEAR ', 80, taken)).toBe('taken');
    expect(nameProblem('Office wear 2', 80, taken)).toBeNull();
    expect(nameProblem('Office wear', 80, [])).toBeNull();
  });
});

describe('a new name for a closet', () => {
  const others = ['Office wear', 'Wedding guest'];

  it('is unchanged when, trimmed, it is the name the closet has', () => {
    expect(renameProblem('Diwali looks', 'Diwali looks', others, 80)).toBe('unchanged');
    expect(renameProblem('  Diwali looks ', 'Diwali looks', others, 80)).toBe('unchanged');
    expect(renameProblem('Diwali looks 2', 'Diwali looks', others, 80)).toBeNull();
  });

  it('is a new name when only its capitals or the spaces inside it change, as Core keeps them', () => {
    expect(renameProblem('Diwali Looks', 'diwali looks', others, 80)).toBeNull();
    expect(renameProblem(' diwali LOOKS ', 'Diwali looks', others, 80)).toBeNull();
    // A doubled space taken out, or put in.
    expect(renameProblem('Diwali looks', 'Diwali  looks', others, 80)).toBeNull();
    expect(renameProblem('Diwali  looks', 'Diwali looks', others, 80)).toBeNull();
  });

  it("otherwise has the problems of any closet name, against the person's other closets", () => {
    expect(renameProblem('   ', 'Diwali looks', others, 80)).toBe('empty');
    expect(renameProblem('x'.repeat(81), 'Diwali looks', others, 80)).toBe('tooLong');
    expect(renameProblem(' office WEAR', 'Diwali looks', others, 80)).toBe('taken');
    expect(renameProblem('Festive looks', 'Diwali looks', others, 80)).toBeNull();
    // Each answer is the one nameProblem gives.
    for (const name of ['', 'x'.repeat(81), 'Wedding guest', 'Festive looks']) {
      expect(renameProblem(name, 'Diwali looks', others, 80)).toBe(nameProblem(name, 80, others));
    }
  });
});
