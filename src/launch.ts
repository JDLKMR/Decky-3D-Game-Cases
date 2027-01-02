// Decides when a game launch should play the insert animation: once per launch.
// Steam reports one launch several times: a "LaunchApp" game action when Play is pressed, and "running" once the game
// process exists. Steam Cloud sync (or a cloud conflict dialog that restarts the action) can put a long time between
// them, so the old fixed window (15 s) let a later report play the animation a second time.
export class LaunchGate {
  private cur: { key: string; action: string; t: number; running: boolean; ended?: number; cut?: boolean; follow?: boolean } | null = null;
  static readonly REPRESS_MS = 60 * 1000;     // a new Play action for the same game this soon, before it runs: same launch
  static readonly MAX_MS = 15 * 60 * 1000;    // a launch that never ran or exited is forgotten after this

  static readonly INTERCEPT_MS = 1500;        // a launch stopped this soon after Play was intercepted, e.g. by a launch menu

  private same(key: string, now: number): boolean {
    return !!this.cur && this.cur.key === key && now - this.cur.t < LaunchGate.MAX_MS;
  }
  /** Play pressed (Steam's "LaunchApp" game action). `action` is Steam's id for that action, if it gave one. */
  onAction(key: string, action: any, now: number): boolean {
    const id = action === undefined || action === null ? "" : String(action);
    if (this.same(key, now)) {
      const c = this.cur!;
      if (id !== "" && id === c.action) return false;                          // the same action reported again
      if (c.running) return false;                                             // already in the game
      // the launch that follows an interception (a choice made in the menu): it already had its animation
      if (c.cut) { c.action = id; c.t = now; c.ended = 0; c.cut = false; c.follow = true; return false; }
      const over = !!c.ended && now - c.ended > 15000;                          // that launch was given up on: this is a new Play
      if (!over && now - c.t < LaunchGate.REPRESS_MS) { c.action = id || c.action; c.ended = 0; return false; } // restarted after cloud sync
    }
    this.cur = { key, action: id, t: now, running: false };
    return true;
  }
  /** Another plugin is holding this launch before Steam starts it: the next action is its follow-up. */
  onHeld(key: string, now: number): void {
    this.cur = { key, action: "", t: now, running: false, cut: true };
  }
  /** Steam finished with a game action (launched, cancelled or failed). */
  /** Returns true if the animation should play now. */
  onEnd(action: any, now: number): boolean {
    const c = this.cur;
    if (!c || c.action === "" || String(action) !== c.action) return false;
    if (c.running || now - c.t >= LaunchGate.INTERCEPT_MS) { c.ended = now; return false; }
    // Intercepted. A menu's own follow-up launch is never intercepted, so if this one was taken for a follow-up,
    // it was really a new Play (the menu had been cancelled) and still needs its animation.
    const missed = !!c.follow;
    c.cut = true; c.follow = false;
    return missed;
  }
  /** The game process is running: only a launch that was not seen yet plays the animation. */
  onRunning(key: string, now: number): boolean {
    if (this.same(key, now)) { this.cur!.running = true; return false; }
    this.cur = { key, action: "", t: now, running: true };
    return true;
  }
  /** The game exited: the next Play is a new launch. False if this was only an interception stopping it. */
  onExit(key: string, now: number): boolean {
    const c = this.cur;
    if (!c || c.key !== key) return true;
    if (c.action !== "" && now - c.t < LaunchGate.INTERCEPT_MS) { c.running = false; c.cut = true; return false; }
    this.cur = null;
    return true;
  }
}
