export const fonts = ["inter", "manrope", "system"] as const;

export type FontName = (typeof fonts)[number];
