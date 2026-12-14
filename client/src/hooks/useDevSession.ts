/**
 * The development session: a bearer token pasted by the developer, held only
 * in React state (memory). It is never written to localStorage, cookies, or
 * the URL, so it is gone after a reload or when the tab closes. There is no
 * login endpoint; tokens come from `npm run token:dev` on the backend.
 */
import { useCallback, useState } from "react";

import { readDevToken } from "../utils/devToken.ts";

export interface DevSession {
  /** Sent as `Authorization: Bearer …` on reservation requests. */
  accessToken: string;
  /** The token's subject (unverified; see utils/devToken.ts). */
  userId: string;
}

export interface UseDevSessionResult {
  session: DevSession | null;
  /** Why the previous session ended, if the server rejected it. */
  notice: string | null;
  /** Start a session; returns an error message if the token is unusable. */
  signIn: (tokenInput: string) => string | null;
  signOut: () => void;
  /** End the session after a 401, with an explanation for the user. */
  expire: () => void;
}

export const SESSION_EXPIRED_NOTICE =
  "Your session ended because the server rejected the token (it may have expired). Sign in again with a new token.";

export function useDevSession(): UseDevSessionResult {
  const [session, setSession] = useState<DevSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function signIn(tokenInput: string): string | null {
    const result = readDevToken(tokenInput, Date.now());
    if (!result.ok) {
      return result.message;
    }
    setNotice(null);
    setSession({ accessToken: result.token, userId: result.userId });
    return null;
  }

  function signOut(): void {
    setNotice(null);
    setSession(null);
  }

  // Stable identity: hooks call it from effects after a 401.
  const expire = useCallback((): void => {
    setNotice(SESSION_EXPIRED_NOTICE);
    setSession(null);
  }, []);

  return { session, notice, signIn, signOut, expire };
}
