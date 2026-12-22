/** Public API of the feed feature. Other layers import only from here. */
export { DeckScreen } from './screens/DeckScreen';
export { feedFilters } from './filters/feedFilterStore';
export { showStore, type StoreToShow } from './filters/showStore';
export { FiltersScreen } from './screens/FiltersScreen';
export { FILTER_TABS, type FilterTab } from './domain/filterEditing';
export type { FeedGender } from './api/feed';
export { sendSwipeEvents } from './api/swipeEventsRecord';
export { capacityFor, type Capacity, type LikeProgress } from './swipe-events/domain/queue';
export { createSwipeFlusher, type SwipeFlusher } from './swipe-events/flusher';
export { createSwipeRepository, type SwipeRepository } from './swipe-events/repository';
export { SwipeQueueProvider, useLikeProgress, type SwipeQueue } from './swipe-events/SwipeQueueContext';
