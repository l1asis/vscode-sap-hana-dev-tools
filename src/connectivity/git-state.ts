/** Which commit the database was brought to last, as far as this workspace knows (`docs/specs/connectivity/git-changes.md` §2.1). */
import type { HeadMove } from './git';

export interface SeenState {
  /** The last commit after which no file differed from the database. */
  readonly base: string;
  /** The last seen `HEAD`. */
  readonly head: string;
  /** The commit since which others changed files. It follows own commits, which need no message. */
  readonly told: string;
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

/** The state when the database has all files of a commit. */
export const inStepAt = (head: string): SeenState => ({ base: head, head, told: head });

/** What becomes of the state when `HEAD` is at `head`. */
export function moveTo(head: string, seen: SeenState | undefined, moves: readonly HeadMove[]): Move {
  if (!seen) return { state: inStepAt(head), isForeign: false };
  if (head === seen.head) return { state: seen, isForeign: false };
  if (head === seen.told) return { state: { ...seen, head }, isForeign: false };
  const isOwn = isOwnWork(seen.head, moves);
  return { state: { base: seen.base, head, told: isOwn && seen.told === seen.head ? head : seen.told }, isForeign: !isOwn };
}
