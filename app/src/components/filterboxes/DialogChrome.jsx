import React from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TouchableOpacity } from 'react-native';

// Shared ways out of the filter pop-ups. A transparent React Native Modal
// only closes through onRequestClose, which iOS never fires, so on iPhone the
// pop-ups had no exit. Every dialog now closes on a tap outside it and on ✕.

export function DialogBackdrop({ onClose }) {
  return (
    <Pressable
      testID="filter-dialog-backdrop"
      accessibilityRole="button"
      accessibilityLabel="Close filter"
      style={StyleSheet.absoluteFill}
      onPress={() => {
        Keyboard.dismiss();
        if (onClose) onClose();
      }}
    />
  );
}

export function DialogCloseButton({ onClose }) {
  return (
    <TouchableOpacity
      testID="filter-dialog-close"
      accessibilityRole="button"
      accessibilityLabel="Close"
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      style={styles.close}
      onPress={() => {
        Keyboard.dismiss();
        if (onClose) onClose();
      }}
    >
      <Text style={styles.closeText}>✕</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  close: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 2,
    padding: 4,
  },
  closeText: {
    fontSize: 18,
    color: '#333',
  },
});
