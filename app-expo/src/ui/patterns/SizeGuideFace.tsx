import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { Icon } from '../primitives/Icon';
import { makeStyles } from '../theme';
import { fontFamily } from '../tokens';
import { CLOSE_HIT_SLOP, useCardBackStyles } from './ProductCardBack';
import type { CardFace, CardSizeChart } from './productDisplay';

export interface SizeGuideFaceProps {
  /** The product's title, for the subtitle. */
  title: string;
  sizeChart: CardSizeChart;
  /** Close turns the card back to its front. */
  onFace: (face: CardFace) => void;
}

const CLOSE_ICON_DP = 24;
/** A name shorter than this many letters still gets this much room. */
const SHORTEST_COLUMN = 5;
/** Core's size groups that have their own measuring note. */
const NOTE_GROUPS = ['bottoms', 'tops', 'jackets', 'dresses'] as const;
const DASH = '–';

/**
 * The size guide (S-13), the card's third face: the brand's measuring photo when it sent one, then
 * Core's size chart as a table, and a note on how to measure for the piece's size group. It scrolls
 * inside the card when the chart is long.
 *
 * Left out on purpose: the design's jeans drawing (there is no asset for it, nor for the other size
 * groups), and its footnote's "Sample numbers" sentence.
 */
export function SizeGuideFace({ title, sizeChart, onFace }: SizeGuideFaceProps) {
  const { t } = useTranslation();
  const cardBackStyles = useCardBackStyles();
  const styles = useStyles();
  const { columns, rows, unit, photoUrl } = sizeChart;
  const labels = columns.map((column) => t(`sizeGuide.columns.${column}`, { defaultValue: capitalised(column) }));
  // Each column is as wide as its name needs, so a long one ("Shoulder") does not break mid-word.
  const widths = labels.map((label) => [styles.valueCell, { flexGrow: Math.max(label.length, SHORTEST_COLUMN) }]);
  const group = sizeChart.sizeGroup.toLowerCase();
  const note = (NOTE_GROUPS as readonly string[]).includes(group) ? group : 'other';

  return (
    <View style={cardBackStyles.card}>
      <View style={cardBackStyles.header}>
        <NativeText style={cardBackStyles.title} accessibilityRole="header">
          {t('sizeGuide.title')}
        </NativeText>
        <NativeText style={cardBackStyles.subtitle}>{t('sizeGuide.subtitle', { title, unit })}</NativeText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('sizeGuide.close')}
          onPress={() => onFace('front')}
          hitSlop={CLOSE_HIT_SLOP}
          style={cardBackStyles.close}
        >
          <Icon name="x" size={CLOSE_ICON_DP} />
        </Pressable>
      </View>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.body, photoUrl ? styles.bodyUnderPhoto : null]}
        testID="size-guide-scroll"
      >
        {photoUrl ? (
          <View
            style={styles.photo}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID="size-guide-photo"
          >
            <Image source={{ uri: photoUrl }} contentFit="contain" style={StyleSheet.absoluteFill} />
          </View>
        ) : null}
        <View style={photoUrl ? styles.tableUnderPhoto : null}>
          <View style={styles.headerRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <NativeText style={[styles.sizeCell, styles.headerText]}>{t('sizeGuide.size')}</NativeText>
            {labels.map((label, index) => (
              <NativeText key={`${columns[index]}-${index}`} style={[widths[index], styles.headerText]}>
                {label}
              </NativeText>
            ))}
          </View>
          {rows.map((row, rowIndex) => {
            const values = columns.map((_, index) => measurement(row.values[index]));
            return (
              <View
                key={`${row.size}-${rowIndex}`}
                style={[styles.row, rowIndex < rows.length - 1 ? styles.rowLine : styles.lastRow]}
                accessible
                accessibilityLabel={t('sizeGuide.row', {
                  size: row.size,
                  measurements: values
                    .map((value, index) =>
                      value === null
                        ? t('sizeGuide.notGiven', { column: labels[index] })
                        : t('sizeGuide.measurement', { column: labels[index], value, unit }),
                    )
                    .join(', '),
                })}
              >
                <NativeText style={[styles.sizeCell, styles.sizeText]}>{row.size}</NativeText>
                {values.map((value, index) => (
                  <NativeText key={`${columns[index]}-${index}`} style={[widths[index], styles.valueText]}>
                    {value ?? DASH}
                  </NativeText>
                ))}
              </View>
            );
          })}
        </View>
        <NativeText style={styles.note}>{t(`sizeGuide.note.${note}`)}</NativeText>
      </ScrollView>
    </View>
  );
}

/** A value with one decimal at most ("76", "76.5"), or null when the brand left it blank. */
function measurement(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return String(Math.round(value * 10) / 10);
}

/** A column Core added that the app has no name for yet: "thigh" becomes "Thigh". */
function capitalised(column: string): string {
  const words = column.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Exactly as in the screen: the photo box 318x192 at (20, 94) with 14 corners and a 1dp line; the
// table 36 below it, a 48 Size column then columns shared by the length of their names; rows 34 below the header, then every 36,
// with a line 26 below each row's top except the last; the note 16 below the table.
// Dark (S-13): the photo box #241D19 with a #2E2622 line, the header #B5AA9C and the values paper.
const useStyles = makeStyles((c) => ({
  scroll: { flex: 1 },
  body: { paddingTop: 36, paddingHorizontal: 20, paddingBottom: 24 },
  bodyUnderPhoto: { paddingTop: 10 },
  photo: {
    height: 192,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.border,
    overflow: 'hidden',
    backgroundColor: c.guideBox,
  },
  tableUnderPhoto: { marginTop: 36 },
  headerRow: { flexDirection: 'row', marginBottom: 16 },
  headerText: { color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 18 },
  row: { flexDirection: 'row' },
  rowLine: { minHeight: 27, marginBottom: 9, borderBottomWidth: 1, borderBottomColor: c.border },
  lastRow: { minHeight: 18 },
  sizeCell: { width: 48 },
  valueCell: { flexBasis: 0, paddingRight: 4 },
  sizeText: { color: c.textPrimary, fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 18 },
  valueText: { color: c.textPrimary, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 18 },
  note: {
    marginTop: 16,
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18.2,
  },
}));
