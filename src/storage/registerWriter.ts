import type { POSDatabaseSnapshot } from '../types/pos';
import { commitSnapshot, RegisterChangedError, type RecoveryWrite, type StoredRegister } from './idbStore';

export type Change = (snapshot: POSDatabaseSnapshot) => POSDatabaseSnapshot;
export type WriteState = 'ready' | 'saving' | 'retry' | 'stale';

/** One writer per register. An uncommitted checkout never enters the visible or autosaved draft. */
export class RegisterWriter {
  private draft: POSDatabaseSnapshot;
  private pending: Promise<void> | null = null;
  private exclusive = false;
  private deferred: Change[] = [];
  private stale = false;

  constructor(
    private stored: StoredRegister,
    private readonly publish: (snapshot: POSDatabaseSnapshot) => void,
    private readonly status: (state: WriteState) => void,
    private readonly onCommit?: (store: StoredRegister) => void,
  ) {
    this.draft = stored.snapshot;
  }

  get current() { return this.stored; }

  private notifyCommitted() {
    // An observer must never turn a committed sale into an apparent checkout failure.
    try { this.onCommit?.(this.stored); }
    catch { console.error('Could not schedule a backup. Reopen the register to retry.'); }
  }

  get unsaved() {
    return this.exclusive || this.draft !== this.stored.snapshot;
  }

  // Ordinary edits can be combined. Each write starts from the last successful revision.
  update(change: Change) {
    if (this.stale) return;
    if (this.exclusive) {
      // Preserve edits queued during a local transaction.
      this.deferred.push(change);
      return;
    }
    this.draft = change(this.draft);
    this.publish(this.draft);
    void this.flush().catch(() => {}); // flush reports a persistent retry state
  }

  private flush(): Promise<void> {
    if (!this.pending) {
      this.pending = Promise.resolve().then(async () => {
        try {
          while (this.draft !== this.stored.snapshot) {
            this.stored = await commitSnapshot(this.stored, this.draft);
            this.notifyCommitted();
          }
          if (!this.exclusive) this.status('ready');
        } catch (err) {
          this.stale = err instanceof RegisterChangedError;
          this.status(this.stale ? 'stale' : 'retry');
          throw err;
        } finally {
          this.pending = null;
        }
      });
    }
    return this.pending;
  }

  retry() {
    if (!this.stale) void this.flush().catch(() => {});
  }

  async transact(change: Change, recovery?: RecoveryWrite) {
    if (this.exclusive) throw new Error('A transaction is already being saved.');
    if (this.stale) throw new RegisterChangedError();
    this.exclusive = true;
    this.status('saving');
    try {
      await this.flush();
      const next = change(this.stored.snapshot);
      this.stored = await commitSnapshot(this.stored, next, recovery);
      this.draft = next;
      this.publish(next);
      this.notifyCommitted();
    } catch (err) {
      if (err instanceof RegisterChangedError) this.stale = true;
      throw err;
    } finally {
      this.exclusive = false;
      this.status(this.stale ? 'stale' : this.unsaved ? 'retry' : 'ready');
      for (const update of this.deferred.splice(0)) this.update(update);
    }
  }
}
