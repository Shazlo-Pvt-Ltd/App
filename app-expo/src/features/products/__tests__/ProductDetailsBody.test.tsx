import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { PRODUCT_DETAILS } from '../api/productDetails';
import { PRODUCT_REVIEWS } from '../api/productReviews';
import { ProductDetailsBody } from '../components/ProductDetailsBody';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import { diffColours, findLightOnlyColours, renderInScheme, styleOf, type HostTree } from '../../../test/theme';
import type { ColorScheme } from '../../../ui';

beforeAll(() => {
  initI18n();
});

const request = { query: PRODUCT_DETAILS, variables: { id: 'p1' } };
const reviewsRequest = { query: PRODUCT_REVIEWS, variables: { productId: 'p1', limit: 20 } };

function answer(product: Record<string, unknown> | null): MockedResponse {
  return {
    request,
    result: { data: { product: product && { __typename: 'Product', id: 'p1', ...product } } },
  };
}

interface ReviewFields {
  id: string;
  body: string;
  authorFirstName: string | null;
  photoUrls: string[];
}

function reviewsAnswer(reviews: ReviewFields[]): MockedResponse {
  return {
    request: reviewsRequest,
    result: {
      data: {
        productReviews: reviews.map((review) => ({
          __typename: 'PublishedReview',
          approvedAt: '2026-12-01T10:00:00Z',
          ...review,
        })),
      },
    },
  };
}

const noReviews = reviewsAnswer([]);

const details = {
  description: 'High-rise barrel jeans with a curved leg.',
  fabric: '100% cotton',
  returnable: true,
  returnWindowDays: 7,
};

const aarohi: ReviewFields = {
  id: 'r1',
  body: 'Fits true to size and the wash looks even better in person.',
  authorFirstName: 'Aarohi',
  photoUrls: ['https://img.example/r1-a.jpg', 'https://img.example/r1-b.jpg'],
};
const kabir: ReviewFields = {
  id: 'r2',
  body: 'Soft cotton, roomy through the hip.',
  authorFirstName: 'Kabir',
  photoUrls: ['https://img.example/r2-a.jpg'],
};

const open = (mocks: MockedResponse[] | HeldAnswers) =>
  render(
    <MockedProvider {...answersFrom(mocks)}>
      <ProductDetailsBody productId="p1" />
    </MockedProvider>,
  );

type Element = ReturnType<typeof screen.getByTestId>;

/** The Modal around the photo viewer, which receives Android's Back as `requestClose`. */
function viewerModal(): Element {
  let node: Element | null = screen.getByTestId('review-photo-viewer');
  while (node && node.type !== 'Modal') node = node.parent;
  if (!node) throw new Error('No Modal around the viewer');
  return node;
}

describe('the back of a card', () => {
  it('shows description, material and the return window from Core', async () => {
    const answers = heldAnswers([answer(details), noReviews]);
    await open(answers);
    expect(screen.getByTestId('product-details-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('High-rise barrel jeans with a curved leg.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Description' })).toBeTruthy();
    expect(screen.getByText('100% cotton')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Return and delivery' })).toBeTruthy();
    expect(screen.getByText('Easy 7-day return policy.')).toBeTruthy();
  });

  it('leaves out a section Core has nothing for, and says when a piece cannot be returned', async () => {
    await open([
      answer({ ...details, description: null, fabric: '', returnable: false, returnWindowDays: 0 }),
      noReviews,
    ]);
    expect(await screen.findByText('This piece cannot be returned.')).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Description' })).toBeNull();
    expect(screen.queryByRole('header', { name: 'Material' })).toBeNull();
  });

  it('says so when the piece is no longer available', async () => {
    await open([answer(null), noReviews]);
    expect(await screen.findByText('This piece is no longer available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offers to try again when loading fails, and shows the details once it works', async () => {
    await open([{ request, error: new Error('offline') }, answer(details), noReviews]);
    expect(await screen.findByText('Could not load the details.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('100% cotton')).toBeTruthy();
  });

  it('keeps the scroll bar showing, as the design draws it', async () => {
    await open([answer(details), noReviews]);
    await screen.findByText('100% cotton');
    let node: Element | null = screen.getByText('100% cotton');
    while (node && node.type !== 'RCTScrollView') node = node.parent;
    expect(node?.props.persistentScrollbar).toBe(true);
  });
});

describe('reviews on the back of a card', () => {
  it("shows each reviewer's first name, one line of what they wrote, and every review's photos", async () => {
    await open([answer(details), reviewsAnswer([aarohi, kabir])]);
    expect(await screen.findByRole('header', { name: 'Reviews' })).toBeTruthy();
    expect(screen.getByText('Photos from customers. Tap one to see it bigger.')).toBeTruthy();

    expect(screen.getByText('Aarohi')).toBeTruthy();
    expect(screen.getByText('Kabir')).toBeTruthy();
    const body = screen.getByText('Fits true to size and the wash looks even better in person.');
    expect(body.props.numberOfLines).toBe(1);
    expect(screen.getByText('Soft cotton, roomy through the hip.').props.numberOfLines).toBe(1);

    // The photos of every review in one row, in review order.
    const photos = within(screen.getByTestId('review-photos')).getAllByRole('imagebutton');
    expect(photos.map((photo) => photo.props.accessibilityLabel)).toEqual([
      'Customer photo 1 of 3',
      'Customer photo 2 of 3',
      'Customer photo 3 of 3',
    ]);
  });

  it('comes after the other sections', async () => {
    await open([answer(details), reviewsAnswer([kabir])]);
    await screen.findByRole('header', { name: 'Reviews' });
    expect(screen.getAllByRole('header').map((header) => header.props.children)).toEqual([
      'Description',
      'Material',
      'Return and delivery',
      'Reviews',
    ]);
  });

  it('calls a reviewer with no first name "A shopper"', async () => {
    await open([
      answer(details),
      reviewsAnswer([
        { ...kabir, authorFirstName: null },
        { ...aarohi, authorFirstName: ' ' },
      ]),
    ]);
    await screen.findByRole('header', { name: 'Reviews' });
    expect(screen.getAllByText('A shopper')).toHaveLength(2);
  });

  it('leaves out the caption and the photo row when no review has photos', async () => {
    await open([answer(details), reviewsAnswer([{ ...kabir, photoUrls: [] }])]);
    expect(await screen.findByText('Kabir')).toBeTruthy();
    expect(screen.queryByText('Photos from customers. Tap one to see it bigger.')).toBeNull();
    expect(screen.queryByTestId('review-photos')).toBeNull();
  });

  it('leaves the section out when the piece has no reviews', async () => {
    await open([answer(details), noReviews]);
    expect(await screen.findByText('100% cotton')).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Reviews' })).toBeNull();
    expect(screen.queryByText('Photos from customers. Tap one to see it bigger.')).toBeNull();
  });

  it('leaves the section out when the reviews cannot be loaded', async () => {
    await open([answer(details), { request: reviewsRequest, error: new Error('offline') }]);
    expect(await screen.findByText('100% cotton')).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Reviews' })).toBeNull();
  });

  it('never mentions the size a reviewer bought, which Core does not have', async () => {
    await open([answer(details), reviewsAnswer([aarohi])]);
    await screen.findByText('Aarohi');
    expect(screen.queryByText(/bought size/i)).toBeNull();
  });

  it('opens a tapped photo bigger, and closes it with the close button or Back', async () => {
    await open([answer(details), reviewsAnswer([aarohi, kabir])]);
    await screen.findByRole('header', { name: 'Reviews' });
    expect(screen.queryByTestId('review-photo-viewer')).toBeNull();

    await fireEvent.press(screen.getByRole('imagebutton', { name: 'Customer photo 3 of 3' }));
    const image = screen.getByTestId('review-photo-viewer-image');
    expect(JSON.stringify(image.props.source)).toContain('https://img.example/r2-a.jpg');
    expect(screen.getByRole('image', { name: 'Customer photo' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Close the photo' }));
    expect(screen.queryByTestId('review-photo-viewer')).toBeNull();

    await fireEvent.press(screen.getByRole('imagebutton', { name: 'Customer photo 1 of 3' }));
    expect(JSON.stringify(screen.getByTestId('review-photo-viewer-image').props.source)).toContain(
      'https://img.example/r1-a.jpg',
    );
    await fireEvent(viewerModal(), 'requestClose');
    expect(screen.queryByTestId('review-photo-viewer')).toBeNull();
  });
});

const openIn = (scheme: ColorScheme, mocks: MockedResponse[] | HeldAnswers) =>
  renderInScheme(
    <MockedProvider {...answersFrom(mocks)}>
      <ProductDetailsBody productId="p1" />
    </MockedProvider>,
    scheme,
  );

/** The review card around a reviewer's name. */
function reviewCard(name: string): Element {
  let node: Element | null = screen.getByText(name);
  while (node && styleOf(node).borderWidth === undefined) node = node.parent;
  if (!node) throw new Error('No review card');
  return node;
}

/** The whole back with reviews and their photos, drawn in `scheme`; then unmounted. */
async function backTree(scheme: ColorScheme): Promise<HostTree> {
  const view = await openIn(scheme, [answer(details), reviewsAnswer([aarohi, kabir])]);
  await screen.findByText('Aarohi');
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

/** The colours of the open photo viewer in `scheme`: its black and its close button's glyph. */
async function viewerColours(scheme: ColorScheme) {
  const view = await openIn(scheme, [answer(details), reviewsAnswer([aarohi])]);
  await fireEvent.press(await screen.findByRole('imagebutton', { name: 'Customer photo 1 of 2' }));
  const viewer = screen.getByTestId('review-photo-viewer');
  const close = screen.getByRole('button', { name: 'Close the photo' });
  const glyph = close.children.find((child): child is Element => typeof child !== 'string');
  const colours = { background: styleOf(viewer).backgroundColor, close: glyph && styleOf(glyph).color };
  await view.unmount();
  return colours;
}

describe('the back of a card in dark (S-12)', () => {
  it('draws the headings, paragraphs, caption and review cards in the dark colours', async () => {
    await openIn('dark', [answer(details), reviewsAnswer([aarohi, kabir])]);
    await screen.findByText('Aarohi');
    expect(screen.getByRole('header', { name: 'Description' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('header', { name: 'Reviews' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('High-rise barrel jeans with a curved leg.')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Easy 7-day return policy.')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Photos from customers. Tap one to see it bigger.')).toHaveStyle({ color: '#B5AA9C' });
    expect(reviewCard('Aarohi')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
    expect(screen.getByText('Aarohi')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Soft cotton, roomy through the hip.')).toHaveStyle({ color: '#D9CFC2' });
    const photo = within(screen.getByTestId('review-photos')).getAllByRole('imagebutton')[0]?.children[0];
    expect(photo).toHaveStyle({ backgroundColor: '#241D19' });
  });

  it('draws the loading lines in the dark placeholder', async () => {
    const answers = heldAnswers([answer(details), noReviews]);
    const view = await openIn('dark', answers);
    for (const line of screen.getByTestId('product-details-loading').children) {
      if (typeof line !== 'string') expect(line).toHaveStyle({ backgroundColor: '#241D19' });
    }
    expect(findLightOnlyColours(view.toJSON() as HostTree)).toEqual([]);
    await act(async () => answers.release());
  });

  it('draws the message when the details cannot load in the dark grey', async () => {
    await openIn('dark', [{ request, error: new Error('offline') }, noReviews]);
    expect(await screen.findByText('Could not load the details.')).toHaveStyle({ color: '#D9CFC2' });
  });

  it('draws no light-only colour, and changes every colour the design changes', async () => {
    const light = await backTree('light');
    const dark = await backTree('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });

  it('keeps the photo viewer black with a white close button in both themes', async () => {
    const light = await viewerColours('light');
    const dark = await viewerColours('dark');
    expect(light).toEqual({ background: '#000000', close: '#FFFFFF' });
    expect(dark).toEqual(light);
  });
});
