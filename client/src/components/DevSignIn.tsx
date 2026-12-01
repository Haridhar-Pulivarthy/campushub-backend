/**
 * Development sign-in: paste a locally generated access token. Rendered when
 * there is no session; the token itself is kept only in memory.
 */
import { useId } from "react";
import type { ChangeEvent, FormEvent, ReactElement } from "react";

import { useDevSignInForm } from "../hooks/useDevSignInForm.ts";
import styles from "./DevSignIn.module.css";
import StatusMessage from "./StatusMessage.tsx";

export interface DevSignInProps {
  /** Returns an error message, or null when the session started. */
  onSignIn: (tokenInput: string) => string | null;
  /** Why the previous session ended, if it did. */
  notice: string | null;
}

function DevSignIn({ onSignIn, notice }: DevSignInProps): ReactElement {
  const tokenId = useId();
  const errorId = useId();
  const { tokenInput, error, change, submit } = useDevSignInForm(onSignIn);

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    change(event.target.value);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    submit();
  }

  return (
    <section className={styles.section} aria-labelledby="sign-in-heading">
      <h2 id="sign-in-heading" className={styles.heading}>
        Sign in (development)
      </h2>
      {notice !== null && (
        <StatusMessage kind="warning">{notice}</StatusMessage>
      )}
      <p className={styles.hint}>
        Generate a token on the backend with{" "}
        <code>npm run token:dev -- &lt;student-id&gt;</code> and paste it here.
        It stays in this tab&apos;s memory only and is cleared when you reload.
      </p>
      <form className={styles.form} noValidate onSubmit={handleSubmit}>
        <label htmlFor={tokenId} className={styles.label}>
          Access token
        </label>
        <input
          id={tokenId}
          type="password"
          className={styles.input}
          value={tokenInput}
          onChange={handleChange}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? errorId : undefined}
        />
        {error !== null && (
          <p id={errorId} className={styles.fieldError}>
            {error}
          </p>
        )}
        <button type="submit" className={styles.submit}>
          Sign in
        </button>
      </form>
    </section>
  );
}

export default DevSignIn;
