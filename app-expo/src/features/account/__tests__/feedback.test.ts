import {
  canSend,
  EMPTY_FEEDBACK,
  FEEDBACK_TOPICS,
  feedbackMailBody,
  MESSAGE_MAX,
  type FeedbackDraft,
  type FeedbackMailLines,
} from '../domain/feedback';

const lines: FeedbackMailLines = {
  rating: (stars) => `Rating: ${stars} of 5`,
  topic: (topic) => `About: ${topic}`,
  version: 'App version: 4.0.0 (android)',
};

const draft = (changes: Partial<FeedbackDraft>): FeedbackDraft => ({ ...EMPTY_FEEDBACK, ...changes });

describe('feedback', () => {
  it("offers core-asks P1 #5's topics in the design's order, and caps the message at 2,000", () => {
    expect(FEEDBACK_TOPICS).toEqual(['SWIPING', 'RECOMMENDATIONS', 'CLOSETS', 'CHECKOUT', 'OTHER']);
    expect(MESSAGE_MAX).toBe(2000);
  });

  describe('canSend', () => {
    it('needs a rating or a message', () => {
      expect(canSend(EMPTY_FEEDBACK)).toBe(false);
      expect(canSend(draft({ rating: 1 }))).toBe(true);
      expect(canSend(draft({ rating: 5 }))).toBe(true);
      expect(canSend(draft({ message: 'More kurtas please' }))).toBe(true);
    });

    it('a topic alone or a message of spaces is not enough', () => {
      expect(canSend(draft({ topic: 'SWIPING' }))).toBe(false);
      expect(canSend(draft({ message: '  \n ' }))).toBe(false);
      expect(canSend(draft({ topic: 'OTHER', message: ' ' }))).toBe(false);
    });
  });

  describe('feedbackMailBody', () => {
    it('writes the rating and topic, then the message, then the version, a blank line apart', () => {
      expect(
        feedbackMailBody(draft({ rating: 4, topic: 'SWIPING', message: '  Love the deck.\nMore kurtas!  ' }), lines),
      ).toBe('Rating: 4 of 5\nAbout: SWIPING\n\nLove the deck.\nMore kurtas!\n\nApp version: 4.0.0 (android)');
    });

    it('leaves out a missing rating and topic without leaving blank lines', () => {
      expect(feedbackMailBody(draft({ message: 'The bag is slow' }), lines)).toBe(
        'The bag is slow\n\nApp version: 4.0.0 (android)',
      );
      expect(feedbackMailBody(draft({ topic: 'CHECKOUT', message: 'Add UPI' }), lines)).toBe(
        'About: CHECKOUT\n\nAdd UPI\n\nApp version: 4.0.0 (android)',
      );
    });

    it('a rating alone is the rating and the version', () => {
      expect(feedbackMailBody(draft({ rating: 3 }), lines)).toBe('Rating: 3 of 5\n\nApp version: 4.0.0 (android)');
      expect(feedbackMailBody(draft({ rating: 2, topic: 'CLOSETS', message: '   ' }), lines)).toBe(
        'Rating: 2 of 5\nAbout: CLOSETS\n\nApp version: 4.0.0 (android)',
      );
    });

    it('never writes a rating outside one to five', () => {
      expect(feedbackMailBody(draft({ rating: 0, message: 'Hi' }), lines)).toBe('Hi\n\nApp version: 4.0.0 (android)');
      expect(feedbackMailBody(draft({ rating: 6, message: 'Hi' }), lines)).toBe('Hi\n\nApp version: 4.0.0 (android)');
    });
  });
});
