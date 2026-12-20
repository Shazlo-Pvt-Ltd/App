import { coverPhotos, initial, isShared, nameProblem } from '../domain/closetCard';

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

  it('is shared once anyone else is in it', () => {
    expect(isShared([{}])).toBe(false);
    expect(isShared([{}, {}])).toBe(true);
  });

  it("shows each person's first letter", () => {
    expect(initial('priya')).toBe('P');
    expect(initial('  ')).toBe('?');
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
