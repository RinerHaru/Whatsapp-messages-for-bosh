import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredUserRecord {
  id: string;
  username: string;
  passwordHash: string;
  role: 'admin' | 'user';
  active: boolean;
  createdAt: string;
}

export interface StoredWorkspacePayload {
  contacts: unknown[];
  headers: string[];
  columnMapping: Record<string, unknown>;
  templateConfig: Record<string, unknown>;
  teamsStatuses: Record<string, unknown>;
  importMode: 'append' | 'replace';
  selectedContactId: string | null;
  isSampleData: boolean;
  rawCsvText: string;
  updatedAt: string;
}

const DATA_ROOT = path.resolve(process.cwd(), '.data');
const WORKSPACES_DIR = path.resolve(DATA_ROOT, 'workspaces');
const TEAMS_DIR = path.resolve(DATA_ROOT, 'teams');
const USERS_FILE = path.resolve(DATA_ROOT, 'users.json');

function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
}

function getSafeUserFile(baseDir: string, userId: string): string {
  const digest = crypto.createHash('sha256').update(userId, 'utf8').digest('hex');
  const resolved = path.resolve(baseDir, `${digest}.json`);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Ruta de almacenamiento inválida.');
  }
  return resolved;
}

export function readLocalUsers(): StoredUserRecord[] {
  try {
    if (!fs.existsSync(USERS_FILE)) return [];
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalUsers(users: StoredUserRecord[]): void {
  ensureDir(DATA_ROOT);
  const tmpFile = path.resolve(DATA_ROOT, `users.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, USERS_FILE);
}

export function readLocalUserWorkspace(userId: string): StoredWorkspacePayload | null {
  try {
    const filePath = getSafeUserFile(WORKSPACES_DIR, userId);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as StoredWorkspacePayload;
  } catch {
    return null;
  }
}

export function writeLocalUserWorkspace(
  userId: string,
  payload: StoredWorkspacePayload
): void {
  ensureDir(WORKSPACES_DIR);
  const filePath = getSafeUserFile(WORKSPACES_DIR, userId);
  const tmpFile = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(payload), { mode: 0o600 });
  fs.renameSync(tmpFile, filePath);
}

export function deleteLocalUserWorkspace(userId: string): void {
  try {
    const filePath = getSafeUserFile(WORKSPACES_DIR, userId);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignorar
  }
}

export function readLocalUserTeamsConfig(userId: string): Record<string, unknown> | null {
  try {
    const key = userId === 'primary_admin' ? 'default' : userId;
    const filePath = getSafeUserFile(TEAMS_DIR, key);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLocalUserTeamsConfig(
  userId: string,
  config: Record<string, unknown>
): void {
  ensureDir(TEAMS_DIR);
  const key = userId === 'primary_admin' ? 'default' : userId;
  const filePath = getSafeUserFile(TEAMS_DIR, key);
  const tmpFile = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(config), { mode: 0o600 });
  fs.renameSync(tmpFile, filePath);
}

export function deleteLocalUserTeamsConfig(userId: string): void {
  try {
    const key = userId === 'primary_admin' ? 'default' : userId;
    const filePath = getSafeUserFile(TEAMS_DIR, key);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignorar
  }
}
