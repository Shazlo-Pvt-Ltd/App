import { openPrefs, PREF_KEYS } from '../../../infrastructure/storage/prefs';
import { collectionMemoryOver, deviceCollectionMemory, uidTag } from '../deck/collectionMemory';

/** A slot held in a variable, as the prefs key holds it on a phone. */
function memorySlot(initial?: string) {
  const slot = {
    value: initial,
    get: () => slot.value,
    set: jest.fn((value: string) => {
      slot.value = value;
    }),
    remove: jest.fn(() => {
      slot.value = undefined;
    }),
  };
  return slot;
}

describe('collectionMemoryOver', () => {
  it('knows no collection for anyone until one is settled', () => {
    expect(collectionMemoryOver(memorySlot()).read('uid-a')).toBeNull();
  });

  it('gives a person back the collection they settled on, and the next person on the phone nothing', () => {
    const memory = collectionMemoryOver(memorySlot());

    memory.write('uid-a', 'MEN');

    expect(memory.read('uid-a')).toBe('MEN');
    expect(memory.read('uid-b')).toBeNull();

    memory.write('uid-b', 'WOMEN');
    expect(memory.read('uid-b')).toBe('WOMEN');
    // One slot: the last person replaces the one before.
    expect(memory.read('uid-a')).toBeNull();
  });

  it('never stores the uid itself, only a short tag of it', () => {
    const slot = memorySlot();

    collectionMemoryOver(slot).write('firebase-uid-123', 'MEN');

    expect(slot.value).toBe(`${uidTag('firebase-uid-123')}:man`);
    expect(slot.value).not.toContain('firebase-uid-123');
    expect(uidTag('firebase-uid-123')).toMatch(/^[0-9a-f]{8}$/);
    expect(uidTag('firebase-uid-124')).not.toBe(uidTag('firebase-uid-123'));
  });

  it('keeps the spellings the first build wrote, so a slot it left still reads', () => {
    const tag = uidTag('uid-a');

    expect(collectionMemoryOver(memorySlot(`${tag}:woman`)).read('uid-a')).toBe('WOMEN');
    expect(collectionMemoryOver(memorySlot(`${tag}:man`)).read('uid-a')).toBe('MEN');

    const slot = memorySlot();
    collectionMemoryOver(slot).write('uid-a', 'WOMEN');
    expect(slot.value).toBe(`${tag}:woman`);
  });

  it('remembers All like the others, as :all', () => {
    const slot = memorySlot();
    const memory = collectionMemoryOver(slot);

    memory.write('uid-a', 'ALL');

    expect(slot.value).toBe(`${uidTag('uid-a')}:all`);
    expect(memory.read('uid-a')).toBe('ALL');
  });

  it('reads anything it did not write as unknown', () => {
    const tag = uidTag('uid-a');
    for (const value of [
      '',
      'man',
      `${tag}`,
      `${tag}:`,
      `${tag}:MEN`,
      `${tag}:men`,
      `${tag}:man:x`,
      `${uidTag('uid-b')}:man`,
    ]) {
      expect(collectionMemoryOver(memorySlot(value)).read('uid-a')).toBeNull();
    }
  });

  it('does not write the slot again when nothing changed', () => {
    const slot = memorySlot();
    const memory = collectionMemoryOver(slot);

    memory.write('uid-a', 'MEN');
    memory.write('uid-a', 'MEN');

    expect(slot.set).toHaveBeenCalledTimes(1);
  });

  it("forgets this person's collection, and leaves another person's alone", () => {
    const slot = memorySlot();
    const memory = collectionMemoryOver(slot);
    memory.write('uid-a', 'MEN');

    memory.forget('uid-b');
    expect(slot.remove).not.toHaveBeenCalled();
    expect(memory.read('uid-a')).toBe('MEN');

    memory.forget('uid-a');
    expect(slot.remove).toHaveBeenCalledTimes(1);
    expect(slot.value).toBeUndefined();
    expect(memory.read('uid-a')).toBeNull();

    // Nothing left: nothing to remove.
    memory.forget('uid-a');
    expect(slot.remove).toHaveBeenCalledTimes(1);
  });
});

describe('deviceCollectionMemory', () => {
  it("keeps the collection under Discover's own key in the device prefs, and forgets it there", () => {
    deviceCollectionMemory.write('uid-a', 'MEN');

    expect(openPrefs().getString(PREF_KEYS.deckCollection)).toBe(`${uidTag('uid-a')}:man`);
    expect(deviceCollectionMemory.read('uid-a')).toBe('MEN');

    deviceCollectionMemory.forget('uid-a');
    expect(openPrefs().getString(PREF_KEYS.deckCollection)).toBeUndefined();
    expect(deviceCollectionMemory.read('uid-a')).toBeNull();
  });
});
