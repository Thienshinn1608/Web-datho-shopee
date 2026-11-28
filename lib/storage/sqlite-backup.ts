import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

function verifyDatabase(path: string) {
  const db = new DatabaseSync(path);
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (integrity.integrity_check !== 'ok') throw new Error('SQLite integrity check failed.');
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('SQLite foreign-key check failed.');
  } finally {
    db.close();
  }
}

async function createVerifiedSnapshot(sourcePath: string, temporaryPath: string) {
  if (!existsSync(sourcePath)) throw new Error('Source database does not exist.');
  const source = new DatabaseSync(sourcePath);
  try {
    source.exec('PRAGMA busy_timeout = 5000');
    await backup(source, temporaryPath);
  } finally {
    source.close();
  }
  verifyDatabase(temporaryPath);
}

function requireVacantDestination(path: string) {
  if (existsSync(path)) throw new Error('Backup destination already exists.');
  if (['-wal', '-shm', '-journal'].some(suffix => existsSync(path + suffix))) throw new Error('Destination SQLite sidecar already exists. Use a new backup filename.');
}

function requireEmptyRestoreDirectory(directory: string, ownedTemporary?: string) {
  if (existsSync(directory) && readdirSync(directory).some(name => name !== ownedTemporary)) throw new Error('Restore destination directory must be empty, with no existing SQLite sidecar or other file.');
}

export async function backupDatabase(sourcePath: string, destinationPath: string) {
  const source = resolve(sourcePath);
  const destination = resolve(destinationPath);
  if (source === destination) throw new Error('Backup destination must differ from the source database.');
  requireVacantDestination(destination);
  mkdirSync(dirname(destination), { recursive: true });
  const temporary = `${destination}.partial-${randomUUID()}`;
  try {
    await createVerifiedSnapshot(source, temporary);
    // Snapshotting is asynchronous; another process may create a destination
    // or orphan journal after the initial preflight.
    requireVacantDestination(destination);
    renameSync(temporary, destination);
    return destination;
  } catch (error) {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
    throw error;
  }
}

export async function restoreDatabase(backupPath: string, destinationDirectory: string) {
  const source = resolve(backupPath);
  const directory = resolve(destinationDirectory);
  const destination = join(directory, 'requests.sqlite');
  if (source === destination) throw new Error('Restore destination must differ from the backup file.');
  if (existsSync(destination)) throw new Error('Restore destination database already exists.');
  if (!existsSync(source)) throw new Error('Backup database does not exist.');
  // SQLite can replay an orphan WAL over an otherwise valid restored main file.
  // Never delete or reuse a caller's existing material to make room.
  requireEmptyRestoreDirectory(directory);
  mkdirSync(directory, { recursive: true });
  const temporary = `${destination}.partial-${randomUUID()}`;
  try {
    await createVerifiedSnapshot(source, temporary);
    requireEmptyRestoreDirectory(directory, basename(temporary));
    renameSync(temporary, destination);
    return destination;
  } catch (error) {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
    throw error;
  }
}
