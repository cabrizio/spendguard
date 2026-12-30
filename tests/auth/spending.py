"""Check US5 overrun text and category filtering against local Supabase."""
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from budget import edit, share_fixture
from households import budget_remaining, create, monthly_budget
from session import APP, sign_in


def purchase(page, home, category, amount, payee, day="30"):
    data = {"action": "create", "id": str(uuid4()), "household": home,
            "date": f"2024-04-{day}", "category": category, "amount": amount, "payee": payee}
    response = page.request.post(f"{APP}/expenses/write", headers={"Origin": APP}, data=data)
    assert response.status == 204


def category_row(page, category):
    return page.get_by_role("list", name="Category limits").get_by_role("listitem").filter(has_text=category)


def summary(page):
    return monthly_budget(page)


def exercise(browser):
    owner = browser.new_page()
    member = browser.new_page(viewport={"width": 320, "height": 780})
    sign_in(owner, f"owner-{uuid4().hex}@example.test")
    address = create(owner, "Maple", "Asia/Tokyo")
    home = parse_qs(urlparse(address).query)["household"][0]
    april = f"{APP}/budget?household={home}&month=2024-04"
    owner.goto(april)
    expect(summary(owner)).to_contain_text("No limits set this month")
    edit(owner, "Groceries", "600")
    edit(owner, "Transport", "100")
    edit(owner, "Leisure", "0")
    expect(category_row(owner, "Leisure")).to_contain_text("At limit")
    purchase(owner, home, "Groceries", "585", "First market", day="01")
    for i in range(25):
        purchase(owner, home, "Groceries", "1", f"Store {i}")
    owner.reload()
    expect(category_row(owner, "Groceries")).to_contain_text("$10 over")
    expect(summary(owner)).to_contain_text("$90 left")
    purchase(owner, home, "Transport", "100", "Bus")
    owner.reload()
    expect(summary(owner)).to_contain_text("$10 over")
    expect(category_row(owner, "Transport")).to_contain_text("At limit")
    purchase(owner, home, "Leisure", "0.01", "Arcade")
    purchase(owner, home, "Housing", "2.50", "Utility")
    owner.reload()
    expect(category_row(owner, "Leisure")).to_contain_text("$0.01 over")
    expect(category_row(owner, "Housing")).to_contain_text("Not set")
    expect(category_row(owner, "Housing")).to_contain_text("$2.50 spent")
    expect(summary(owner)).to_contain_text("$12.51 over")
    assert not owner.get_by_text("NaN", exact=False).count()

    email = f"member-{uuid4().hex}@example.test"
    sign_in(member, email)
    member.goto(april + "&category=Groceries")
    expect(member.get_by_text("This budget is unavailable.", exact=False)).to_be_visible()
    expect(member.get_by_text("First market")).to_have_count(0)
    share_fixture(home, email)
    member.goto(april)
    entries = member.get_by_role("list", name="Purchases")
    filters = member.get_by_role("navigation", name="Filter by category")
    member.get_by_role("link", name="Filter purchases by Groceries").press("Enter")
    selected = filters.get_by_role("link", name="Groceries")
    expect(selected).to_have_attribute("aria-current", "page")
    expect(entries.get_by_role("listitem")).to_have_count(25)
    expect(entries).not_to_contain_text("Bus")
    expect(member.get_by_role("region", name="Monthly purchases").get_by_text("Groceries spent", exact=False)).to_contain_text("$610.00")
    expect(summary(member)).to_contain_text("$712.51 spent")
    member.get_by_role("link", name="Older expenses").click()
    expect(entries).to_contain_text("First market")
    member.reload()
    expect(entries.get_by_role("listitem")).to_have_count(1)
    for detail in ["First market", "Apr 1", "Added by owner", "$585.00"]:
        expect(entries).to_contain_text(detail)
    expect(member.get_by_role("region", name="Monthly purchases").get_by_text("Groceries spent", exact=False)).to_contain_text("$610.00")
    expect(summary(member)).to_contain_text("$12.51 over")
    expect(category_row(member, "Groceries")).to_contain_text("$10 over")
    assert member.evaluate("document.documentElement.scrollWidth <= innerWidth")

    filters.get_by_role("link", name="Other").click()
    expect(member.get_by_text("No Other expenses this month.")).to_be_visible()
    expect(summary(member)).to_contain_text("$712.51 spent")
    member.get_by_role("link", name="Clear filter").click()
    expect(filters.get_by_role("link", name="All categories")).to_have_attribute("aria-current", "page")
    expect(entries.get_by_role("listitem")).to_have_count(25)
    assert "page" not in parse_qs(urlparse(member.url).query)
    transport = filters.get_by_role("link", name="Transport")
    transport.click()
    expect(transport).to_have_attribute("aria-current", "page")
    expect(entries.get_by_role("listitem")).to_have_count(1)
    expect(entries).to_contain_text("Bus")
    member.get_by_role("link", name="Previous month").click()
    expect(member.get_by_text("No Transport expenses this month.")).to_be_visible()
    member.get_by_role("link", name="Next month").click()
    expect(entries).to_contain_text("Bus")
    member.get_by_role("link", name="View expenses").click()
    expect(member.get_by_role("heading", name="Expenses", exact=True)).to_be_visible()
    expect(entries.get_by_role("listitem")).to_have_count(1)
    expect(entries).to_contain_text("Bus")
    expect(budget_remaining(member)).to_have_text("-$12.51")
    member.get_by_role("button", name="Add expense").click()
    expect(member.get_by_role("dialog").get_by_label("Category")).to_have_value("Transport")
    member.keyboard.press("Escape")
    member.get_by_role("link", name="Clear filter").click()
    expect(entries.get_by_role("listitem")).to_have_count(25)
    for invalid in ["&category=Unknown", "&category=Other&category=Transport", "&page=0"]:
        member.goto(april + invalid)
        expect(member.get_by_text("This budget is unavailable.", exact=False)).to_be_visible()
        expect(summary(member)).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=15000)
        exercise(browser)
        browser.close()
        print("Zero limits, overspending, filtered pagination, month changes and member access passed.")
