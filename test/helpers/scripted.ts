import type { Choice, Prompter } from '../../src/guided/prompter.js';

export type Question = { kind: 'select' | 'search' | 'input' | 'confirm'; message: string; choices: Array<Choice<unknown>>; default?: unknown; lang?: string };
type Answer = (q: Question & { validate?: (s: string) => true | string }) => unknown;

/** A Prompter that answers from a script: each step checks the question and returns an answer. */
export function scripted(steps: Array<[RegExp, Answer]>): Prompter & { asked: Question[]; left: () => number } {
  const asked: Question[] = [];
  const next = (q: Question & { validate?: (s: string) => true | string }): unknown => {
    asked.push(q);
    const step = steps.shift();
    if (!step) throw new Error(`Unexpected question: ${q.message}`);
    if (!step[0].test(q.message)) throw new Error(`Expected a question matching ${String(step[0])}, got: ${q.message}`);
    return step[1](q);
  };
  return {
    asked,
    left: () => steps.length,
    select: async (q) => next({ kind: 'select', ...q }) as never,
    search: async (q) => next({ kind: 'search', ...q }) as never,
    input: async (q) => next({ kind: 'input', choices: [], ...q }) as never,
    confirm: async (q) => next({ kind: 'confirm', choices: [], ...q }) as never,
  };
}

/** Pick the choice whose name contains the text (it must exist). */
export const pick =
  (text: string): Answer =>
  (q) => {
    const c = q.choices.find((x) => x.name.includes(text));
    if (!c) throw new Error(`No choice "${text}" in: ${q.choices.map((x) => x.name).join(' | ')}`);
    return c.value;
  };

/** Accept what the prompt offers: the default, else the first choice. */
export const accept: Answer = (q) => (q.default !== undefined ? q.default : q.choices[0].value);
export const yes: Answer = () => true;
export const no: Answer = () => false;
/** Type text into an input; the prompt's validation must accept it. */
export const type =
  (text: string): Answer =>
  (q) => {
    const ok = q.validate?.(text) ?? true;
    if (ok !== true) throw new Error(`Input "${text}" rejected: ${ok}`);
    return text;
  };

/** A Prompter that fails on any question: for runs that must never prompt. */
export const silent = scripted([]);
