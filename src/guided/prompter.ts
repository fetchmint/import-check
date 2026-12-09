import confirm from '@inquirer/confirm';
import input from '@inquirer/input';
import search from '@inquirer/search';
import select from '@inquirer/select';
import type { Lang } from '../core/messages.js';
import { norm } from '../core/values.js';
import { say } from './texts.js';

/** `short` is what the answer line shows once picked (default: the name). */
export type Choice<T> = { name: string; value: T; description?: string; short?: string };

/** The questions guided mode asks. The real one uses @inquirer; tests pass a scripted one. */
export type Prompter = {
  select<T>(q: { message: string; choices: Array<Choice<T>>; default?: T }): Promise<T>;
  /** A list you can type in to filter. The first choice is highlighted. */
  search<T>(q: { message: string; choices: Array<Choice<T>> }): Promise<T>;
  input(q: { message: string; default?: string; validate?: (s: string) => true | string }): Promise<string>;
  /** A yes/no question; the hint and answer words follow `lang` ("J/n" in Dutch, "O/n" in French). y and n always work. */
  confirm(q: { message: string; default?: boolean; lang?: Lang }): Promise<boolean>;
};

/** Choices whose name contains every typed word, ignoring case, accents and punctuation. */
export function filterChoices<T>(choices: Array<Choice<T>>, term: string | undefined): Array<Choice<T>> {
  const words = (term ?? '').split(/\s+/).map(norm).filter(Boolean);
  if (!words.length) return choices;
  return choices.filter((c) => {
    const name = norm(c.name);
    return words.every((w) => name.includes(w));
  });
}

const PAGE = 12;

export const inquirerPrompter: Prompter = {
  select: <T>(q: { message: string; choices: Array<Choice<T>>; default?: T }) => select<T>({ ...q, pageSize: PAGE, loop: false }),
  search: <T>(q: { message: string; choices: Array<Choice<T>> }) =>
    search<T>({ message: q.message, pageSize: PAGE, source: (term) => filterChoices(q.choices, term) }),
  input: (q) => input(q),
  confirm: ({ lang = 'en', ...q }) =>
    confirm({
      ...q,
      theme: { keywords: { yes: say('yes', lang), no: say('no', lang), error: (k: { yes: string; no: string }) => say('yesOrNo', lang, k) } },
    }),
};

const CI_VARS = ['CI', 'CONTINUOUS_INTEGRATION', 'BUILD_NUMBER', 'RUN_ID', 'TF_BUILD', 'GITHUB_ACTIONS', 'GITLAB_CI', 'JENKINS_URL', 'BUILDKITE', 'CIRCLECI', 'TEAMCITY_VERSION'];

export function isCi(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_VARS.some((v) => env[v] !== undefined && env[v] !== '' && env[v] !== 'false' && env[v] !== '0');
}

/** Ask questions only when a person is at the keyboard: both ends are a terminal, no --json, not in CI. */
export function canPrompt(json: boolean, io: { stdin: { isTTY?: boolean }; stdout: { isTTY?: boolean } } = process, env = process.env): boolean {
  return Boolean(io.stdin.isTTY) && Boolean(io.stdout.isTTY) && !json && !isCi(env);
}
