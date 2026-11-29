/**
 * Deterministic data seed for marketing screenshots.
 *
 * Runs ONCE at app-module load (from App.tsx) only when the app was bundled
 * with `EXPO_PUBLIC_SCREENSHOT=1`. It must run before the React tree's
 * synchronous MMKV reads (HungerContext / GoalContext lazy useState), which is
 * why App.tsx calls it at module scope alongside initSentry()/markInstallDate().
 *
 * Unlike `generateMockEntries()` (random — can land on an ugly empty/under/over
 * state), this builds a fixed, curated dataset tuned to look good on every
 * screen: today's total sits inside the goal band (gauge "onTarget"), the last
 * 10 days are full and varied, and several days carry focus-issue flags.
 *
 * It also suppresses the onboarding tour and forces light mode (the Report
 * goal-band fill only renders in light mode).
 */
import { HungerEntry, Intensity } from '../models/hunger-entry.model';
import { clearEntries, addEntries, clearDraft } from '../services/hunger.service';
import { setGoal } from '../services/goal.service';
import { markSeen } from '../services/walkthrough.service';
import { WALKTHROUGH_STEPS } from '../walkthrough/steps';
import { setStoredThemeMode } from '../context/ThemeContext';

type SeedEntry = Omit<HungerEntry, 'id'>;

/** ISO timestamp for `dayOffset` days ago at the given local time. */
function at(dayOffset: number, hour: number, minute: number): string {
  const d = new Date();
  d.setDate(d.getDate() - dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function entry(
  dayOffset: number,
  hour: number,
  minute: number,
  durationMinutes: number,
  intensity: Intensity,
  concentrationProblems = false
): SeedEntry {
  return { startTime: at(dayOffset, hour, minute), durationMinutes, intensity, concentrationProblems };
}

/**
 * Curated last-10-days dataset. Daily totals (minutes) are chosen against the
 * default 60–120 goal band so most days read "onTarget", with a couple under /
 * over for chart variety, mixed intensities, and focus flags on several days.
 */
const CURATED: SeedEntry[] = [
  // Today — total 90 min → gauge "onTarget", mixed intensities, one focus flag.
  entry(0, 8, 30, 35, 'medium', true),
  entry(0, 12, 15, 25, 'low'),
  entry(0, 18, 40, 30, 'medium'),

  // -1 → 80 (onTarget), focus
  entry(1, 9, 0, 30, 'low', true),
  entry(1, 15, 30, 50, 'medium'),
  // -2 → 70 (onTarget)
  entry(2, 13, 10, 70, 'medium'),
  // -3 → 105 (onTarget), focus
  entry(3, 8, 45, 65, 'high', true),
  entry(3, 17, 20, 40, 'low'),
  // -4 → 115 (onTarget), focus
  entry(4, 10, 5, 55, 'medium'),
  entry(4, 19, 0, 60, 'medium', true),
  // -5 → 45 (under — variety)
  entry(5, 12, 40, 45, 'low'),
  // -6 → 135 (over — variety), focus
  entry(6, 9, 30, 80, 'high', true),
  entry(6, 16, 15, 55, 'medium'),
  // -7 → 95 (onTarget)
  entry(7, 11, 0, 60, 'medium'),
  entry(7, 18, 30, 35, 'low'),
  // -8 → 70 (onTarget), focus
  entry(8, 10, 20, 70, 'high', true),
  // -9 → 80 (onTarget)
  entry(9, 8, 15, 50, 'medium'),
  entry(9, 14, 45, 30, 'low'),
];

export function seedScreenshotData(): void {
  try {
    clearEntries();
    clearDraft();
    setGoal({ min: 60, max: 120 });
    addEntries(CURATED);
    markSeen(WALKTHROUGH_STEPS.map((s) => s.id));
    // Force light mode so the Report goal-band fill is visible (written via the
    // ThemeContext instance so ThemeProvider's lazy read sees it).
    setStoredThemeMode('light');
    // eslint-disable-next-line no-console
    console.log('[screenshotSeed] seeded', CURATED.length, 'entries');
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[screenshotSeed] failed', err);
  }
}
