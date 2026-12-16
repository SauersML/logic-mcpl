import type { Listening } from '../events.js';
import { LEVELS } from '../news.js';
import type { NewsStand } from '../news.js';
import type { Tool } from '../server.js';

const TROUBLE = ", and when Logic can't be reached any more";
/** Only what is really sent: bounces belong into all three, once something reports them. */
const HEARS: Record<Listening, string> = {
  quiet: `when a take ends${TROUBLE}`,
  companion: 'when a take begins or ends, when someone stops what you play, when the output clipped while the person played, when another project opens, '
    + `when the person changes something (gathered, a few lines at a time)${TROUBLE}`,
  busy: 'when a take begins or ends, each time playback stops, when the output clipped while the person played, when another project opens, when another track is selected, '
    + `when the person changes something (gathered, a few lines at a time)${TROUBLE}`,
};

export function listenTool(news: NewsStand, canPush: () => boolean): Tool {
  return {
    name: 'logic_listen',
    description: 'Set how much of what happens in Logic is sent to you as events. It isn\'t for hearing the music. Turn it down when the person wants to be left alone. '
      + 'Whatever is not sent waits for you in logic_session.\n'
      + LEVELS.map((level) => `${level}: an event ${HEARS[level]}.`).join('\n'),
    effect: 'reads', // it changes nothing in Logic
    args: { level: { enum: [...LEVELS], description: 'Leave it out to see how it is set' } },
    run({ level }: { level?: Listening }) {
      if (level) news.listening = level;
      return canPush()
        ? `Listening: ${news.listening}. You get an event ${HEARS[news.listening]}.`
        : `Set to ${news.listening}, but your client takes no events. Look with logic_session: it says what has happened since your last look.`;
    },
  };
}
