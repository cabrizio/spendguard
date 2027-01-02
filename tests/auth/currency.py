"""Spec 003 US1 in a EUR household, through two browsers on the local stack.

Run via scripts/run-browser.py with npm run dev:local. Covers T014 (EUR input
and prefill), T015 (worked example, forecast, switching households and the
"As of" line) and T016 (invitation currency), plus goal vaults, which
reached main after the spec was written.
"""
import re
import unittest

from playwright.sync_api import expect

# Import modules, not classes: unittest.main() would otherwise also collect
# and rerun the imported USD test classes.
import account_contract
import forecast
import vaults
from account_contract import fixture_sql, uid
from forecast import estimate, forecast_region, label
from session import APP, MAIL

NBSP = " "


def eur(text):
    """Write amounts with a normal space in tests; the app uses U+00A0."""
    return text.replace(" €", NBSP + "€")


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def total(page):
    return page.get_by_role("region", name="Account total", exact=True, include_hidden=True)


class EurHousehold(account_contract.AccountFixture):
    currency = "EUR"

    def setUp(self):
        super().setUp()
        # "home" is Olive in EUR. "usd" is a USD household both users share.
        fixture_sql("update public.households set name='Olive', time_zone='Europe/Rome' where id=:'home';",
                    home=self.home)
        self.usd = uid()
        fixture_sql("""
            begin;
            insert into public.households(id,name,owner_id,time_zone)
              values (:'usd','Maple',:'owner','UTC');
            insert into public.household_members(household_id,user_id) values (:'usd',:'member');
            insert into public.budgets(household_id,month,category,limit_cents)
              values (:'home','2024-04-01','Groceries',70000);
            commit;
        """, usd=self.usd, home=self.home, owner=self.owner_id, member=self.member_id)

    def page(self, path, page=None, home=None):
        page = page or self.owner
        url = f"{APP}/{path}?household={home or self.home}&month=2024-04&page=1"
        self.assertEqual(page.goto(url).status, 200)
        return page

    # US1-2: the worked example, entered through the EUR screens.
    def test_statement_worked_example_in_euros(self):
        page = self.page("account")
        expect(total(page)).to_contain_text("Olive · EUR · As of")
        button(page, "Set opening balance").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Effective date").fill("2024-04-01")
        dialog.get_by_label("Amount (EUR)").fill("500,00")
        button(dialog, "Preview").click()
        expect(dialog).to_contain_text(eur("500,00 €"))
        button(dialog, "Confirm opening balance").click()
        expect(total(page).get_by_text(eur("500,00 €"), exact=True)).to_be_visible()

        button(page, "Add expense").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Payee").fill("Market")
        dialog.get_by_label("Amount (EUR)").fill("25,05")
        dialog.get_by_label("Purchase date").fill("2024-04-01")
        dialog.get_by_label("Category").select_option("Groceries")
        button(dialog, "Save expense").click()
        expect(total(page).get_by_text(eur("474,95 €"), exact=True)).to_be_visible()

        button(page, "Add income").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Income type").select_option(label="Salary")
        dialog.get_by_label("Amount (EUR)").fill("2.000,00")
        dialog.get_by_label("Received date").fill("2024-04-05")
        dialog.get_by_label("Description").fill("Payroll")
        button(dialog, "Save income").click()
        expect(total(page).get_by_text(eur("2.474,95 €"), exact=True)).to_be_visible()

        button(page, "Add expense").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Payee").fill("Bus")
        dialog.get_by_label("Amount (EUR)").fill("40")
        dialog.get_by_label("Purchase date").fill("2024-04-10")
        dialog.get_by_label("Category").select_option("Transport")
        button(dialog, "Save expense").click()
        expect(total(page).get_by_text(eur("2.434,95 €"), exact=True)).to_be_visible()

        entries = page.get_by_role("list", name="Statement entries")
        for description, change, running in [
            ("Market", "-25,05 €", "474,95 €"),
            ("Payroll", "+2.000,00 €", "2.474,95 €"),
            ("Bus", "-40,00 €", "2.434,95 €"),
        ]:
            item = entries.get_by_role("listitem").filter(has_text=description)
            expect(item).to_contain_text(eur(change).replace("--", "-"))
            expect(item).to_contain_text(eur(running))
        statement = page.get_by_role("main")
        expect(statement).to_contain_text("· EUR")
        expect(statement).not_to_contain_text("$")

        # Budget: 700,00 € limit, 65,05 € spent, 634,95 € left.
        budget = self.page("budget")
        region = budget.get_by_role("region", name="Monthly budget")
        expect(region).to_contain_text(eur("700,00 €"))
        expect(region).to_contain_text(eur("65,05 € spent"))
        expect(region).to_contain_text(eur("634,95 € left"))
        expect(budget.get_by_role("main")).to_contain_text("Owner · Europe/Rome · EUR")
        expect(budget.get_by_role("main")).not_to_contain_text("$")

    # US1-3: EUR input rules, hints, preserved drafts and prefill.
    def test_eur_input_rules_and_prefill(self):
        page = self.page("expenses")
        button(page, "Add expense").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Payee").fill("Market")
        dialog.get_by_label("Purchase date").fill("2024-04-01")
        amount = dialog.get_by_label("Amount (EUR)")
        expect(amount).to_have_attribute("placeholder", "0,00")
        for typed, hint in [
            ("25.05", "Use a comma for cents, e.g. 25,05."),
            ("1 234,56", "Enter an amount like 1.234,56."),
            ("10.000.000,00", eur("Enter 0,01 € to 9.999.999,99 €.")),
            ("25,055", "Use at most two decimal places."),
        ]:
            amount.fill(typed)
            button(dialog, "Save expense").click()
            expect(dialog.get_by_role("alert")).to_have_text(hint)
            expect(amount).to_be_focused()
            expect(amount).to_have_attribute("aria-invalid", "true")
            expect(dialog.get_by_label("Payee")).to_have_value("Market")
        amount.fill("9.999.999,99")
        button(dialog, "Save expense").click()
        expect(dialog).to_have_count(0)
        listed = page.get_by_role("listitem").filter(has_text="Market")
        expect(listed).to_contain_text(eur("9.999.999,99 €"))
        listed.get_by_role("button", name="Edit Market").click()
        expect(page.get_by_role("dialog").get_by_label("Amount (EUR)")).to_have_value("9999999,99")
        page.get_by_role("dialog").get_by_label("Amount (EUR)").fill("25,05")
        button(page.get_by_role("dialog"), "Save changes").click()
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(listed).to_contain_text(eur("25,05 €"))
        listed.get_by_role("button", name="Edit Market").click()
        expect(page.get_by_role("dialog").get_by_label("Amount (EUR)")).to_have_value("25,05")
        button(page.get_by_role("dialog"), "Cancel").click()

        # Limits take comma decimals too and drop zero cents in labels.
        budget = self.page("budget")
        budget.get_by_role("button", name="Edit Groceries limit").click()
        field = budget.get_by_label("Groceries limit (EUR)")
        expect(field).to_have_value("700,00")
        field.fill("700.50")
        button(budget, "Save limit").click()
        expect(budget.get_by_role("alert").filter(has_text="comma")).to_have_text(
            "Use a comma for cents, e.g. 25,05.")
        field.fill("700")
        button(budget, "Save limit").click()
        row = budget.get_by_role("list", name="Category limits").get_by_role("listitem").filter(
            has_text="Groceries")
        expect(row).to_contain_text(eur("674,95 € left"))
        expect(budget.get_by_role("region", name="Monthly budget")).to_contain_text(eur("674,95 € left"))

    # US1-5: a member of both households never sees the other currency.
    def test_switching_households_keeps_each_currency(self):
        for home, absent, present in [(self.home, "$", "€"), (self.usd, "€", "$")]:
            for path in ("households", "budget", "expenses", "account"):
                page = self.page(path, self.member, home)
                main = page.get_by_role("main")
                expect(main).to_contain_text(present)
                expect(main).not_to_contain_text(absent)
        switch = self.page("households", self.member).get_by_role("navigation", name="Switch household")
        # The shared test member accumulates households, so pick these by ID.
        expect(switch.locator(f'a[href$="{self.home}"]')).to_have_text("Olive · EUR")
        expect(switch.locator(f'a[href$="{self.usd}"]')).to_have_text("Maple · USD")

    # T016: invitees learn the currency, never the household name.
    def test_invitation_states_the_currency(self):
        page = self.page("invitations")
        expect(page.get_by_role("main")).to_contain_text("Invitees join a EUR household.")
        email = f"guest-{uid()}@example.test"
        page.get_by_label("Email address").fill(email)
        button(page, "Send invitation").click()
        expect(button(page, f"Revoke {email}")).to_be_visible()
        for _ in range(40):
            inbox = page.request.get(f"{MAIL}/search", params={"query": f"to:{email}"}).json()
            if inbox["messages"]:
                break
            page.wait_for_timeout(250)
        else:
            raise AssertionError("Local invitation email was not delivered")
        message = page.request.get(f"{MAIL}/message/{inbox['messages'][0]['ID']}").json()
        self.assertIn("shared household budget in euros (EUR) on SpendGuard", message["Text"])
        self.assertNotIn("Olive", message["Text"] + message["Subject"])


class EurForecast(forecast.ForecastContract):
    """US1-4: the 002 forecast story, shown in euros."""

    currency = "EUR"

    def test_eur_forecast(self):
        self.story()
        owner = self.account(self.owner)
        member = self.account(self.member, self.months[0])
        for region in (owner, member):
            for month, value in zip(self.months, ("1.200,00 €", "1.500,00 €", "1.800,00 €")):
                item = region.get_by_role("listitem").filter(has_text=label(month))
                expect(item).to_contain_text(eur(value))
            estimate(region, "Estimated spending", eur("1.500,00 €"))
            estimate(region, "Net change", eur("+500,00 €"))
            estimate(region, "Estimated closing balance", eur("1.650,00 €"))
            expect(region).not_to_contain_text("$")
        owner.get_by_role("button", name=f"Set expected salary for {label(self.next)}").click()
        dialog = self.owner.get_by_role("dialog")
        dialog.get_by_label("Expected salary (EUR)").fill("200,00")
        dialog.get_by_role("button", name="Save expected salary").click()
        expect(dialog).to_have_count(0)
        for region in (owner, member):
            estimate(region, "Net change", eur("-1.300,00 €"), timeout=5000)
            expect(region).to_contain_text(re.compile("shortfall of 150,00" + NBSP + "€", re.IGNORECASE))
        expect(forecast_region(self.member)).to_contain_text("€")


# Run only the EUR forecast scenario, not every inherited USD contract test.
for name in dir(forecast.ForecastContract):
    if name.startswith("test"):
        setattr(EurForecast, name, None)


class EurVaults(vaults.Vaults):
    """Goal vaults in a EUR household: figures, input, prefill and conflicts."""

    currency = "EUR"

    def test_eur_vaults(self):
        self.sam.goto(self.url)
        savings = self.savings(self.sam)
        expect(savings).to_contain_text(eur("2.584,95 €"))
        self.create(self.sam, "Summer holiday", "1.200")
        dialog = self.move(self.sam, "Summer holiday", "in", "25.05")
        expect(dialog.get_by_role("alert")).to_contain_text("Use a comma for cents, e.g. 25,05.")
        dialog.get_by_label("Amount (EUR)").fill("300,00")
        button(dialog, "Move in").click()
        expect(dialog).to_be_hidden()
        for value in ("2.284,95 €", "300,00 €", "2.584,95 €"):
            expect(savings).to_contain_text(eur(value))
        expect(self.sam.get_by_text(eur("300,00 € of 1.200,00 € (25%)"))).to_be_visible()

        # The other member's browser shows the same euro figures.
        self.alex.goto(self.url)
        expect(self.savings(self.alex)).to_contain_text(eur("2.284,95 €"))

        # Over the account total: the conflict names the figure in euros.
        self.sam.goto(self.url)
        dialog = self.move(self.sam, "Summer holiday", "in", "2.500")
        expect(dialog.get_by_role("alert")).to_contain_text(eur("The account holds 2.284,95 €"))
        button(dialog, "Cancel").click()

        # Editing prefills the household style.
        button(self.sam, "Edit").first.click()
        dialog = self.sam.get_by_role("dialog")
        expect(dialog.get_by_label("Target (EUR)")).to_have_value("1200,00")
        button(dialog, "Cancel").click()
        expect(self.sam.locator("main")).not_to_contain_text("$")


# Run only the EUR vault scenario, not every inherited USD vault test.
for name in dir(vaults.Vaults):
    if name.startswith("test"):
        setattr(EurVaults, name, None)


if __name__ == "__main__":
    unittest.main(verbosity=2)
