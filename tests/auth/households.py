"""Two independent browser sessions against local Supabase and Mailpit."""
import re
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from session import APP, sign_in


def monthly_budget(page):
    # The budget stays on screen behind an open native purchase dialog.
    return page.get_by_role("region", name="Monthly budget", exact=True, include_hidden=True)


def budget_remaining(page):
    return monthly_budget(page).locator("dl > div").filter(
        has=page.get_by_text("Budget remaining", exact=True)
    ).locator("dd").first


ZERO = {"USD": "$0.00", "EUR": "0,00\u00a0€"}
CURRENCY = {"USD": "US dollar (USD)", "EUR": "Euro (EUR)"}


def create(page, name, zone, currency="USD"):
    page.get_by_label("Household name").fill(name)
    page.get_by_label("Time zone").select_option(zone)
    if currency != "USD":
        page.get_by_label(CURRENCY[currency]).check()
    page.get_by_role("button", name="Create household").click()
    expect(page.get_by_role("heading", name=name.strip(), exact=True)).to_be_visible()
    expect(page.get_by_text(zone, exact=True)).to_be_visible()
    expect(page.get_by_text("Owner", exact=True)).to_be_visible()
    # Spec 003: the active household panel states the fixed currency.
    expect(page.get_by_text(f"Currency · {currency} (fixed)", exact=True)).to_be_visible()
    expect(monthly_budget(page).get_by_text(ZERO[currency], exact=True)).to_have_count(2)
    expect(page.get_by_text("Set category limits", exact=False)).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return page.url


def currency_checks(owner, maple):
    """Spec 003 US1-1: a EUR household, its list badge and server validation."""
    owner.get_by_role("link", name="New household").click()
    olive = create(owner, "Olive", "Europe/Rome", "EUR")
    olive_id = olive.split("household=")[1]
    switch = owner.get_by_role("navigation", name="Switch household")
    expect(switch.get_by_role("link", name="Olive · EUR")).to_have_attribute("aria-current", "page")
    expect(switch.get_by_role("link", name="Maple · USD")).to_be_visible()
    # No dollar amount appears anywhere in the EUR household.
    expect(owner.get_by_role("main").get_by_text("$")).to_have_count(0)

    # A client that bypasses the radio options is rejected by the server.
    owner.get_by_role("link", name="New household").click()
    owner.get_by_label("Household name").fill("Pound")
    owner.get_by_label(CURRENCY["EUR"]).check()
    # Set after React's last render so the form submits the forged value.
    owner.get_by_label(CURRENCY["EUR"]).evaluate("el => { el.value = 'GBP' }")
    owner.get_by_role("button", name="Create household").click()
    expect(owner.get_by_role("main").get_by_role("alert")).to_have_text("Choose USD or EUR.")
    expect(owner.get_by_label("Household name")).to_have_value("Pound")

    # Replaying Olive's submission ID with another currency is never a silent
    # success, even though name and time zone match.
    owner.reload()
    owner.get_by_label("Household name").fill("Olive")
    owner.get_by_label("Time zone").select_option("Europe/Rome")
    owner.locator("input[name=id]").evaluate(f"el => {{ el.value = '{olive_id}' }}")
    owner.get_by_role("button", name="Create household").click()
    expect(owner.get_by_role("main").get_by_role("alert")).to_have_text("Reload the form and try again.")
    owner.goto(olive)
    expect(owner.get_by_text("Currency · EUR (fixed)", exact=True)).to_be_visible()
    owner.goto(maple)
    return olive


def exercise(browser):
    owner = browser.new_page(viewport={"width": 320, "height": 780})
    other = browser.new_page()
    sign_in(owner, f"owner-{uuid4().hex}@example.test")
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    owner.get_by_label("Household name").fill("   ")
    owner.get_by_role("button", name="Create household").click()
    expect(owner.get_by_text("Enter a household name", exact=False)).to_be_visible()
    # Exercise server validation even when a client bypasses the select options.
    owner.get_by_label("Household name").fill("Maple")
    zones = owner.get_by_label("Time zone")
    zones.evaluate("el => el.add(new Option('Invalid', 'Mars/Olympus'))")
    zones.select_option("Mars/Olympus")
    owner.get_by_role("button", name="Create household").click()
    expect(owner.get_by_text("Check the name", exact=False)).to_be_visible()
    expect(owner.get_by_label("Household name")).to_have_value("Maple")
    # Spec 003: USD is preselected and the fixed-currency hint is announced.
    expect(owner.get_by_label(CURRENCY["USD"])).to_be_checked()
    expect(owner.get_by_role("group", name="Currency")).to_have_accessible_description(
        re.compile("It can’t be changed later")
    )
    maple = create(owner, "  Maple  ", "America/New_York")
    owner.get_by_role("link", name="New household").click()
    cedar = create(owner, "Cedar", "Asia/Tokyo")
    assert maple != cedar
    olive = currency_checks(owner, maple)
    owner.get_by_role("link", name="Maple").click()
    expect(owner).to_have_url(maple)
    expect(owner.get_by_text("America/New_York")).to_be_visible()
    owner.reload()
    expect(owner.get_by_role("heading", name="Maple")).to_be_visible()
    expect(owner.get_by_role("link", name="Maple")).to_have_attribute("aria-current", "page")

    sign_in(other, f"other-{uuid4().hex}@example.test")
    for address in [maple, cedar, olive, f"{APP}/households?household=invalid"]:
        other.goto(address)
        expect(other.get_by_text("This household is unavailable.", exact=False)).to_be_visible()
        expect(other.get_by_text("Maple")).to_have_count(0)
        expect(other.get_by_text("Cedar")).to_have_count(0)
        expect(monthly_budget(other)).to_have_count(0)
        expect(other.get_by_role("region", name="Account total")).to_have_count(0)
        expect(other.get_by_text("$0.00")).to_have_count(0)
        expect(other.get_by_text("Olive")).to_have_count(0)
        expect(other.get_by_text("€")).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=12000)
        exercise(browser)
        browser.close()
        print("Household creation, switching, reload and second-account isolation passed.")
