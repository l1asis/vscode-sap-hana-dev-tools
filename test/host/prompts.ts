/** Answers the prompts of VS Code in place of the user. */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';

/**
 * What the test answers: the text of an input box, or a part of the label of an item or button. In a list for several
 * items, `*` leaves the choice as it is. `undefined` leaves the prompt.
 */
export type Answer = string | undefined;

export interface Prompts {
  readonly messages: string[];
  /** The details of the modal messages. */
  readonly details: string[];
  /** The prompts of the input boxes. */
  readonly prompts: string[];
  /** The items of each quick pick, as `<label>|<description>`. */
  readonly picks: string[][];
}

/** Runs `run` with the answers in their order. All of them have to be used. `run` gets what was shown so far. */
export async function answering(answers: Answer[], run: (seen: Prompts) => unknown): Promise<Prompts> {
  const seen: Prompts = { messages: [], details: [], prompts: [], picks: [] };
  const next = (what: string): Answer => {
    assert.ok(answers.length > 0, `no answer for: ${what}`);
    return answers.shift();
  };
  const message = async (text: string, ...rest: unknown[]): Promise<string | undefined> => {
    seen.messages.push(text);
    seen.details.push(...rest.flatMap((r) => (typeof r === 'object' && r !== null ? (r as vscode.MessageOptions).detail ?? [] : [])));
    const buttons = rest.filter((r): r is string => typeof r === 'string');
    if (buttons.length === 0) return undefined;
    const wanted = next(text);
    if (wanted !== undefined) assert.ok(buttons.includes(wanted), `${wanted} is not one of ${buttons.join(', ')}`);
    return wanted;
  };
  const window = vscode.window as unknown as Record<string, unknown>;
  const replaced: Record<string, unknown> = {
    showQuickPick: async (items: readonly (vscode.QuickPickItem | string)[], options: vscode.QuickPickOptions) => {
      const label = (i: vscode.QuickPickItem | string): string => (typeof i === 'string' ? i : i.label);
      seen.picks.push(items.map((i) => `${label(i)}|${typeof i === 'string' ? '' : i.description ?? ''}`));
      const wanted = next(options.title ?? '');
      if (wanted === undefined) return undefined;
      if (options.canPickMany && wanted === '*') return items.filter((i) => typeof i !== 'string' && i.picked);
      const item = items.find((i) => label(i).includes(wanted));
      assert.ok(item, `${wanted} is not one of ${items.map(label).join(', ')}`);
      return options.canPickMany ? [item] : item;
    },
    showInputBox: async (options: vscode.InputBoxOptions) => {
      seen.prompts.push(options.prompt ?? '');
      const typed = next(options.prompt ?? '');
      if (typed !== undefined) assert.equal((await options.validateInput?.(typed)) ?? undefined, undefined, typed);
      return typed;
    },
    showInformationMessage: message,
    showWarningMessage: message,
    showErrorMessage: message,
  };
  const before = Object.fromEntries(Object.keys(replaced).map((key) => [key, window[key]]));
  Object.assign(window, replaced);
  try {
    await run(seen);
  } finally {
    Object.assign(window, before);
  }
  assert.deepEqual(answers, [], 'answers that nothing asked for');
  return seen;
}
