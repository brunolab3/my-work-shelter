// Remote Control in place (server/sessions.ts phone()): the conversation stays in the game and is also followed and
// answered from the Claude app or claude.ai/code. Its switch lives in the capabilities menu (CapsPicker in composer.tsx)
import type { SessionSummary } from '@shared/protocol';
import { client, addNotice } from '../../net/client';
import { SFX } from '../../ui-core/audio';

export function togglePhone(s: SessionSummary, on = !s.phone) {
  SFX.toggle();
  client.ask({ t: 'phone', sessionId: s.id, on }).catch(e => { SFX.error(); addNotice('warning', (e as Error).message); });
}
