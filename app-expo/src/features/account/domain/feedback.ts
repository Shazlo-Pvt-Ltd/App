/**
 * Give your feedback (S-41): what can be sent, and the mail it becomes until Core has feedbackSubmit
 * (core-asks P1 #5). Pure.
 */

/** The topic chips, in the design's order. The values are core-asks P1 #5's FeedbackTopic. */
export const FEEDBACK_TOPICS = ['SWIPING', 'RECOMMENDATIONS', 'CLOSETS', 'CHECKOUT', 'OTHER'] as const;

export type FeedbackTopic = (typeof FEEDBACK_TOPICS)[number];

/** The longest message, as core-asks P1 #5 asks Core to cap it. */
export const MESSAGE_MAX = 2000;

/** The highest rating: five stars. */
export const RATING_MAX = 5;

/**
 * What the person has filled in. It mirrors core-asks P1 #5's FeedbackInput, so a sender that calls
 * Core can take the mail's place later.
 */
export interface FeedbackDraft {
  /** Stars given, 1 to 5; 0 is no rating yet. */
  rating: number;
  /** None is picked at first (decision D11). */
  topic: FeedbackTopic | null;
  message: string;
}

export const EMPTY_FEEDBACK: FeedbackDraft = { rating: 0, topic: null, message: '' };

/** Send works once there is a rating or a message (decision D11). The topic is optional. */
export function canSend(draft: FeedbackDraft): boolean {
  return draft.rating >= 1 || draft.message.trim() !== '';
}

/** The mail's lines in the person's language: the screen passes its translations. */
export interface FeedbackMailLines {
  /** "Rating: 4 of 5". */
  rating: (stars: number) => string;
  /** "About: Swiping". */
  topic: (topic: FeedbackTopic) => string;
  /** "App version: 4.0.0 (android)". */
  version: string;
}

/**
 * The mail's body: the rating and the topic, each on its own line when given, then the message,
 * then the app version. The three parts are a blank line apart, and a part with nothing in it is
 * left out, so a rating alone never leaves empty lines in the mail.
 */
export function feedbackMailBody(draft: FeedbackDraft, lines: FeedbackMailLines): string {
  const rated = Number.isInteger(draft.rating) && draft.rating >= 1 && draft.rating <= RATING_MAX;
  const heading = [rated ? lines.rating(draft.rating) : null, draft.topic ? lines.topic(draft.topic) : null]
    .filter((line): line is string => line !== null)
    .join('\n');
  return [heading, draft.message.trim(), lines.version].filter((part) => part !== '').join('\n\n');
}
