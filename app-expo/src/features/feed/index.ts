/** Public API of the feed feature. Other layers import only from here. */
export { DeckScreen } from './screens/DeckScreen';
export { sendSwipeEvents } from './api/swipeEventsRecord';
export { capacityFor, type Capacity } from './swipe-events/domain/queue';
export { createSwipeFlusher, type SwipeFlusher } from './swipe-events/flusher';
export { createSwipeRepository, type SwipeRepository } from './swipe-events/repository';
export { SwipeQueueProvider, type SwipeQueue } from './swipe-events/SwipeQueueContext';
