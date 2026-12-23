/**
 * Semantic colour tokens, taken from the design (Penpot "Shazlo app — new design": page "00 · Cover & Kit" for
 * light, page "02 · Dark mode" for dark; the pairs are listed in docs/redesign/specs/dark.md).
 *
 * The file holds two palettes with the same keys in the same order: lightColors and darkColors. Each token names
 * one role, and its comment says "Dark:" with the role's dark value; a value the dark boards do not draw says
 * "Dark (proposal, decision D1):". Components read the active palette through useColors(), makeStyles() and
 * useWashes() from src/ui/theme, never these objects directly (the integration lint guard enforces it), so the
 * look changes only here.
 */
export const lightColors = {
  /** Navy fills, borders, spinners and large icons; navy text uses textBrand. Dark: #FAB62A. */
  brand: '#143A5E',
  /** Tint: selected chips, the Default, Owner and Delivered pills, Move to closet. Dark: #241D19. */
  brandSoft: '#E7EFF6',
  /** Amber: active underlines, ratings, the golden star, the bag badge. Dark: #FAB62A. */
  accent: '#FAB62A',
  /** The solid gold of the welcome screen's Start swiping. Dark: #F6C752. */
  goldSolid: '#F6C752',
  /** Screen roots only; cards, sheets and fields use card. Dark: #0E0B09. */
  background: '#FFFFFF',
  /** The page grey of Liked, Bag and Stores. Dark: #0E0B09. */
  surfaceSoft: '#F5F5F7',
  /** Icon circles, status pills and the members row. Dark: #241D19. */
  surface: '#F2F2F4',
  /** Hairlines and card borders. Dark: #2E2622. */
  border: '#EFEFF2',
  /** The grab handle of a bottom sheet. Dark: #4A3F37. */
  sheetHandle: '#D1D1D6',
  /** The swipe card's grey before its photo loads (also under the lesson's demo photo). Dark (proposal, decision D1): #241D19. */
  cardPlaceholder: '#EDEDF0',
  /** The back of a flipped card (S-12). Dark: #1A1512. */
  cardBack: '#FFFFFF',
  /** The tab bar's top border. Dark: #2E2622. */
  tabBorder: '#EFEFF2',
  /** Borders of inputs, checkboxes and radios. Dark: #4A3F37. */
  borderControl: '#C7C7CC',
  /** Borders of outlined (secondary) buttons. Dark: #4A3F37. */
  borderButton: '#C7C7CC',
  /** Ink: main text and icons. Dark: #FFFCE3. */
  textPrimary: '#111111',
  /** Body copy. Dark: #D9CFC2. */
  textSecondary: '#4A4A50',
  /** Secondary text ("Grey" on the kit). Dark: #B5AA9C. */
  textTertiary: '#6B6B72',
  /** Placeholders and sold-out size labels. Dark: #9A8E80. */
  placeholder: '#8A8A90',
  /** "% off" on a light background (the flipped card). Dark: #FAB62A. */
  discountText: '#B7791F',
  /** Text and ticks on navy fills: buttons, avatars, the SOLD OUT badge. Dark: #17120E. */
  textOnBrand: '#FFFFFF',
  /** A piece that sold out while in the bag: its ring and its SOLD OUT badge. Dark: #E8605A. */
  soldOut: '#C2413B',
  /** Text and icons of the sold-out banner and line. Dark: #FF9A94. */
  soldOutText: '#C2413B',
  /** Pill fills (danger tone): the sold-out banner and the "Not included" pill. Dark (proposal, decision D1): #241D19. */
  soldOutSoft: '#FDECEB',
  /** The Shipped pill's text. Dark: #9CC3E6. */
  shippedText: '#2F6EA5',
  /** Pill fills (return tone). Dark (proposal, decision D1): #241D19. */
  returnSoft: '#F6EDE6',
  /** The return pill's text. Dark (proposal, decision D1): #FFB08A. */
  returnText: '#7A451E',
  /** The coin halo (the Viewer pill's fill is viewerPill). Dark: rgba(250, 182, 42, 0.16). */
  viewerSoft: '#FFF4CC',
  /** The checkout bar while something blocks checking out. Dark: #241D19. */
  blockedFill: '#E5E5EA',
  /** Rust text: field errors and destructive links. Borders and fills use dangerStrong. Dark: #FFB08A. */
  danger: '#A63A0A',
  /** Green confirmations the design does not draw: Verify email's "sent" line and the diagnostics checks. Dark (proposal, decision D1): #81C784. */
  success: '#2E7D32',
  /** The black welcome screen and the photo viewer. Dark: #000000 (the same in both themes). */
  backgroundInverse: '#000000',

  /** Cards, sheets, fields, chips, secondary buttons and Profile rows. Dark: #1A1512. */
  card: '#FFFFFF',
  /** The tab bar's fill and the bag badge's ring. Dark: #17120E. */
  tabBar: '#FFFFFF',
  /** Inactive tab icons. Dark: #FFFCE3. */
  tabIcon: '#111111',
  /** The active tab icon, filled. Dark: #FAB62A. */
  tabIconActive: '#143A5E',
  /** Navy text: links, selected-chip and pill labels, Size guide, Move to closet. Dark: #FFFCE3. */
  textBrand: '#143A5E',
  /** The bag-count number on the amber badge. Dark: #143A5E (the same in both themes). */
  badgeText: '#143A5E',
  /** Text and icons on photos. Dark: #FFFFFF (the same in both themes). */
  textOnPhoto: '#FFFFFF',
  /** Text on the lilac wash and on banners: "1 of 4", Skip, WOMEN / MEN, the offline banner. Dark: #FFFCE3. */
  textOnWash: '#FFFFFF',
  /** The stronger divider, such as the one in the filters row. Dark: #3A302A. */
  dividerStrong: 'rgba(17, 17, 17, 0.2)',
  /** The offline banner's and the coins pill's fill. Dark: #241D19. */
  banner: '#143A5E',
  /** The coins pill's border; dark only (the offline banner has none, deck.md S-19). Dark: #3A302A. */
  bannerBorder: 'transparent',
  /** The filter pills' border, which only shows in dark. Dark: #2E2622. */
  pillBorder: 'transparent',
  /** Rust borders and fills: a field error's border, the warning icon, the destructive button. Dark: #E8875A. */
  dangerStrong: '#A63A0A',
  /** The warning circle behind the delete icon (S-43). Dark: rgba(232, 135, 90, 0.16). */
  dangerSoft: '#FDECE6',
  /** The coin count on the coins pill. Dark: #F6C752 (the same in both themes). */
  coinText: '#F6C752',
  /** The coin. Dark: #C98A12 (the same in both themes). */
  coin: '#C98A12',
  /** A viewer's role pill's text. Dark (proposal, decision D1): #FAB62A. */
  viewerText: '#7A451E',
  /** The loading deck's card. Dark (proposal, decision D1): #1A1512. */
  skeletonCard: '#F4F4F6',
  /** The loading deck's grey blocks. Dark (proposal, decision D1): #241D19. */
  skeletonBlock: '#E6E6EA',

  /** The Shipped pill's fill. Dark: #241D19. */
  shippedSoft: '#E8F1FA',
  /** Borders of unselected chips; the empty rating star. Dark: #4A3F37. */
  chipBorder: '#D1D1D6',
  /** The dim layer behind a bottom sheet. Dark: rgba(0, 0, 0, 0.6). */
  scrim: 'rgba(0, 0, 0, 0.45)',
  /** A toast's fill. Dark (proposal, decision D1): rgba(58, 48, 42, 0.96). */
  toast: 'rgba(17, 17, 17, 0.86)',
  /** Round controls over photos: Remove, the checkbox in a closet. Dark: rgba(23, 18, 14, 0.88). */
  photoControl: 'rgba(255, 255, 255, 0.92)',
  /** The filter pills and filter button in the top bar. Dark: #1A1512. */
  filterPill: 'rgba(255, 255, 255, 0.86)',
  /** The "swipe up to add to bag" hint pill on a card's photo. The same in both themes. */
  hintPill: 'rgba(255, 255, 255, 0.2)',
  /** The grey cover over a sold-out bag piece. Dark: rgba(14, 11, 9, 0.62). */
  soldOutCover: 'rgba(245, 245, 247, 0.7)',
  /** Ink that stays ink in dark: the card's share and info icons, the gold button's label, a picked size chip. The same in both themes. */
  inkFixed: '#111111',
  /** Avatar fills. Dark: #FAB62A. */
  avatar: '#143A5E',
  /** The dark base under a short photo (S-25, S-30). The same in both themes. */
  cardBase: '#111111',
  /** The struck MRP on a card's photo. The same in both themes. */
  onPhotoMuted: 'rgba(255, 255, 255, 0.7)',
  /** The border of a size chip on a card's photo. The same in both themes. */
  onPhotoChipBorder: 'rgba(255, 255, 255, 0.75)',
  /** The "|" in a card's rating row. The same in both themes. */
  onPhotoFaint: 'rgba(255, 255, 255, 0.55)',
  /** The border of the welcome screen's outlined button. The same in both themes. */
  outlineLightBorder: 'rgba(255, 255, 255, 0.6)',
  /** The current photo segment at the top of a card. The same in both themes. */
  segmentOn: 'rgba(17, 17, 17, 0.75)',
  /** The other photo segments at the top of a card. The same in both themes. */
  segmentOff: 'rgba(17, 17, 17, 0.16)',
  /** The swipe lesson's stamp circle. The same in both themes. */
  lessonStamp: 'rgba(255, 255, 255, 0.18)',
  /** The swipe lesson's finger circle. The same in both themes. */
  lessonFinger: 'rgba(255, 255, 255, 0.95)',
  /** The dim over the top card while it is dragged right, left or down, and the fill of the mark's ring. The same in both themes. */
  swipeDim: 'rgba(0, 0, 0, 0.3)',
  /** Ink shadows (shadowColor only; the opacity stays a style number). The same in both themes. */
  shadowInk: '#111111',
  /** Black shadows (shadowColor only; the opacity stays a style number). The same in both themes. */
  shadowBlack: '#000000',

  /** Tiles on a sheet (the coins sheet) and Help's contact card. Dark: #241D19. */
  tile: '#F5F5F7',
  /** The Coming soon chip's fill. Dark: #17120E. */
  soonChip: '#E7EFF6',
  /** The Coming soon chip's text. Dark: #FAB62A. */
  soonChipText: '#143A5E',
  /** The mark drawn on the coin. Dark: #7A451E (the same in both themes). */
  coinMark: '#7A451E',
  /** The swipe lesson's arrow icons. Dark: #FAB62A. */
  lessonArrow: '#111111',
  /** The text on the blocked checkout bar. Dark: #B5AA9C. */
  blockedText: '#4A4A50',
  /** A toast's text. Dark (proposal, decision D1): #FFFCE3. */
  toastText: '#FFFFFF',
  /** The size guide's drawing box (S-13). Dark: #241D19. */
  guideBox: '#FFFFFF',
  /** The Viewer pill's fill. Dark (proposal, decision D1): #241D19. */
  viewerPill: '#FFF4CC',
} as const;

export type ColorToken = keyof typeof lightColors;
export type ThemeColors = { readonly [K in ColorToken]: string };
export type ColorScheme = 'light' | 'dark';

/**
 * The dark palette: the same keys in the same order as lightColors (`satisfies` fails tsc on a missing or an extra
 * key). The comment on each line names the dark.md pair (light > dark) or the rule a proposal follows.
 */
export const darkColors = {
  brand: '#FAB62A', // conflicts 4 and 6: #143A5E fill and stroke > #FAB62A
  brandSoft: '#241D19', // conflict 11: #E7EFF6 > #241D19
  accent: '#FAB62A', // unchanged
  goldSolid: '#F6C752', // unchanged
  background: '#0E0B09', // conflict 1: page backgrounds > #0E0B09 (Ink)
  surfaceSoft: '#0E0B09', // conflict 10: #F5F5F7 page background > #0E0B09
  surface: '#241D19', // #F2F2F4 > #241D19
  border: '#2E2622', // #EFEFF2 > #2E2622
  sheetHandle: '#4A3F37', // #D1D1D6 > #4A3F37
  cardPlaceholder: '#241D19', // no pair: proposal, decision D1
  cardBack: '#1A1512', // conflict 1: cards > #1A1512 (deck.md S-12)
  tabBorder: '#2E2622', // #EFEFF2 > #2E2622 (tab bar line)
  borderControl: '#4A3F37', // #C7C7CC stroke > #4A3F37
  borderButton: '#4A3F37', // #C7C7CC stroke > #4A3F37
  textPrimary: '#FFFCE3', // conflict 7: #111111 > #FFFCE3 (Paper)
  textSecondary: '#D9CFC2', // conflict 12: #4A4A50 > #D9CFC2
  textTertiary: '#B5AA9C', // #6B6B72 > #B5AA9C
  placeholder: '#9A8E80', // #8A8A90 > #9A8E80
  discountText: '#FAB62A', // % off is amber in both designs
  textOnBrand: '#17120E', // conflicts 2 and 3: #FFFFFF on navy > #17120E on amber
  soldOut: '#E8605A', // conflict 14 (verifier): #C2413B > #E8605A
  soldOutText: '#FF9A94', // conflict 14: #C2413B text > #FF9A94
  soldOutSoft: '#241D19', // no pair: dark pill fills are #241D19 (S-35, S-26), decision D1
  shippedText: '#9CC3E6', // #2F6EA5 > #9CC3E6
  returnSoft: '#241D19', // no pair: dark pill fills are #241D19 (S-35), decision D1
  returnText: '#FFB08A', // no pair: the dark-only rust text, decision D1
  viewerSoft: 'rgba(250, 182, 42, 0.16)', // #FFF4CC > #FAB62A at 16% (S-15 coin halo)
  blockedFill: '#241D19', // #E5E5EA > #241D19
  danger: '#FFB08A', // conflict 13: #A63A0A text > #FFB08A
  success: '#81C784', // no design: proposal, decision D1
  backgroundInverse: '#000000', // unchanged (Welcome S-01, photo viewer)

  card: '#1A1512', // conflict 1: sheets, cards, fields, chips > #1A1512 (Card)
  tabBar: '#17120E', // conflicts 1 and 3: tab bar and bag-count ring > #17120E
  tabIcon: '#FFFCE3', // conflict 9: #111111 icon strokes > #FFFCE3
  tabIconActive: '#FAB62A', // conflict 4: the selected tab icon is amber
  textBrand: '#FFFCE3', // conflict 5: #143A5E text > #FFFCE3
  badgeText: '#143A5E', // conflict 5: the bag count on amber stays #143A5E
  textOnPhoto: '#FFFFFF', // conflict 2: text on photos unchanged
  textOnWash: '#FFFCE3', // conflict 2: text on the wash and banners > #FFFCE3
  dividerStrong: '#3A302A', // #111111 at 20% > #3A302A
  banner: '#241D19', // conflict 4: coins pill and offline banner > #241D19
  bannerBorder: '#3A302A', // conflict 15: the coins pill's border, dark only
  pillBorder: '#2E2622', // conflict 15: the filter pills' border, dark only
  dangerStrong: '#E8875A', // conflict 13: #A63A0A fill and stroke > #E8875A
  dangerSoft: 'rgba(232, 135, 90, 0.16)', // #FDECE6 > #E8875A at 16% (S-43 warning circle)
  coinText: '#F6C752', // unchanged
  coin: '#C98A12', // unchanged
  viewerText: '#FAB62A', // no board pair: dark.md's viewerText, decision D1
  skeletonCard: '#1A1512', // no board: dark.md NEW TOKENS, decision D1
  skeletonBlock: '#241D19', // no board: dark.md NEW TOKENS, decision D1

  shippedSoft: '#241D19', // #E8F1FA > #241D19
  chipBorder: '#4A3F37', // #D1D1D6 strokes > #4A3F37 (chips, the empty star)
  scrim: 'rgba(0, 0, 0, 0.6)', // #000000 at 45% > #000000 at 60%
  toast: 'rgba(58, 48, 42, 0.96)', // no pair: proposal, decision D1
  photoControl: 'rgba(23, 18, 14, 0.88)', // #FFFFFF at 92% > #17120E at 88% (S-24)
  filterPill: '#1A1512', // #FFFFFF at 86% > #1A1512
  hintPill: 'rgba(255, 255, 255, 0.2)', // unchanged: overlays on photos
  soldOutCover: 'rgba(14, 11, 9, 0.62)', // conflict 10: #F5F5F7 at 70% > #0E0B09 at 62%
  inkFixed: '#111111', // conflict 7 exceptions and the verifier's fixed ink
  avatar: '#FAB62A', // conflict 4: avatars > #FAB62A
  cardBase: '#111111', // conflict 8: card base under a photo unchanged
  onPhotoMuted: 'rgba(255, 255, 255, 0.7)', // unchanged: overlays on photos
  onPhotoChipBorder: 'rgba(255, 255, 255, 0.75)', // unchanged: overlays on photos
  onPhotoFaint: 'rgba(255, 255, 255, 0.55)', // unchanged: overlays on photos
  outlineLightBorder: 'rgba(255, 255, 255, 0.6)', // unchanged: Welcome S-01 is kept
  segmentOn: 'rgba(17, 17, 17, 0.75)', // unchanged: the card front (deck.md S-10)
  segmentOff: 'rgba(17, 17, 17, 0.16)', // unchanged: the card front
  lessonStamp: 'rgba(255, 255, 255, 0.18)', // unchanged: the lesson card's overlays
  lessonFinger: 'rgba(255, 255, 255, 0.95)', // unchanged: the lesson card's overlays
  swipeDim: 'rgba(0, 0, 0, 0.3)', // unchanged: an overlay on the card's photo
  shadowInk: '#111111', // unchanged: shadow colours
  shadowBlack: '#000000', // unchanged: shadow colours

  tile: '#241D19', // conflict 10: #F5F5F7 tiles on a sheet > #241D19 (S-15)
  soonChip: '#17120E', // conflict 11: Coming soon chip > #17120E (S-15)
  soonChipText: '#FAB62A', // conflict 5: COMING SOON > #FAB62A (S-15)
  coinMark: '#7A451E', // unchanged: the coin drawing
  lessonArrow: '#FAB62A', // conflict 9: lesson arrows > #FAB62A (start.md S-02)
  blockedText: '#B5AA9C', // conflict 12: #4A4A50 on the blocked bar > #B5AA9C
  toastText: '#FFFCE3', // dark.md NEW TOKENS: paper text on the toast, decision D1
  guideBox: '#241D19', // conflict 1: size-guide drawing > #241D19 (deck.md S-13)
  viewerPill: '#241D19', // dark pill fills are #241D19 (S-35, S-26), decision D1
} as const satisfies ThemeColors;

export const palettes: Readonly<Record<ColorScheme, ThemeColors>> = { light: lightColors, dark: darkColors };
