"""Exercise private purchases with synthetic accounts on the local stack."""
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from budget import edit, share_fixture
from households import create
from session import APP, sign_in


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def balance(page, amount):
    expect(page.locator("dd").first).to_have_text(amount)


def fill(page, payee, amount, date):
    form = page.get_by_role("dialog")
    form.get_by_label("Payee").fill(payee)
    form.get_by_label("Amount (USD)").fill(amount)
    form.get_by_label("Purchase date").fill(date)


def lose_response(route):
    # Commit the write, then simulate losing the acknowledgment in transit.
    assert route.fetch().status == 204
    route.abort()


def exercise(browser):
    owner = browser.new_context(viewport={"width": 320, "height": 780}).new_page()
    member = browser.new_page()
    owner.goto(f"{APP}/expenses")
    expect(owner).to_have_url(f"{APP}/auth")
    endpoint = f"{APP}/expenses/write"
    probe = {"action": "create", "id": str(uuid4()), "household": str(uuid4()),
             "date": "2024-04-30", "category": "Groceries", "amount": "1", "payee": "Test"}
    assert owner.request.post(endpoint, headers={"Origin": APP}, data=probe).status == 401
    sign_in(owner, f"owner-{uuid4().hex}@example.test")
    address = create(owner, "Maple", "Asia/Tokyo")
    home = parse_qs(urlparse(address).query)["household"][0]
    probe["household"] = home
    assert owner.request.post(endpoint, headers={"Origin": "https://example.test"}, data=probe).status == 403
    for invalid in [{"amount": "1.234"}, {"date": "2024-02-30"}, {"date": "2099-01-01"},
                    {"payee": " "}, {"category": "Unknown"}, {"action": "delete"}]:
        assert owner.request.post(endpoint, headers={"Origin": APP}, data=probe | invalid).status == 400
    owner.get_by_role("link", name="View expenses").click()
    balance(owner, "$0.00")
    owner.goto(f"{APP}/budget?household={home}&month=2024-04")
    edit(owner, "Groceries", "600")
    edit(owner, "Transport", "100")
    owner.get_by_role("link", name="View expenses").click()
    april = f"{APP}/expenses?household={home}&month=2024-04"
    may = f"{APP}/expenses?household={home}&month=2024-05"
    expect(owner).to_have_url(april)
    balance(owner, "$700.00")
    button(owner, "Add expense").press("Enter")
    dialog = owner.get_by_role("dialog")
    expect(dialog.get_by_label("Payee")).to_be_focused()
    assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
    for payee, amount, date in [(" ", "2", "2024-04-30"), ("Shop", "0", "2024-04-30"),
                                ("Shop", "1.234", "2024-04-30"), ("Shop", "2", "2099-01-01")]:
        fill(owner, payee, amount, date)
        button(owner, "Save expense").click()
        expect(dialog.get_by_role("alert")).to_be_visible()
        balance(owner, "$700.00")

    fill(owner, "  Market  ", "25.05", "2024-04-30")
    expect(dialog.get_by_role("alert")).to_have_count(0)
    owner.route("**/expenses/write", lose_response, times=1)
    button(owner, "Save expense").click()
    expect(dialog.get_by_role("alert")).to_contain_text("Unsaved draft")
    expect(dialog.get_by_label("Amount (USD)")).to_have_value("25.05")
    balance(owner, "$700.00")
    button(owner, "Retry").click()
    balance(owner, "$674.95")
    response = owner.reload()
    assert "no-store" in response.headers.get("cache-control", "")
    balance(owner, "$674.95")
    expect(owner.get_by_role("listitem")).to_have_count(1)
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")

    email = f"member-{uuid4().hex}@example.test"
    sign_in(member, email)
    member.goto(april)
    expect(member.get_by_role("main").get_by_role("alert")).to_contain_text("unavailable")
    expect(member.get_by_text("Market", exact=True)).to_have_count(0)
    assert member.request.post(endpoint, headers={"Origin": APP}, data=probe).status == 403
    share_fixture(home, email)
    member.reload()
    balance(member, "$674.95")
    expect(button(member, "Edit Market")).to_have_count(0)

    stale = owner.context.new_page()
    stale.goto(april)
    button(stale, "Edit Market").click()
    button(owner, "Edit Market").click()
    fill(owner, "Market", "26", "2024-05-01")
    dialog.get_by_label("Category").select_option("Transport")
    button(owner, "Save changes").click()
    expect(owner).to_have_url(may)
    owner.reload()
    balance(owner, "-$26.00")
    expect(owner.get_by_role("listitem")).to_contain_text("Transport")
    button(stale, "Save changes").click()
    expect(stale.get_by_role("dialog").get_by_role("alert")).to_contain_text("Reload")
    button(stale, "Reload").click()
    balance(stale, "$700.00")
    stale.close()

    owner.get_by_role("link", name="Previous month").click()
    expect(owner).to_have_url(april)
    owner.reload()
    balance(owner, "$700.00")
    owner.get_by_role("link", name="Next month").click()
    button(owner, "Edit Market").click()
    button(owner, "Delete").click()
    button(owner, "Cancel").click()
    owner.reload()
    balance(owner, "-$26.00")
    button(owner, "Edit Market").click()
    button(owner, "Delete").click()
    button(owner, "Confirm deletion").click()
    balance(owner, "$0.00")
    owner.reload()
    balance(owner, "$0.00")
    expect(owner.get_by_text("No expenses this month.")).to_be_visible()

    button(member, "Add expense").click()
    fill(member, "Bakery", "0.29", "2024-04-02")
    button(member, "Save expense").click()
    balance(member, "$699.71")
    expect(button(member, "Edit Bakery")).to_be_visible()
    owner.goto(april)
    balance(owner, "$699.71")
    expect(button(owner, "Edit Bakery")).to_be_visible()

    # Each newer purchase belongs on page one. The balance spans both pages.
    for _ in range(25):
        newer = probe | {"id": str(uuid4())}
        assert owner.request.post(endpoint, headers={"Origin": APP}, data=newer).status == 204
    owner.reload()
    balance(owner, "$674.71")
    expect(owner.get_by_role("listitem")).to_have_count(25)
    expect(button(owner, "Edit Bakery")).to_have_count(0)
    owner.get_by_role("link", name="Older expenses").click()
    expect(button(owner, "Edit Bakery")).to_be_visible()
    balance(owner, "$674.71")
    expect(owner.get_by_role("listitem")).to_have_count(1)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
        expect.set_options(timeout=12000)
        exercise(browser)
        browser.close()
        print("Private expense validation, retry, permissions, conflicts and reloaded balances passed.")
