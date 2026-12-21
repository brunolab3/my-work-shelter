// A finished task's reward toast (the server's `reward`): the economy is the game's, so it names the dweller the game
// draws in that room, or the room itself when it has none. Plain hides the group (web/src/plain/main.tsx)
import { t, roomNameIs } from '@shared/language';

interface State { rooms?: { id: string; type: string; name: string }[]; dwellers?: { name: string; roomId?: string | null }[] }

export function rewardText(m: { roomId: string; scrap: number; piece?: { name: string; rarity: string } }, state: State | null): string {
  const room = state?.rooms?.find(r => r.id === m.roomId);
  const who = state?.dwellers?.find(h => h.roomId === m.roomId)?.name ?? (room ? roomNameIs(room) : m.roomId);
  return m.piece ? t('windows.taskRewardPiece', { who, n: m.scrap, piece: m.piece.name, rarity: m.piece.rarity }) : t('windows.taskReward', { who, n: m.scrap });
}
