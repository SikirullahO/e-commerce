/** Names for the preset colours sellers pick from; others show their code. */
const COLOR_NAMES: Record<string, string> = {
  "#ff0000": "Red",
  "#00ff00": "Green",
  "#0000ff": "Blue",
  "#ffff00": "Yellow",
  "#00ffff": "Cyan",
  "#ff00ff": "Magenta",
  "#000000": "Black",
  "#ffffff": "White",
};

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export const colorName = (value: string): string =>
  COLOR_NAMES[value.toLowerCase()] ?? value;

/** Only hex values are used as CSS, so stored text can never inject styles. */
export const swatchColor = (value: string): string | undefined =>
  HEX_COLOR.test(value) ? value : undefined;
