/**
 * Form logic for the development sign-in panel: the pasted token, its
 * validation message, and submission to useDevSession's signIn.
 */
import { useState } from "react";

export interface UseDevSignInFormResult {
  tokenInput: string;
  error: string | null;
  change: (value: string) => void;
  submit: () => void;
}

/** @param signIn - Returns an error message, or null when signed in. */
export function useDevSignInForm(
  signIn: (tokenInput: string) => string | null,
): UseDevSignInFormResult {
  const [tokenInput, setTokenInput] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  function change(value: string): void {
    setTokenInput(value);
    setError(null);
  }

  function submit(): void {
    const message = signIn(tokenInput);
    setError(message);
    if (message === null) {
      // Do not keep the token in the form once it is in the session.
      setTokenInput("");
    }
  }

  return { tokenInput, error, change, submit };
}
