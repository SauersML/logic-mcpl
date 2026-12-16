/**
 * The kinds of event we send, and how we suggest a host treats them. The host
 * decides: a suggestion counts only once its agent or operator accepts it.
 */
import type { TagDescriptor, TagOntology, TreatmentRule } from '@animalabs/mcpl-core';

const TAGS = {
  'logic:take': { desc: 'A recording stopped: which track, which bars, how long.' },
  'logic:bounce': { desc: 'A bounce finished: which file, how long.' },
  'logic:stopped': { desc: 'You had started playback, and it was stopped, but not by you.' },
  'logic:trouble': { desc: 'Logic quit, stopped answering, or is back.' },
  'logic:project': { desc: 'A project was opened or switched. What you knew of the last one no longer holds.' },
  'logic:edit': { desc: 'The person changed something: a fader, a pan, a name, the tempo. One event for a run of changes.' },
  'logic:clip': { desc: 'The person played, and the output went over full scale: how far, and what was played.' },
  'logic:select': { desc: 'The person selected a track.' },
  'logic:transport': { desc: 'Playback stopped, or a recording started.' },
} satisfies Record<string, TagDescriptor>;

export type LogicTag = keyof typeof TAGS;

/** The specification's name and `rationale` (16.4, 16.5), which mcpl-core 0.4.0 on npm doesn't type yet. */
type Suggesting = TagOntology & { suggestedTreatment: (TreatmentRule & { rationale: string })[] };

/** First match wins, so a take that clipped is treated as a take. */
export const ontology: Suggesting = {
  tags: TAGS,
  suggestedTreatment: [
    {
      tagsAny: ['logic:trouble'],
      behavior: 'immediate',
      rationale: 'Until Logic answers again your tools cannot work, and a person may be waiting on you. Sent once per outage.',
    },
    {
      tagsAny: ['logic:take', 'logic:bounce'],
      behavior: 'immediate',
      rationale: 'The moment an assistant engineer is needed. Without this, takes and bounces wait unread until something else wakes you.',
    },
    {
      tagsAny: ['logic:stopped'],
      behavior: 'immediate',
      rationale: 'You let someone listen, and they have heard enough: it is your turn. Without this you wait for an answer that has already come.',
    },
    {
      tagsAny: ['logic:project'],
      behavior: 'immediate',
      rationale: 'Rare, and everything you knew about the last project is out of date. Decline it if you only work when asked.',
    },
    {
      tagsAny: ['logic:edit', 'logic:clip', 'logic:select', 'logic:transport'],
      behavior: 'mute',
      rationale: 'Good to know at your next turn, not worth a turn of its own. Without this, a person who is mixing wakes you all evening.',
    },
  ],
};
