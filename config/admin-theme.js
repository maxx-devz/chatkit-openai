import "server-only";
import settings from "../chatkit_backend/global-settings.json" with { type: "json" };

const primary = settings.theme.admin.primaryColor;
if (typeof primary !== "string" || !/^#[0-9a-f]{6}$/i.test(primary)) {
  throw new Error("Set theme.admin.primaryColor in global-settings.json to a six-digit hex color.");
}

// Select a readable foreground even if a future theme uses a light primary.
const channels = [1, 3, 5].map((offset) => {
  const value = parseInt(primary.slice(offset, offset + 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});
const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
const useLightText = luminance <= 0.179;

export const adminTheme = {
  "--admin-primary": primary,
  "--admin-on-primary": useLightText ? "#fff" : "#000",
  "--admin-primary-hover": "color-mix(in srgb, var(--admin-primary) 88%, " + (useLightText ? "black" : "white") + ")",
  "--admin-primary-text": luminance <= 0.14 ? "var(--admin-primary)" : "color-mix(in srgb, var(--admin-primary) 42%, black)",
  "--admin-primary-soft": "color-mix(in srgb, var(--admin-primary) 8%, white)",
  "--admin-primary-border": "color-mix(in srgb, var(--admin-primary) 32%, white)",
  "--admin-primary-deep": "color-mix(in srgb, var(--admin-primary) 57%, #081328)",
};
