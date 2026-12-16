import type { Listening } from '../events.js';
import { LEVELS } from '../news.js';
import type { NewsStand } from '../news.js';
import type { Tool } from '../server.js';

const HEARS: Record<Listening, string> = {
  quiet: 'only when a take or a bounce ends, or when something is wrong with Logic',
  companion: "that, and what the person changes (gathered, a few lines at a time), when a take begins, when someone stops what you play, and when another project opens",
  busy: 'all that, and which track is selected and each time playback stops',
};

export function listenTool(news: NewsStand, canPush: () => boolean): Tool {
  return {
    name: 'logic_listen',
    description: 'How much of what happens in Logic is sent to you as events. Turn it down when the person wants to be left alone. '
      + 'Whatever is not sent waits for you in logic_session.\n'
      + LEVELS.map((level) => `${level}: ${HEARS[level]}.`).join('\n'),
    effect: 'reads', // it changes nothing in Logic
    args: { level: { enum: [...LEVELS], description: 'Leave it out to see how it is set' } },
    run({ level }: { level?: Listening }) {
      if (level) news.listening = level;
      return canPush()
        ? `Listening: ${news.listening}. You get events ${HEARS[news.listening].replace(/^only /, '')}.`
        : `Set to ${news.listening}, but your client takes no events. Look with logic_session: it says what has happened since your last look.`;
    },
  };
}
