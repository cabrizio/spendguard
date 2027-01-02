"""004 FR-010: with SIGNUP_MODE=approved, owners can invite only approved addresses.

Run against a local app started with SIGNUP_MODE=approved, for example
`SIGNUP_MODE=approved npm run dev:local` or through `npm run test:image`.
Locally an address counts as approved once its Auth user exists; in the hosted
project the operator creates it with "Send invitation" (sign-up is disabled).
"""
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from households import create
from invitations import button, read_invitation
from session import APP, MAIL, sign_in

NOT_APPROVED = "This address isn’t approved for SpendGuard yet."


def invitations_to(page, email):
    inbox = page.request.get(f"{MAIL}/search", params={"query": f"to:{email}"}).json()
    return [m for m in inbox["messages"] if m["Subject"] == "Your SpendGuard household invitation"]


def exercise(browser):
    owner = browser.new_page(viewport={"width": 320, "height": 780})
    sign_in(owner, f"owner-{uuid4().hex}@example.test")
    address = create(owner, "Maple", "UTC")
    target = parse_qs(urlparse(address).query)["household"][0]
    owner.get_by_role("link", name="Household access").click()

    stranger = f"unapproved-{uuid4().hex}@example.test"
    owner.get_by_label("Email address").fill(stranger)
    button(owner, "Send invitation").click()
    # Next's route announcer is also role=alert, so match the form's message.
    alert = owner.get_by_role("alert").filter(has_text=NOT_APPROVED)
    sent = owner.get_by_text("Invitation sent.")
    expect(alert.or_(sent)).to_be_visible()
    if sent.is_visible():
        raise AssertionError("Start the app with SIGNUP_MODE=approved for this suite")
    expect(alert).to_be_visible()
    expect(owner.get_by_text("No pending invitations.")).to_be_visible()
    owner.wait_for_timeout(1500)
    assert invitations_to(owner, stranger) == [], "an unapproved address received an invitation"

    # The direct request gets 422 and leaves nothing pending.
    response = owner.request.post(
        f"{APP}/invitations/action",
        headers={"Origin": APP},
        data={"action": "invite", "household": target, "email": stranger},
    )
    assert response.status == 422, response.status
    assert response.json() == {"error": "not_approved"}

    # Approve the address (locally: its Auth user now exists), then invite.
    guest = browser.new_context(viewport={"width": 320, "height": 780}).new_page()
    approved = f"approved-{uuid4().hex}@example.test"
    sign_in(guest, approved)
    owner.get_by_label("Email address").fill(approved)
    button(owner, "Send invitation").click()
    expect(owner.get_by_text("Invitation sent.")).to_be_visible()
    read_invitation(owner, approved)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=15000)
        exercise(browser)
        browser.close()
        print("Unapproved invitations refused without email; approved invitation sent.")
