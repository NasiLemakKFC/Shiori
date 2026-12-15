import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '../../src/theme/tokens';

export default function LibraryPlaceholderScreen() {
  return (
    <View style={styles.container}>
      <Text style={typography.title2}>Library</Text>
      <Text style={styles.subtitle}>Mihon foundation ready.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  subtitle: {
    ...typography.subheadline,
    marginTop: spacing.sm,
  },
});
