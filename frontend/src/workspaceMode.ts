export type WorkspaceMode = "demo" | "presentation";

const MODE_KEY = "meriguard.mode";
const STARTED_KEY = "meriguard.presentation-started";

function read(key: string) {
  return localStorage.getItem(key) ?? localStorage.getItem(key.replace("meriguard.", "release-gate."));
}

export function getWorkspaceMode(): WorkspaceMode {
  return read(MODE_KEY) === "presentation" ? "presentation" : "demo";
}

export function isPresentation(): boolean {
  return getWorkspaceMode() === "presentation";
}

export function startWorkspaceMode(mode: WorkspaceMode) {
  localStorage.setItem(MODE_KEY, mode);
  if (mode === "presentation") {
    localStorage.setItem(STARTED_KEY, new Date().toISOString());
  }
}

export function presentationStartedAt(): number {
  const value = read(STARTED_KEY);
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

export function isInPresentationSession(createdAt: string | number | null | undefined): boolean {
  if (!isPresentation()) return true;
  if (createdAt === null || createdAt === undefined || createdAt === "") return false;
  const time = typeof createdAt === "number" ? createdAt * (createdAt < 1e12 ? 1000 : 1) : Date.parse(createdAt);
  return !Number.isNaN(time) && time >= presentationStartedAt();
}
