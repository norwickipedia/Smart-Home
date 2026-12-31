import { randomBytes, timingSafeEqual } from "node:crypto";
import { JsonStore } from "./store.js";

interface Session {
  token: string;
  name: string | null;
  admin: boolean;
  createdAt: string;
}

export const COOKIE = "fr_session";

/**
 * Family PIN login. Phones stay signed in (1-year cookie) so nobody retypes the PIN.
 * If no PIN is configured the app is open to anyone on the network.
 * The optional admin PIN unlocks setup screens (house model upload, device placement).
 */
export class Auth {
  private sessions: JsonStore<Session[]>;
  private failures = new Map<string, { count: number; until: number }>();

  constructor(
    dataDir: string,
    private pin: string,
    private adminPin: string,
  ) {
    this.sessions = new JsonStore<Session[]>(dataDir, "sessions.json", []);
  }

  get pinRequired() {
    return this.pin.length > 0;
  }

  session(token: string | undefined): Session | null {
    if (!this.pinRequired && !this.adminPin) return { token: "", name: null, admin: true, createdAt: "" };
    const found = token ? this.sessions.get().find((s) => s.token === token) ?? null : null;
    if (found) return found;
    if (!this.pinRequired) return { token: "", name: null, admin: false, createdAt: "" };
    return null;
  }

  isAdmin(token: string | undefined): boolean {
    const s = this.session(token);
    if (!s) return false;
    return !this.adminPin || s.admin;
  }

  /** Returns a new session token, or throws if the PIN is wrong / too many attempts. */
  login(ip: string, pin: string, name: string | null, existingToken?: string): Session {
    const f = this.failures.get(ip);
    if (f && f.until > Date.now()) throw new LoginError("Too many tries. Wait a minute and try again.", 429);
    const isFamily = !this.pinRequired || safeEqual(pin, this.pin);
    const isAdmin = Boolean(this.adminPin) && safeEqual(pin, this.adminPin);
    if (!isFamily && !isAdmin) {
      const count = (f?.count ?? 0) + 1;
      this.failures.set(ip, { count, until: count >= 5 ? Date.now() + 60_000 : 0 });
      throw new LoginError("Wrong PIN", 401);
    }
    this.failures.delete(ip);
    const all = this.sessions.get();
    const prev = existingToken ? all.find((s) => s.token === existingToken) : undefined;
    const session: Session = {
      token: randomBytes(24).toString("base64url"),
      name: name ?? prev?.name ?? null,
      admin: isAdmin || Boolean(prev?.admin),
      createdAt: new Date().toISOString(),
    };
    this.sessions.set([session, ...all.filter((s) => s.token !== existingToken)].slice(0, 200));
    return session;
  }

  logout(token: string | undefined) {
    if (!token) return;
    this.sessions.set(this.sessions.get().filter((s) => s.token !== token));
  }
}

export class LoginError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
