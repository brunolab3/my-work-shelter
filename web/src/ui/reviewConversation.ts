// «💬 open conversation» of a review (the Review board's row) or a page (its window's bar, Browsers.tsx): the server says
// which one (review.conversation, page.conversation) and the intercom opens it, open or to resume with its history
import type { ReviewConversation } from '@shared/reviews';
import type { HistoryElement } from '@shared/protocol';
import { t } from '@shared/language';
import { addNotice } from '../net/client';
import { SFX } from '../ui-core/audio';
import { juego } from './gameState';
import { idCopy } from './copies';
import { openConversation, resumeConversation } from './intercom/state';
import { openReviewConversationWith } from './reviewCard';

const holder = (folder: string, dwellerId?: string) => {
  const j = juego.get();
  return j.copies.find(c => c.id === idCopy(folder))?.id ?? j.dwellers.find(h => h.id === dwellerId)?.id ?? j.dwellers.find(h => h.room === 'review')?.id;
};

const leavePanel = () => { if (juego.get().panel) juego.set({ panel: null, panelData: null }); };

export function openReviewConversation(c: Promise<ReviewConversation | undefined>) {
  c.then(x => {
    const go = { open: (id: string) => openConversation(id, true), resume: (hid: string, el: HistoryElement) => resumeConversation(hid, el, true) };
    // over the Review board (a panel), the intercom needs the shelter in view
    if (openReviewConversationWith(x, { open: id => { leavePanel(); go.open(id); }, resume: (hid, el) => { leavePanel(); go.resume(hid, el); } }, holder)) SFX.click();
    else { SFX.notAllowed(); addNotice('warning', t('reviews.noConversationYet')); }
  }).catch(e => { SFX.notAllowed(); addNotice('error', String((e as Error)?.message ?? e)); });
}
