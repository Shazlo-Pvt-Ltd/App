/**
 * Semantic colour tokens, taken from the design screens ("Shazlo App Screens" canvas). Components
 * use these names, never raw hex, so the look changes only here.
 */
export const colors = {
  /** Navy: primary buttons, the selected tab, avatars. */
  brand: '#143A5E',
  /** The deeper navy of the profile avatar. */
  brandDeep: '#103C64',
  /** The pale navy of the Default pill on an address. */
  brandSoft: '#EEF2F6',
  /** Amber: active underlines, ratings, the bag badge. */
  accent: '#FAB62A',
  /** The two ends of the gold call-to-action gradient (JOIN NOW). */
  goldStart: '#EFAE34',
  goldEnd: '#FAD27A',
  /** The solid gold of the welcome screen's Start swiping. */
  goldSolid: '#F6C752',
  background: '#FFFFFF',
  /** The Still need help? card. */
  surfaceSoft: '#F5F5F7',
  /** Icon circles and soft fills. */
  surface: '#F2F2F4',
  /** Dividers and card borders. */
  border: '#ECECEF',
  /** The grab handle of a bottom sheet. */
  sheetHandle: '#D1D1D6',
  /** The swipe card's grey before its photo loads. */
  cardPlaceholder: '#EDEDF0',
  /** The back of a flipped card. */
  cardBack: '#F4F4F6',
  /** The line under a flipped card's header. */
  divider: '#E6E6EA',
  /** The tab bar's top border. */
  tabBorder: '#EFEFF2',
  /** Borders of inputs. */
  borderControl: '#AEAEB2',
  /** Borders of outlined (secondary) buttons. */
  borderButton: '#C7C7CC',
  textPrimary: '#111111',
  textSecondary: '#4A4A50',
  textTertiary: '#6B6B72',
  placeholder: '#8A8A90',
  /** A sold-out size in a list: its text and its chip's border. */
  textDisabled: '#AEAEB2',
  sizeSoldOutBorder: '#E5E5EA',
  /** "% off" on a light background (the flipped card). */
  discountText: '#B7791F',
  textOnBrand: '#FFFFFF',
  /** A piece that sold out while in the bag: its ring and its SOLD OUT badge. */
  soldOut: '#E8605A',
  /** Text and icons of the sold-out banner and line. */
  soldOutText: '#C2413B',
  /** The sold-out banner's title and body. */
  soldOutTextDeep: '#7A1F1A',
  /** The sold-out banner and the "Not included" pill. */
  soldOutSoft: '#FDECEB',
  /** Order pills (design screen "Orders"): shipped text, and returns. */
  shippedText: '#2B5E80',
  returnSoft: '#F6EDE6',
  returnText: '#7A451E',
  /** Move to closet's pill in the bag (design screen "Bag"). */
  closetPill: '#E7EFF6',
  /** A viewer's role pill (design screen "ClosetShare"). */
  viewerSoft: '#FFF4CC',
  /** Filters (design screen "Filters"): the lines under its tabs and its rows, the slider's track. */
  filterTabLine: '#E8E8EC',
  filterRowLine: '#F0F0F3',
  sliderTrack: '#E3E3E8',
  /** A store's initials circle when it has no logo (designs "Filters", "Stores"), after navy. */
  storeSand: '#E7DCC7',
  storeMist: '#DDE5EE',
  storeCream: '#F3E3B5',
  /** The colour filter's swatches (design screen "Filters"); black, white and multicolour aside. */
  swatchBlue: '#3B6FB6',
  swatchBeige: '#D9C3A0',
  swatchGrey: '#9A9AA0',
  swatchGreen: '#4F7D5A',
  swatchPink: '#E7A3B6',
  /** The checkout bar while something blocks checking out. */
  blockedFill: '#E5E5EA',
  /** Field errors and destructive links. */
  danger: '#A33A06',
  success: '#2E7D32',
  /** The dark welcome screen. */
  backgroundInverse: '#000000',
} as const;

export type ColorToken = keyof typeof colors;
