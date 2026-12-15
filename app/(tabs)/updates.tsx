import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '../../src/theme/tokens';

export default function UpdatesPlaceholderScreen() {
  return (
    <View style={styles.container}>
      <Text style={typography.title2}>Updates</Text>
      <Text style={styles.subtitle}>Chapter updates will appear here.</Text>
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
