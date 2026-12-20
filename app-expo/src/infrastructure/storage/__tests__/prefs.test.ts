import { PREF_KEYS } from '../prefs';

// The prefs file is not encrypted (architecture section 7): it holds only these keys, none of
// them personal data. A new key is a deliberate change to this list.
describe('prefs keys', () => {
  it('are exactly the allowed ones', () => {
    expect(Object.values(PREF_KEYS).sort()).toEqual([
      'feed.filters.men',
      'feed.filters.women',
      'legacy.cleanupDone',
      'legacy.noticePending',
      'onboarding.done',
      'session.currentUidHash',
    ]);
  });
});
