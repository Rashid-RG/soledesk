import { inspect, readFile, seal } from './backup';
import { readFolder, saveFolder, type BackupFolder, type StoredRegister } from './idbStore';

export interface BackupStatus {
  folder?: string;
  last?: BackupFolder['last'];
  busy?: boolean;
  pending?: boolean;
  error?: string;
}

export async function chooseFolder() {
  const picker = (window as Window & {
    showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  if (!picker) throw new Error('Use desktop Edge or Chrome over HTTPS for automatic folder backups.');
  return picker.call(window, { mode: 'readwrite' });
}

// Rotate only within the private namespace of this folder selection and key.
// Never write over the last successful slot, even on a retry after a partial write.
export async function writeVerified(store: StoredRegister, folder: BackupFolder): Promise<BackupFolder> {
  const handle = folder.directory as FileSystemDirectoryHandle & {
    queryPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
  };
  if (handle.queryPermission && await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
    throw new Error('Folder access expired. Choose the backup folder again.');
  }
  const bytes = await seal(store);
  const { generation, key, shopId } = store.protection!;
  const slot = ((folder.last?.slot ?? -1) + 1) % 7;
  const filename = 'SoleDesk-' + folder.id + '-' + generation.slice(0, 8) + '-' + (slot + 1) + '.soledesk';
  const file = await handle.getFileHandle(filename, { create: true });
  const stream = await file.createWritable();
  try {
    await stream.write(bytes);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
  const saved = await readFile(await file.getFile());
  if (bytes.length !== saved.length || !bytes.every((b, i) => b === saved[i])) {
    throw new Error('Backup readback failed. Check the drive and free space.');
  }
  const verified = await inspect(saved, key, shopId);
  if (verified.revision !== store.revision) throw new Error('Backup revision mismatch.');
  return { ...folder, last: { generation, filename, revision: store.revision, slot,
    verifiedAt: new Date().toISOString() } };
}

// Only committed snapshots enter the queue. Coalesce rapid updates, serialize file writes,
// and leave checkout independent of removable-drive or permission failures.
export class AutomaticBackup {
  private status: BackupStatus = {};
  private timer?: ReturnType<typeof setTimeout>;
  private running = false;
  private queued = false;
  private stopped = false;
  private destination?: BackupFolder;
  private current?: StoredRegister;

  constructor(private publish: (status: BackupStatus) => void,
    private load = readFolder, private save = saveFolder) {}

  start(store: StoredRegister) {
    this.stopped = false;
    this.schedule(store);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  schedule(store: StoredRegister) {
    if (this.current?.protection?.generation !== store.protection?.generation) this.set({ last: undefined });
    this.current = store;
    if (!store.protection || this.stopped) return;
    this.set({ pending: true });
    if (!this.timer) this.timer = setTimeout(() => void this.run(), 1500);
  }

  private set(patch: BackupStatus) {
    this.status = { ...this.status, ...patch };
    if (!this.stopped) this.publish(this.status);
  }

  // Repeatedly minimizing a healthy counter must not rotate all seven copies
  // of the last good shift out of the folder. Manual and update backups still run.
  async flushOnHide() {
    if (this.running || this.stopped || !this.current?.protection) return;
    const last = this.status.last;
    const age = Date.now() - Date.parse(last?.verifiedAt ?? '');
    if (!this.status.pending && !this.status.error && last?.generation === this.current.protection.generation &&
        last.revision === this.current.revision && age >= 0 && age < 86400000) return;
    await this.run();
  }

  async run(directory?: FileSystemDirectoryHandle) {
    if (this.stopped || !this.current?.protection) return;
    if (directory) this.destination = { directory, id: crypto.randomUUID() };
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.running) {
      this.queued = true;
      return;
    }
    const store = this.current;
    const requested = this.destination;
    this.destination = undefined;
    this.running = true;
    this.set({ busy: true });
    let retry = false;
    try {
      const folder = requested ?? await this.load();
      if (!folder || this.stopped) return;
      if (!requested) this.set({ folder: folder.directory.name || 'Backup folder',
        last: folder.last?.generation === store.protection?.generation ? folder.last : undefined });
      const result = await writeVerified(store, folder);
      if (this.stopped) return;
      await this.save(result);
      this.set({ last: this.current.protection?.generation === result.last?.generation ? result.last : undefined,
        folder: folder.directory.name || 'Backup folder', error: undefined });
      return result.last;
    } catch (err) {
      retry = !requested;
      const message = err instanceof Error && !(err instanceof DOMException)
        ? err.message : 'Backup unavailable. Check folder access and free space.';
      this.set({ error: message });
    } finally {
      this.running = false;
      this.set({ busy: false, pending: this.current !== store });
      if (!this.stopped && this.queued) {
        this.queued = false;
        void this.run();
      } else if (retry && !this.stopped && !this.timer) {
        this.timer = setTimeout(() => void this.run(), 60_000);
      }
    }
  }
}
