/** Public API of the feed feature. Other layers import only from here. */
export { DeckScreen } from './screens/DeckScreen';
export { deviceCollectionMemory, type CollectionMemory } from './deck/collectionMemory';
export {
  FILTER_SECTIONS,
  toFeedInput,
  type FeedCollection,
  type FeedFilters,
  type FilterSection,
  type StoreScope,
} from './domain/filters';
export { feedFiltersStore, useFeedFilters } from './hooks/useFeedFilters';
export { FiltersScreen, type FiltersScreenProps } from './screens/FiltersScreen';
export { SwipeLessonScreen, type SwipeLessonScreenProps } from './screens/SwipeLessonScreen';
export { sendSwipeEvents } from './api/swipeEventsRecord';
export { capacityFor, type Capacity, type LikeProgress } from './swipe-events/domain/queue';
export { createSwipeFlusher, type SwipeFlusher } from './swipe-events/flusher';
export { createSwipeRepository, type SwipeRepository } from './swipe-events/repository';
export { SwipeQueueProvider, useLikeProgress, type SwipeQueue } from './swipe-events/SwipeQueueContext';
