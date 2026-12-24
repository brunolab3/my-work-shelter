// The capabilities menu of a conversation's status line (CapsPicker in intercom/composer.tsx): its chip's summary, the
// permission mode rows (which choice asks first), the model and effort marked, and the on/off capabilities with why one is
// held. The server applies them with `permissionMode` (sessions.mode), `model`/`effort` and `chrome`/`productionReads`/`phone`
import { PERMISSION_MODES, MODELS, EFFORTS, type SessionSummary } from '@shared/protocol';
import { chromeSwitch } from '@shared/chrome';

export interface ModeRow { value: string; text: string; hint: string; current: boolean }

// every mode, the current one marked; plan's hint says what switching mid-conversation does
export const modeRows = (current?: string): ModeRow[] =>
  PERMISSION_MODES.map(m => ({ value: m.value, text: m.text, hint: m.value === 'plan' && current !== 'plan' ? 'windows.mode.planNow' : m.hint, current: m.value === current }));

// skipping every permission asks the Overseer first
export const confirmsFirst = (mode: string, current?: string) => mode === 'bypassPermissions' && current !== mode;

// a closed conversation has no Claude Code process to tell: its settings are only shown
export const modeChangeable = (s: Pick<SessionSummary, 'state'>) => s.state !== 'closed';

// MODELS' value for what runs: an alias as chosen, or the family in a full id (claude-opus-5-5); '' when unknown
export const modelValue = (model?: string) => !model ? '' : MODELS.find(m => m.value && (model === m.value || model.includes(`-${m.value}`)))?.value ?? '';
export const effortValue = (effort?: string) => EFFORTS.some(e => e.value === effort) ? effort! : '';

/** The chip's parts, in order: model, effort (when set), mode, then each capability that is on. `text` is a text key
 *  unless `raw`; `urgent` for «No limits» */
export interface ChipPart { text: string; raw?: boolean; urgent?: boolean }
export function capsSummary(s: Pick<SessionSummary, 'model' | 'effort' | 'permissionMode' | 'chrome' | 'chromeNext' | 'productionReads' | 'phone'>): ChipPart[] {
  const m = modelValue(s.model);
  const model = m ? MODELS.find(x => x.value === m)!.text : s.model?.replace(/^claude-/, '');
  const effort = effortValue(s.effort);
  return [
    ...(model ? [{ text: model, raw: true }] : []),
    ...(effort ? [{ text: `windows.caps.effortShort.${effort}` }] : []),
    ...(s.permissionMode ? [{ text: `windows.caps.modeShort.${s.permissionMode}`, urgent: s.permissionMode === 'bypassPermissions' }] : []),
    ...(s.chromeNext !== undefined ? [{ text: s.chromeNext ? 'windows.caps.chipChromeNextOn' : 'windows.caps.chipChromeNextOff', urgent: true }] : s.chrome ? [{ text: 'windows.chrome.name' }] : []),
    ...(s.productionReads ? [{ text: 'windows.caps.chipProduction', urgent: true }] : []),
    ...(s.phone ? [{ text: '📱', raw: true }] : []),
  ];
}

/** The on/off capabilities a conversation has: on or off, the switch waiting for the turn to end (`next`, the state it
 *  will take; choosing it again cancels) and why one can't change now (`held`, a text key). Production reads only with
 *  Chrome on (and not switching) in a room with production hosts (`production`) */
export interface CapRow { key: 'chrome' | 'production' | 'phone'; on: boolean; next?: boolean; held?: string }
export function capRows(s: Pick<SessionSummary, 'roomId' | 'state' | 'chrome' | 'chromeNext' | 'productionReads' | 'phone' | 'pending'>, production = false): CapRow[] {
  const chrome = chromeSwitch(s) !== 'hidden';
  return [
    ...(chrome ? [{ key: 'chrome' as const, on: !!s.chrome, next: s.chromeNext }] : []),
    ...(chrome && s.chrome && s.chromeNext === undefined && (production || s.productionReads) ? [{ key: 'production' as const, on: !!s.productionReads }] : []),
    ...(s.state === 'closed' ? [] : [{ key: 'phone' as const, on: !!s.phone, held: s.pending?.type === 'trust' && !s.phone ? 'windows.caps.phoneTrust' : undefined }]),
  ];
}
