# Acceptance criteria for authenticated sessions (Lab 10). Playwright specs
# implement these steps (e2e/auth.spec.ts); there is no Gherkin runner.
#
# Conventions:
# - Tokens are minted per run from a random signing secret; none is committed.
# - The session is kept in memory only, so a reload signs the student out.

Feature: Sign in before using reservations
  As a student
  I want reservations to require a valid sign-in
  So that nobody else can book, view, or cancel reservations as me

  Scenario: A visitor who has not signed in cannot reach reservations
    When I open CampusHub without signing in
    Then I see the development sign-in form
    And I do not see the booking form or My Bookings

  Scenario: A token the server did not issue is rejected
    Given student "student-001" has a pending reservation for "Study Room 103" tomorrow
    When I open CampusHub
    And I sign in with a token signed by an unknown key
    Then I am returned to the sign-in form with the message that my session ended
    And the reservation for "student-001" is unchanged
