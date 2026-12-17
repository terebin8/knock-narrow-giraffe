import { DiagnosticsScreen } from "./diagnostics/DiagnosticsScreen.tsx";
import { PatternPracticeScreen } from "./diagnostics/PatternPracticeScreen.tsx";
import { PatternsScreen } from "./diagnostics/PatternsScreen.tsx";
import { PracticeScreen } from "./practice/PracticeScreen.tsx";
import { SettingsScreen } from "./settings/SettingsScreen.tsx";

export const views = {
  "practice": PracticeScreen,
  "settings": SettingsScreen,
  "diagnostics": DiagnosticsScreen,
  "patterns": PatternsScreen,
  "pattern-practice": PatternPracticeScreen,
} as const;
