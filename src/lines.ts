/**
 * Whose volume or pan moves because logic_automate has drawn a line. Logic
 * doesn't tell us, and of a line that a person has drawn we know nothing. So
 * what isn't here may still move. It is forgotten when this server ends.
 */
import type { Moving } from './automation.js';
import type { Track } from './logic.js';

interface Drawn { project?: string; number: number; name: string; what: Moving }

export class Lines {
  private readonly drawn: Drawn[] = [];

  drew(line: Drawn): void {
    if (!this.drawn.some((one) => one.project === line.project && one.number === line.number && one.name === line.name && one.what === line.what)) this.drawn.push(line);
  }

  /** A new track above it changes a track's number, so its name is enough if no other has it. */
  of({ number, name }: Track, { project, tracks }: { project?: string; tracks: Track[] }): Moving[] {
    const alone = tracks.filter((track) => track.name === name).length === 1;
    const mine = this.drawn.filter((line) => line.project === project && line.name === name && (alone || line.number === number));
    return (['volume', 'pan'] as const).filter((what) => mine.some((line) => line.what === what));
  }
}
