// Links into Settings from elsewhere in the app.
import { navigate } from "../router";

export type SettingFocus = "evening";
let pendingSettingFocus: SettingFocus | null = null;

/** Opens Settings with the evening prompt's row focused (once). */
export function openEveningSetting(): void {
  pendingSettingFocus = "evening";
  navigate("settings");
}
/** The row Settings should focus, once; then null. */
export function takeSettingFocus(): SettingFocus | null {
  const focus = pendingSettingFocus;
  pendingSettingFocus = null;
  return focus;
}
