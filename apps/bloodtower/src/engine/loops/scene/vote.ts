import { eventRng } from "@dark-tower/rng";
import type { PackPlainScene } from "../../../protocols/pack-v2/scenes.ts";
import { type PlainScene, type SceneOption, sceneFromPack } from "./scene.ts";

/*
 * C5 / 03 (DEC-663, DEC-664, Q-C5-03): the last choice. The Tower's end hook plays a plain scene;
 * each present hero votes for one of its options. A tie asks for one re-vote; a second tie goes to
 * the seeded draw (DEC-011). The option that wins sets its flags, which pick the win line.
 */

export const LAST_CHOICE_ACTION = "last-choice";

/** The pack's plain scene by this id fills the Tower's end hook (DEC-664). */
export const TOWER_END_SCENE_ID = "tower-end";

export type VoteState = {
  /** The heroes who each cast one vote. */
  voters: string[];
  /** The scene's option ids, in the scene's order. */
  options: string[];
  /** 2 is the one re-vote a tie gets. */
  round: 1 | 2;
  /** Hero id → option id, this round. */
  votes: Record<string, string>;
};

/** What one vote did. `drawn`: the seeded draw broke a second tie. */
export type VoteStep =
  | { kind: "open"; vote: VoteState }
  | { kind: "revote"; vote: VoteState }
  | { kind: "decided"; optionId: string; drawn: boolean };

export const openVote = (voters: readonly string[], options: readonly string[]): VoteState => {
  if (voters.length === 0) throw new Error("The last choice has nobody to vote on it.");
  return { voters: [...voters], options: [...options], round: 1, votes: {} };
};

/** The options with the most votes, in the scene's order. */
const leaders = (vote: VoteState): string[] => {
  const picks = Object.values(vote.votes);
  const counts = vote.options.map((id) => picks.filter((pick) => pick === id).length);
  const most = Math.max(...counts);
  return vote.options.filter((_, at) => counts[at] === most);
};

/** One hero's vote. Null when it does not fit: no vote, a second vote or an unknown option. */
export const castVote = (
  vote: VoteState,
  heroId: string,
  optionId: string,
  seed: string,
): VoteStep | null => {
  if (!vote.voters.includes(heroId) || vote.votes[heroId] !== undefined) return null;
  if (!vote.options.includes(optionId)) return null;
  const next: VoteState = { ...vote, votes: { ...vote.votes, [heroId]: optionId } };
  if (next.voters.some((id) => next.votes[id] === undefined)) return { kind: "open", vote: next };
  const top = leaders(next);
  const [winner] = top;
  if (winner !== undefined && top.length === 1) {
    return { kind: "decided", optionId: winner, drawn: false };
  }
  if (next.round === 1) return { kind: "revote", vote: { ...next, round: 2, votes: {} } };
  return { kind: "decided", optionId: eventRng(`${seed}:last-choice`, 0).pick(top), drawn: true };
};

/** The pack's end scene, or null when it has none. An option that does more than set flags throws. */
export const towerEndSceneFrom = (scenes: readonly PackPlainScene[]): PlainScene | null => {
  const found = scenes.find((scene) => scene.id === TOWER_END_SCENE_ID);
  if (!found) return null;
  const scene = sceneFromPack(found);
  const plain = (option: SceneOption) =>
    !option.cost &&
    !option.needsItem &&
    !option.battle &&
    option.effects.every((effect) => effect.kind === "flag");
  const other = scene.options.find((option) => !plain(option));
  if (other) {
    throw new Error(`Scene ${scene.id} option ${other.id}: the last choice only sets flags.`);
  }
  return scene;
};

type Holdings = Readonly<Record<string, string | null | undefined>>;

const promptOf = (vote: VoteState, heroId: string, optionId: string): string =>
  `vote--${vote.round}--${heroId}--${optionId}`;

const VOTE_FOR = "votefor";

const stillToVote = (vote: VoteState): string[] =>
  vote.voters.filter((heroId) => vote.votes[heroId] === undefined);

/** One press per option for a hero's own vote. */
export const votePromptsOf = (vote: VoteState, heroId: string): string[] =>
  vote.options.map((optionId) => promptOf(vote, heroId, optionId));

/**
 * DEC-954, as Pick for (DEC-928): the iPads of the voting group that may vote for `heroId`, every
 * one but the one holding that hero. Empty when no other iPad holds a voter (a solo hero, or a
 * party on one iPad): the Story board, which takes no input, then shows it.
 */
export const voteForDevices = (vote: VoteState, heroId: string, holdings: Holdings): string[] => {
  const own = holdings[heroId];
  const devices = vote.voters.flatMap((id) => {
    const device = holdings[id];
    return device && device !== own ? [device] : [];
  });
  return [...new Set(devices)];
};

/**
 * DEC-954 (Bob, 2026-12-08: the presser chooses): both options for each hero still to vote that
 * another iPad can vote for. Offered only once the seat has been silent long enough.
 */
export const voteForPromptsOf = (vote: VoteState, heroId: string, holdings: Holdings): string[] =>
  voteForDevices(vote, heroId, holdings).length === 0
    ? []
    : vote.options.map((optionId) => `${VOTE_FOR}--${vote.round}--${heroId}--${optionId}`);

/** One press per option for each hero still to vote, then the "Vote for" presses of a silent step. */
export const lastChoicePrompts = (
  vote: VoteState,
  silent = false,
  holdings: Holdings = {},
): string[] => [
  ...stillToVote(vote).flatMap((heroId) => votePromptsOf(vote, heroId)),
  ...(silent
    ? stillToVote(vote).flatMap((heroId) => voteForPromptsOf(vote, heroId, holdings))
    : []),
];

const partsOf = (promptId: string): { verb: string; heroId: string; optionId: string } => {
  const [verb, , heroId, optionId] = promptId.split("--");
  if (!verb || !heroId || !optionId) throw new Error(`${promptId} is not a last-choice prompt.`);
  return { verb, heroId, optionId };
};

/**
 * The iPad that casts this vote: the one holding the hero. Null when nobody holds them, and on a
 * "Vote for", which any other iPad of the group may press.
 */
export const lastChoiceDevice = (promptId: string, holdings: Holdings): string | null => {
  const { verb, heroId } = partsOf(promptId);
  return verb === VOTE_FOR ? null : (holdings[heroId] ?? null);
};

/** The option's words, named for the hero when one iPad votes for more than one. */
export const lastChoiceLabel = (
  scene: PlainScene,
  promptId: string,
  holdings: Holdings,
  nameOf: (heroId: string) => string,
): string => {
  const { verb, heroId, optionId } = partsOf(promptId);
  const option = scene.options.find((row) => row.id === optionId);
  if (!option) throw new Error(`Scene ${scene.id} has no option ${optionId}.`);
  // A "Vote for" button stands under its hero's own heading.
  if (verb === VOTE_FOR) return option.label;
  const device = holdings[heroId];
  const shared = device != null && Object.values(holdings).filter((d) => d === device).length > 1;
  return shared ? `${nameOf(heroId)}: ${option.label}` : option.label;
};

/**
 * One press: a hero's offered vote from the iPad that holds them, or a "Vote for" from another iPad
 * of the group once the step is `silent`. The first vote for a hero stands. Null when refused.
 */
export const pressLastChoice = (
  vote: VoteState,
  promptId: string,
  deviceId: string | undefined,
  holdings: Holdings,
  seed: string,
  silent = false,
): VoteStep | null => {
  if (!lastChoicePrompts(vote, silent, holdings).includes(promptId)) return null;
  const { verb, heroId, optionId } = partsOf(promptId);
  if (!deviceId) return null;
  const allowed =
    verb === VOTE_FOR
      ? voteForDevices(vote, heroId, holdings).includes(deviceId)
      : holdings[heroId] === deviceId;
  return allowed ? castVote(vote, heroId, optionId, seed) : null;
};

/** Writes what a vote step did: the re-vote or the draw in the log, and the winner's flags. */
export const recordVoteStep = (
  into: { flags: string[]; log: string[] },
  scene: PlainScene,
  step: VoteStep,
): void => {
  if (step.kind === "open") return;
  if (step.kind === "revote") {
    into.log.push("last-choice:revote");
    return;
  }
  if (step.drawn) into.log.push("last-choice:drawn");
  const option = scene.options.find((row) => row.id === step.optionId);
  if (!option) throw new Error(`Scene ${scene.id} has no option ${step.optionId}.`);
  for (const effect of option.effects) {
    if (effect.kind !== "flag") continue;
    if (!into.flags.includes(effect.flag)) into.flags.push(effect.flag);
    into.log.push(`flag:${effect.flag}`);
  }
};
