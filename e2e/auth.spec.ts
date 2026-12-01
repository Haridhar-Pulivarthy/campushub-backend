/**
 * Authenticated-session journeys from e2e/scenarios/authentication.feature.
 * Each Gherkin step is a test.step with the same text.
 */
import { mintForeignToken, signInRegion, submitToken } from "./support/auth.ts";
import { tomorrowInZone, zonedSlot } from "./support/dates.ts";
import { E2E_STUDENT_ID } from "./support/e2e-env.ts";
import { expect, test } from "./support/fixtures.ts";
import type { StoredReservation } from "./support/fixtures.ts";

const SESSION_ENDED =
  "Your session ended because the server rejected the token (it may have expired). Sign in again with a new token.";

test.describe("Feature: Sign in before using reservations", (): void => {
  test("A visitor who has not signed in cannot reach reservations", async ({
    page,
  }): Promise<void> => {
    await test.step("When I open CampusHub without signing in", async (): Promise<void> => {
      await page.goto("/");
    });
    await test.step("Then I see the development sign-in form", async (): Promise<void> => {
      await expect(signInRegion(page).getByLabel("Access token")).toBeVisible();
    });
    await test.step("And I do not see the booking form or My Bookings", async (): Promise<void> => {
      await expect(
        page.getByRole("region", { name: "Book a resource" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("region", { name: "My Bookings" }),
      ).toHaveCount(0);
    });
  });

  test("A token the server did not issue is rejected", async ({
    page,
    db,
  }): Promise<void> => {
    const roomName = "Study Room 103";
    const tomorrow = tomorrowInZone();
    let original: StoredReservation | undefined;

    await test.step(`Given student "${E2E_STUDENT_ID}" has a pending reservation for "${roomName}" tomorrow`, async (): Promise<void> => {
      const room = await db.seedRoom(roomName, "Library - Third Floor");
      original = await db.seedPendingReservation({
        resourceId: room.id,
        userId: E2E_STUDENT_ID,
        start: zonedSlot(tomorrow, "09:00").instant,
        end: zonedSlot(tomorrow, "10:00").instant,
      });
    });
    await test.step("When I open CampusHub", async (): Promise<void> => {
      await page.goto("/");
    });
    await test.step("And I sign in with a token signed by an unknown key", async (): Promise<void> => {
      // Well-formed and naming the right student, so only the server's
      // signature check can reject it.
      await submitToken(page, await mintForeignToken(E2E_STUDENT_ID));
    });
    await test.step("Then I am returned to the sign-in form with the message that my session ended", async (): Promise<void> => {
      const panel = signInRegion(page);
      await expect(panel.getByRole("status")).toHaveText(SESSION_ENDED);
      await expect(panel.getByLabel("Access token")).toBeVisible();
      await expect(
        page.getByRole("region", { name: "My Bookings" }),
      ).toHaveCount(0);
    });
    await test.step(`And the reservation for "${E2E_STUDENT_ID}" is unchanged`, async (): Promise<void> => {
      expect(await db.listReservations()).toEqual([original]);
    });
  });
});
