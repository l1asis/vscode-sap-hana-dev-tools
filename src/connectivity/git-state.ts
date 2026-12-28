/** Which commit the database was brought to last, as far as this workspace knows (`docs/specs/connectivity/git-changes.md` §2.1). */
import type { HeadMove } from './git';

export interface SeenState {
  /** The commit whose files the user dealt with last. */
  readonly base: string;
  /** The last seen `HEAD`. */
  readonly head: string;
}

export interface Move {
  readonly state: SeenState;
  /** Files came with it that the user did not write just now: a switch, a pull, a reset and the like. */
  readonly isForeign: boolean;
}

const OWN_COMMIT = /^commit(?: \((?:initial|amend)\))?:/;

/** Whether only commits of the user led from one commit to the last of `moves`, which has the newest first. */
function isOwnWork(from: string, moves: readonly HeadMove[]): boolean {
  const start = moves.findIndex(({ commit }, i) => i > 0 && commit === from);
  return start > 0 && moves.slice(0, start).every(({ subject }) => OWN_COMMIT.test(subject));
}

/** What becomes of the state when `HEAD` is at `head`. */
export function moveTo(head: string, seen: SeenState | undefined, moves: readonly HeadMove[]): Move {
  if (!seen || head === seen.base) return { state: { base: head, head }, isForeign: false };
  if (head === seen.head) return { state: seen, isForeign: false };
  const isOwn = isOwnWork(seen.head, moves);
  return { state: { base: isOwn && seen.base === seen.head ? head : seen.base, head }, isForeign: !isOwn };
}
