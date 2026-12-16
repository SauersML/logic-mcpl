/**
 * Calls `leave` when somebody ends the program, so that it can first let go of
 * everything in Logic. One Ctrl-C can arrive twice within milliseconds, because
 * npx passes it on. So the same signal ends us at once only a second later.
 */
export function onSignal(leave: () => void, signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGHUP']): void {
  for (const signal of signals) {
    process.once(signal, () => {
      const again = () => {};
      process.on(signal, again);
      setTimeout(() => process.off(signal, again), 1000).unref();
      leave();
    });
  }
}
