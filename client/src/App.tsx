/**
 * Application shell: development sign-in, then the resource directory,
 * booking form, and My Bookings.
 *
 * App owns only the cross-component state — the in-memory session (see
 * hooks/useDevSession.ts), the selected resource, and a token that tells My
 * Bookings to reload after a booking is created.
 */
import { useState } from "react";
import type { ReactElement } from "react";

import type { Resource } from "../../shared/api.d.ts";
import styles from "./App.module.css";
import BookingForm from "./components/BookingForm.tsx";
import DevSignIn from "./components/DevSignIn.tsx";
import ResourceList from "./components/ResourceList.tsx";
import UserReservations from "./components/UserReservations.tsx";
import { useDevSession } from "./hooks/useDevSession.ts";

function App(): ReactElement {
  const { session, notice, signIn, signOut, expire } = useDevSession();
  const [selectedResource, setSelectedResource] = useState<Resource | null>(
    null,
  );
  const [bookingsRefreshToken, setBookingsRefreshToken] = useState<number>(0);

  function handleBooked(): void {
    setBookingsRefreshToken((n: number): number => n + 1);
  }

  return (
    <div className={styles.app}>
      <header className={styles.header}>
        <h1 className={styles.title}>CampusHub</h1>
        {session !== null && (
          <p className={styles.subtitle}>
            Signed in as <strong>{session.userId}</strong>{" "}
            <button type="button" className={styles.signOut} onClick={signOut}>
              Sign out
            </button>
          </p>
        )}
      </header>
      {session === null ? (
        <main>
          <DevSignIn onSignIn={signIn} notice={notice} />
        </main>
      ) : (
        <main className={styles.layout}>
          <div className={styles.directory}>
            <ResourceList
              selectedResourceId={selectedResource?.id ?? null}
              onSelect={setSelectedResource}
            />
          </div>
          <div className={styles.booking}>
            <BookingForm
              resource={selectedResource}
              userId={session.userId}
              accessToken={session.accessToken}
              onUnauthorized={expire}
              onBooked={handleBooked}
            />
          </div>
          <div className={styles.bookings}>
            <UserReservations
              userId={session.userId}
              accessToken={session.accessToken}
              onUnauthorized={expire}
              refreshToken={bookingsRefreshToken}
            />
          </div>
        </main>
      )}
    </div>
  );
}

export default App;
