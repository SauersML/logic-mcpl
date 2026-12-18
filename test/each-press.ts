/** What LOGIC_MCPL_QUIET does in helper.py, for a pretended Logic: `before` comes before each press in its windows. Those of the desk ask `quiet` themselves. */
const PRESSES = /^(menu|bounce|track|setTempo|open|rename|tab|choose|repick|toFocused|toPlayhead|nameMarker|playhead|locator|section|pane|flip|insert|load|add|remove|turn|set|press|file|midiFile|byPath)$/;

export function eachPress(whole: any, before: (what: string) => Promise<unknown>): any {
  const own = { ...whole };
  for (const name in whole) {
    const one = whole[name];
    if (typeof one === 'function' && PRESSES.test(name)) {
      own[name] = async (...what: any[]) => {
        await before(name === 'menu' ? `menu ${what[0].join(' > ')}` : name);
        return one.apply(whole, what);
      };
    } else if (name === 'dialog' || name === 'strip' || name === 'sends') own[name] = one && eachPress(one, before);
  }
  return own;
}
