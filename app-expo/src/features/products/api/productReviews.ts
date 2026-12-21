import { useQuery } from '@apollo/client/react';

import { graphql } from '../../../infrastructure/graphql/gql';

/**
 * A product's approved reviews, the most recently approved first. Guests may read them. Core gives
 * 20 a page by default (at most 50); the card back shows the first page only.
 */
export const PRODUCT_REVIEWS = graphql(`
  query ProductReviews($productId: UUID!, $limit: Int) {
    productReviews(productId: $productId, limit: $limit) {
      id
      body
      authorFirstName
      photoUrls
      approvedAt
    }
  }
`);

/** How many reviews the card back asks for. */
export const REVIEWS_PAGE = 20;

export interface ProductReview {
  id: string;
  body: string;
  /** Null when the shopper gave no first name. */
  authorFirstName: string | null;
  photoUrls: readonly string[];
}

/** One customer photo, keyed by its review and place so the same link twice stays unique. */
export interface ReviewPhoto {
  key: string;
  url: string;
}

/**
 * The product's reviews, or none while they load or when loading fails: the card back hides the
 * section then, as the design shows no empty or error state for it.
 *
 * `cache-and-network`: the photo links are signed for an hour, so a product opened again is
 * always asked for again and gets fresh links.
 */
export function useProductReviews(productId: string): readonly ProductReview[] {
  const { data } = useQuery(PRODUCT_REVIEWS, {
    variables: { productId, limit: REVIEWS_PAGE },
    fetchPolicy: 'cache-and-network',
  });
  return data?.productReviews ?? NO_REVIEWS;
}

const NO_REVIEWS: readonly ProductReview[] = [];

/**
 * Every review's photos in one row, in review order. Core has no photos-only query, so the row
 * is the photos of the page of reviews already loaded.
 */
export function reviewPhotos(reviews: readonly ProductReview[]): ReviewPhoto[] {
  return reviews.flatMap((review) => review.photoUrls.map((url, index) => ({ key: `${review.id}:${index}`, url })));
}
