"""Feature 002 T012. Exercise shared cash through two independent local browsers."""
from contextlib import contextmanager
import re
from time import monotonic
import unittest
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

from account_contract import fixture_sql, sign_out, uid
from browser import launch
from budget import share_fixture
from expenses import button, fill
from session import APP, sign_in
from step_up import step_up
from spending import purchase


def total(page):
    # The underlying region remains on screen while a native dialog is open.
    return page.get_by_role("region", name="Account total", exact=True, include_hidden=True)


def entries(page):
    return page.get_by_role("list", name="Statement entries")


def entry(page, description):
    return entries(page).get_by_role("listitem").filter(has_text=description)


def amount(page, label, value):
    term = page.get_by_text(label, exact=True)
    pair = page.locator("dl > div").filter(has=term)
    expect(pair.locator("dd").first).to_have_text(value)


def cash(page, value, timeout=5000):
    expect(total(page).get_by_text(value, exact=True)).to_be_visible(timeout=timeout)


def remaining(deadline):
    milliseconds = int((deadline - monotonic()) * 1000)
    if milliseconds <= 0:
        raise AssertionError("Shared refresh exceeded five seconds")
    return milliseconds


def income_form(page, description, dollars, day, kind="Extra income"):
    button(page, "Add income").click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_label("Income type").select_option(label=kind)
    dialog.get_by_label("Amount (USD)").fill(dollars)
    dialog.get_by_label("Received date").fill("2024-04-" + day)
    dialog.get_by_label("Description").fill(description)
    return dialog


def expense_form(page, payee, dollars, day, category="Groceries"):
    button(page, "Add expense").click()
    fill(page, payee, dollars, "2024-04-" + day)
    page.get_by_role("dialog").get_by_label("Category").select_option(category)


class AccountBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        expect.set_options(timeout=5000)

        def session(width):
            browser = launch(playwright)
            cls.addClassCleanup(browser.close)
            context = browser.new_context(viewport={"width": width, "height": 800})
            page = context.new_page()
            email = f"cash-{uid()}@example.test"
            sign_in(page, email)
            cls.addClassCleanup(sign_out, page)
            page.goto("about:blank")
            return page.context, email

        cls.owner_context, cls.owner_email = session(1100)
        cls.member_context, cls.member_email = session(320)

    def setUp(self):
        # Fresh ledger per test, with no opening or precomputed cash. Only
        # fixture setup uses SQL. All transaction changes go through the app.
        self.home = uid()
        fixture_sql("""
            begin;
            insert into households(id, name, owner_id, time_zone)
              values (:'home','Maple',(select id from auth.users where email=:'owner'),'UTC');
            insert into household_members(household_id,user_id)
              values (:'home',(select id from auth.users where email=:'member'));
            insert into budgets(household_id,month,category,limit_cents)
              values (:'home','2024-04-01','Groceries',70000);
            commit;
        """, home=self.home, owner=self.owner_email, member=self.member_email)
        self.owner = self.owner_context.new_page()
        self.member = self.member_context.new_page()
        self.addCleanup(self.owner.close)
        self.addCleanup(self.member.close)
        self.expenses = f"{APP}/expenses?household={self.home}&month=2024-04"
        self.households = f"{APP}/households?household={self.home}"

    def account(self, page, month="04"):
        url = f"{APP}/account?household={self.home}&month=2024-{month}&page=1"
        response = page.goto(url)
        self.assertEqual(response.status, 200, "Expected the signed-in Account page")
        self.assertEqual(urlparse(page.url).path, "/account")
        expect(total(page)).to_be_visible()
        expect(total(page)).to_contain_text("Maple")

    @contextmanager
    def saved(self, writer, observer, expected, endpoint="account/write"):
        # Start a single clock at the mutation response, before either UI wait.
        # A document replacement would erase the marker even at the same URL.
        marker = uid()
        for page in (writer, observer):
            page.evaluate("value => { window.cashTestDocument = value }", marker)
        confirmed = []
        refresh = []

        def mutation(response):
            if response.url == f"{APP}/{endpoint}" and response.request.method == "POST":
                confirmed.append(monotonic())
                return True
            return False

        def request_started(request):
            if confirmed and request.url == f"{APP}/account/snapshot" and request.method == "POST":
                refresh.append(monotonic())
                return True
            return False

        def time_left():
            return remaining(confirmed[0] + 5)

        with writer.expect_request(request_started, timeout=10000):
            with writer.expect_response(mutation, timeout=10000) as response:
                yield time_left
            self.assertEqual(response.value.status, 204 if endpoint == "expenses/write" else 200)
        self.assertLess(refresh[0] - confirmed[0], 2,
                        "Writer must request a snapshot before the next poll")
        cash(writer, expected, time_left())
        cash(observer, expected, time_left())
        time_left()
        for page in (writer, observer):
            self.assertTrue(page.evaluate("value => window.cashTestDocument === value", marker),
                            "Expected a live update without a document reload")

    def opening(self, expected):
        button(self.owner, "Set opening balance").click()
        dialog = self.owner.get_by_role("dialog")
        dialog.get_by_label("Effective date").fill("2024-04-01")
        dialog.get_by_label("Amount (USD)").fill("500")
        button(dialog, "Preview").click()
        expect(dialog).to_contain_text(expected)
        with self.saved(self.owner, self.member, expected):
            button(dialog, "Confirm opening balance").click()

    def april(self):
        self.account(self.owner)
        self.member.goto(self.expenses + "&category=Groceries")
        # A transaction before the explicit opening must not affect April cash.
        purchase_before = {"action": "create", "id": uid(), "household": self.home,
                           "date": "2024-03-31", "category": "Groceries",
                           "payee": "Earlier", "amount": "10"}
        response = self.owner.request.post(f"{APP}/expenses/write", headers={"Origin": APP},
                                           data=purchase_before, max_redirects=0)
        self.assertEqual(response.status, 204)
        cash(self.owner, "-$10.00")
        cash(self.member, "-$10.00")
        self.opening("$500.00")
        expense_form(self.member, "Market", "25.05", "01")
        with self.saved(self.member, self.owner, "$474.95", "expenses/write"):
            button(self.member, "Save expense").click()
        income_form(self.owner, "Payroll", "2000", "05", "Salary")
        with self.saved(self.owner, self.member, "$2,474.95"):
            button(self.owner, "Save income").click()
        income_form(self.owner, "Freelance", "150", "08")
        with self.saved(self.owner, self.member, "$2,624.95"):
            button(self.owner, "Save income").click()
        expense_form(self.owner, "Bus", "40", "10", "Transport")
        with self.saved(self.owner, self.member, "$2,584.95", "expenses/write"):
            button(self.owner, "Save expense").click()

    def lose_first_confirmation(self, page, endpoint, status):
        requests = []

        def intercept(route):
            requests.append(route.request.post_data_json)
            if len(requests) == 1:
                # The real transaction succeeds. Only its response is lost.
                result = route.fetch(max_redirects=0)
                route.abort()
                self.assertEqual(result.status, status)
            else:
                route.continue_()

        page.route(f"{APP}/{endpoint}", intercept)
        return requests

    def test_protected_statement_and_pagination(self):
        path = f"{APP}/account?household={self.home}"
        guest = self.owner_context.browser.new_page()
        self.addCleanup(guest.close)
        guest.goto(path)
        expect(guest).to_have_url(f"{APP}/auth")
        for query in ["&month=2024-13", "&month=9999-12", "&page=0", "&page=1&page=2"]:
            self.member.goto(path + query)
            expect(self.member.get_by_role("main").get_by_role("alert")).to_contain_text("unavailable")
            expect(total(self.member)).to_have_count(0)
        for i in range(26):
            purchase(self.owner, self.home, "Transport", "1", f"Ride {i}", "12")
        self.account(self.member)
        cash(self.member, "-$26.00")
        expect(entries(self.member).get_by_role("listitem")).to_have_count(25)
        expect(entry(self.member, "Ride 24")).to_contain_text("-$25.00")
        statement = self.member.get_by_role("region", name="Monthly statement", exact=True)
        period = statement.locator("p").filter(has_text="Partial month")
        expect(period).to_be_visible()
        expect(period).to_contain_text("2024-04-12 to 2024-04-30")
        self.member.get_by_role("link", name="Next page").click()
        expect(entries(self.member).get_by_role("listitem")).to_have_count(1)
        expect(entry(self.member, "Ride 25")).to_contain_text("-$26.00")
        amount(self.member, "Expenses", "$26.00")
        self.member.get_by_role("link", name="Previous page").click()
        expect(entries(self.member).get_by_role("listitem")).to_have_count(25)
        self.assertTrue(self.member.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def test_negative_opening_validation_and_lost_confirmation(self):
        self.account(self.owner)
        self.account(self.member)
        button(self.owner, "Set opening balance").click()
        dialog = self.owner.get_by_role("dialog")
        dialog.get_by_label("Effective date").fill("2024-04-15")
        amount_input = dialog.get_by_label("Amount (USD)")
        amount_input.fill("-5.001")
        button(dialog, "Preview").click()
        expect(amount_input).to_be_focused()
        expect(amount_input).to_have_attribute("aria-invalid", "true")
        amount_input.fill("-5")
        button(dialog, "Preview").click()
        expect(dialog).to_contain_text("-$5.00")
        requests = self.lose_first_confirmation(self.owner, "account/write", 200)
        button(dialog, "Confirm opening balance").click()
        cash(self.member, "-$5.00")
        button(dialog, "Retry").click()
        expect(dialog).to_have_count(0)
        self.assertEqual(len(requests), 2)
        self.assertTrue(requests[0] == requests[1])
        amount(self.member, "Opening balance", "-$5.00")
        self.account(self.member, "03")
        cash(self.member, "-$5.00")
        expect(self.member.get_by_text("Tracking starts", exact=False)).to_contain_text("2024-04-15")
        expect(entries(self.member)).to_have_count(0)

    def test_expired_opening_review_and_expense_crossing_the_start_date(self):
        self.account(self.owner)
        self.account(self.member)
        button(self.owner, "Set opening balance").click()
        dialog = self.owner.get_by_role("dialog")
        dialog.get_by_label("Amount (USD)").fill("0")
        dialog.get_by_label("Effective date").fill("2024-04-04")
        button(dialog, "Preview").click()
        expect(button(dialog, "Confirm opening balance")).to_be_visible()
        purchase(self.member, self.home, "Groceries", "15", "Earlier", "03")
        cash(self.owner, "-$15.00")
        with self.owner.expect_response(f"{APP}/account/write") as result:
            button(dialog, "Confirm opening balance").click()
        self.assertEqual(result.value.status, 409)
        expect(dialog.get_by_role("alert")).to_contain_text("Reload")
        button(dialog, "Reload").click()
        expect(dialog).to_have_count(0)
        button(self.owner, "Set opening balance").click()
        dialog.get_by_label("Amount (USD)").fill("0")
        dialog.get_by_label("Effective date").fill("2024-04-04")
        button(dialog, "Preview").click()
        expect(dialog).to_contain_text("New total · $0.00")
        button(dialog, "Confirm opening balance").click()
        cash(self.member, "$0.00")
        amount(self.member, "Opening balance", "$0.00")
        expect(self.member.get_by_text("assumed", exact=False)).to_have_count(0)
        expect(entries(self.member).get_by_role("listitem")).to_have_count(0)
        self.member.goto(self.expenses)
        amount(self.member, "Budget remaining", "$685.00")
        expect(self.member.get_by_role("list", name="Purchases")).to_contain_text("Earlier")
        button(self.member, "Edit Earlier").click()
        self.member.get_by_label("Purchase date").fill("2024-04-04")
        with self.saved(self.member, self.owner, "-$15.00", "expenses/write"):
            button(self.member, "Save changes").click()
        expect(entries(self.owner)).to_contain_text("Earlier")
        amount(self.owner, "Closing balance", "-$15.00")

    def test_default_month_and_unavailable_household(self):
        path = f"{APP}/account?household={self.home}"
        response = self.owner.goto(path)
        self.assertIn('no-store', response.headers.get('cache-control', ''))
        cash(self.owner, "$0.00")
        expect(self.owner.get_by_role("link", name="Next month")).to_have_count(0)
        self.owner.goto(f"{APP}/account?household=00000000-0000-0000-0000-000000000000")
        expect(self.owner.get_by_role("main").get_by_role("alert")).to_contain_text("unavailable")
        expect(self.owner.get_by_text("Maple", exact=False)).to_have_count(0)

    def test_expense_draft_keeps_original_version_and_identity(self):
        purchase(self.member, self.home, "Groceries", "1", "Market", "12")
        self.member.goto(self.expenses)
        button(self.member, "Edit Market").click()
        draft = self.member.get_by_role("dialog")
        draft.get_by_label("Amount (USD)").fill("3")
        self.account(self.owner)
        button(self.owner, "Edit Market").click()
        self.owner.get_by_role("dialog").get_by_label("Amount (USD)").fill("2")
        with self.saved(self.owner, self.member, "-$2.00", "expenses/write"):
            button(self.owner, "Save changes").click()
        expect(draft.get_by_label("Amount (USD)")).to_have_value("3")
        with self.member.expect_response(f"{APP}/expenses/write") as conflict:
            button(draft, "Save changes").click()
        self.assertEqual(conflict.value.status, 409)
        expect(draft.get_by_role("alert")).to_contain_text("Reload")
        button(draft, "Reload").click()
        expect(draft).to_have_count(0)
        expect(self.member.get_by_role("list", name="Purchases")).to_contain_text("$2.00")
        request = conflict.value.request.post_data_json
        self.assertIn("pageUserId", request)
        response = self.owner.request.post(f"{APP}/expenses/write", headers={"Origin": APP},
                                           data=request, max_redirects=0)
        self.assertEqual(response.status, 403)

    def test_existing_two_browser_purchase_and_filter(self):
        # A control for the fixture and the existing purchase flow before T020.
        purchase(self.owner, self.home, "Transport", "40", "Bus", "10")
        self.member.goto(self.expenses + "&category=Groceries")
        requests = self.lose_first_confirmation(self.member, "expenses/write", 204)
        expense_form(self.member, "Market", "25.05", "01")
        button(self.member, "Save expense").click()
        expect(button(self.member, "Retry")).to_be_enabled()
        self.owner.goto(self.expenses)
        expect(button(self.owner, "Edit Market")).to_be_visible()
        button(self.member, "Retry").click()
        expect(self.member.get_by_role("dialog")).to_have_count(0)
        self.assertEqual(len(requests), 2)
        self.assertTrue(requests[0] == requests[1], "Retry changed the purchase")
        purchases = self.member.get_by_role("list", name="Purchases")
        expect(purchases).to_contain_text("Market")
        expect(purchases).not_to_contain_text("Bus")
        self.owner.reload()
        all_rows = self.owner.get_by_role("list", name="Purchases").get_by_role("listitem")
        expect(all_rows).to_have_count(2)
        expect(all_rows.filter(has_text="Market")).to_have_count(1)

    def test_statement_running_cash_and_filtered_budget(self):
        self.april()
        rows = entries(self.owner).get_by_role("listitem")
        expect(rows).to_have_count(4)
        for index, (name, value) in enumerate([
            ("Market", "$474.95"), ("Payroll", "$2,474.95"),
            ("Freelance", "$2,624.95"), ("Bus", "$2,584.95"),
        ]):
            expect(rows.nth(index)).to_contain_text(name)
            expect(rows.nth(index)).to_contain_text(value)
        amount(self.owner, "Total income", "$2,150.00")
        amount(self.owner, "Expenses", "$65.05")
        amount(self.member, "Budget remaining", "$634.95")
        self.assertEqual(parse_qs(urlparse(self.member.url).query).get("category"), ["Groceries"])
        purchases = self.member.get_by_role("list", name="Purchases")
        expect(purchases).to_contain_text("Market")
        expect(purchases).not_to_contain_text("Bus")
        self.member.get_by_role("link", name="Clear filter").click()
        expect(purchases).to_contain_text("Bus")
        cash(self.member, "$2,584.95")
        self.owner.reload()
        cash(self.owner, "$2,584.95")
        amount(self.owner, "Closing balance", "$2,584.95")

    def test_correct_cancel_and_confirm_deletion(self):
        self.april()
        button(self.owner, "Edit Freelance").click()
        dialog = self.owner.get_by_role("dialog")
        dialog.get_by_label("Amount (USD)").fill("100")
        with self.saved(self.owner, self.member, "$2,534.95"):
            button(dialog, "Save changes").click()
        expect(entry(self.owner, "Freelance")).to_contain_text("$2,574.95")
        expect(entry(self.owner, "Bus")).to_contain_text("$2,534.95")
        button(self.owner, "Edit Freelance").click()
        button(dialog, "Delete").click()
        button(dialog, "Cancel").click()
        self.owner.reload()
        cash(self.owner, "$2,534.95")
        expect(entry(self.owner, "Freelance")).to_contain_text("$2,574.95")
        button(self.owner, "Edit Freelance").click()
        button(dialog, "Delete").click()
        with self.saved(self.owner, self.member, "$2,434.95"):
            button(dialog, "Confirm deletion").click()
        expect(entry(self.owner, "Freelance")).to_have_count(0)
        amount(self.member, "Budget remaining", "$634.95")

    def test_empty_month_and_late_purchase(self):
        self.april()
        self.account(self.member, "05")
        for label in ("Opening balance", "Closing balance"):
            amount(self.member, label, "$2,584.95")
        for label in ("Total income", "Expenses"):
            amount(self.member, label, "$0.00")
        expense_form(self.owner, "Late purchase", "10", "30")
        with self.saved(self.owner, self.member, "$2,574.95", "expenses/write"):
            button(self.owner, "Save expense").click()
        amount(self.owner, "Closing balance", "$2,574.95")
        amount(self.member, "Opening balance", "$2,574.95")
        amount(self.member, "Closing balance", "$2,574.95")

    def test_first_salary_assumes_zero_then_owner_sets_opening(self):
        self.account(self.owner)
        self.member.goto(self.households)
        cash(self.member, "$0.00")
        income_form(self.owner, "Payroll", "2000", "05", "Salary")
        with self.saved(self.owner, self.member, "$2,000.00"):
            button(self.owner, "Save income").click()
        amount(self.owner, "Opening balance", "$0.00")
        expect(self.owner.get_by_text("assumed", exact=False)).to_be_visible()
        self.opening("$2,500.00")
        amount(self.owner, "Opening balance", "$500.00")
        expect(self.owner.get_by_text("assumed", exact=False)).to_have_count(0)

    def test_lost_confirmation_retries_once_then_allows_a_distinct_payment(self):
        self.account(self.owner)
        self.account(self.member)
        requests = self.lose_first_confirmation(self.owner, "account/write", 200)
        form = income_form(self.owner, "Freelance", "150", "08")
        button(form, "Save income").click()
        expect(button(form, "Retry")).to_be_enabled()
        cash(self.member, "$150.00")
        expect(form.get_by_label("Description")).to_have_value("Freelance")
        with self.saved(self.owner, self.member, "$150.00"):
            button(form, "Retry").click()
        expect(form).to_have_count(0)
        self.assertEqual(len(requests), 2)
        self.assertTrue(requests[0] == requests[1], "Retry changed the pending command")
        self.owner.reload()
        expect(entry(self.owner, "Freelance")).to_have_count(1)
        income_form(self.owner, "Freelance", "150", "08")
        with self.saved(self.owner, self.member, "$300.00"):
            button(self.owner, "Save income").click()
        self.assertEqual(len(requests), 3)
        for key in ("id", "requestId"):
            self.assertTrue(requests[0][key] != requests[2][key])
        expect(entry(self.member, "Freelance")).to_have_count(2)

    def test_creator_and_owner_permissions(self):
        self.account(self.owner)
        self.account(self.member)
        expect(button(self.owner, "Set opening balance")).to_be_visible()
        expect(button(self.member, "Set opening balance")).to_have_count(0)
        expect(button(self.member, "Set expected salary")).to_have_count(0)
        income_form(self.owner, "Payroll", "2000", "05", "Salary")
        with self.saved(self.owner, self.member, "$2,000.00"):
            button(self.owner, "Save income").click()
        expect(entry(self.member, "Payroll")).to_contain_text("owner")
        expect(button(self.member, "Edit Payroll")).to_have_count(0)
        income_form(self.member, "Freelance", "150", "08")
        with self.saved(self.member, self.owner, "$2,150.00"):
            button(self.member, "Save income").click()
        expect(entry(self.owner, "Freelance")).to_contain_text("member")
        for writer, observer, dollars, expected in [
            (self.member, self.owner, "125", "$2,125.00"),
            (self.owner, self.member, "100", "$2,100.00"),
        ]:
            button(writer, "Edit Freelance").click()
            writer.get_by_role("dialog").get_by_label("Amount (USD)").fill(dollars)
            with self.saved(writer, observer, expected):
                button(writer, "Save changes").click()

    def test_date_only_change_moves_entry_while_total_stays_constant(self):
        # Keep April in the statement history even after the only credit moves.
        purchase(self.owner, self.home, "Transport", "1", "Bus", "01")
        self.account(self.owner)
        self.account(self.member)
        income_form(self.member, "Freelance", "150", "08")
        with self.saved(self.member, self.owner, "$149.00"):
            button(self.member, "Save income").click()
        expect(entry(self.owner, "Freelance")).to_be_visible()
        button(self.member, "Edit Freelance").click()
        self.member.get_by_role("dialog").get_by_label("Received date").fill("2024-05-01")
        with self.saved(self.member, self.owner, "$149.00") as time_left:
            button(self.member, "Save changes").click()
        expect(entry(self.owner, "Freelance")).to_have_count(0, timeout=time_left())
        cash(self.owner, "$149.00")
        amount(self.owner, "Total income", "$0.00")
        self.owner.get_by_role("link", name="Next month").click()
        expect(entry(self.owner, "Freelance")).to_be_visible()
        amount(self.owner, "Total income", "$150.00")

    def test_remote_edit_preserves_draft_and_rejects_stale_version(self):
        self.account(self.owner)
        self.account(self.member)
        income_form(self.member, "Freelance", "150", "08")
        with self.saved(self.member, self.owner, "$150.00"):
            button(self.member, "Save income").click()
        for page, dollars in [(self.member, "175"), (self.owner, "125")]:
            button(page, "Edit Freelance").click()
            page.get_by_role("dialog").get_by_label("Amount (USD)").fill(dollars)
        with self.saved(self.owner, self.member, "$125.00"):
            button(self.owner, "Save changes").click()
        draft = self.member.get_by_role("dialog")
        expect(draft.get_by_label("Amount (USD)")).to_have_value("175")
        with self.member.expect_response(f"{APP}/account/write") as conflict:
            button(draft, "Save changes").click()
        self.assertEqual(conflict.value.status, 409)
        expect(draft.get_by_role("alert")).to_contain_text("Reload")
        self.owner.reload()
        cash(self.owner, "$125.00")

    def test_reconnect_revalidates_before_saving_the_open_draft(self):
        self.account(self.owner)
        self.account(self.member)
        form = income_form(self.member, "Freelance", "150", "08")
        self.member_context.set_offline(True)
        try:
            expect(self.member.get_by_text(re.compile("stale|offline", re.I)).first).to_be_visible()
            expect(button(form, "Save income")).to_be_disabled()
            income_form(self.owner, "Payroll", "2000", "05", "Salary")
            button(self.owner, "Save income").click()
            cash(self.owner, "$2,000.00")
        finally:
            self.member_context.set_offline(False)
        cash(self.member, "$2,000.00")
        expect(form.get_by_label("Description")).to_have_value("Freelance")
        expect(form.get_by_label("Amount (USD)")).to_have_value("150")
        expect(button(form, "Save income")).to_be_enabled()
        with self.saved(self.member, self.owner, "$2,150.00"):
            button(form, "Save income").click()

    def private_draft(self, page):
        self.account(page)
        income_form(page, "Private receipt", "150", "08")
        button(page, "Save income").click()
        cash(page, "$150.00")
        expect(entry(page, "Private receipt")).to_be_visible()
        income_form(page, "Private draft", "125", "09")

    def cleared(self, page):
        deadline = monotonic() + 5
        for locator in [total(page), entries(page), page.get_by_role("dialog", include_hidden=True),
                        page.get_by_text("Private receipt"), page.get_by_label("Description")]:
            expect(locator).to_have_count(0, timeout=remaining(deadline))
        expect(button(page, "Save income")).to_have_count(0)

    def test_revoked_membership_clears_live_statement_and_draft(self):
        self.private_draft(self.member)
        self.owner.goto(self.households)
        cash(self.owner, "$150.00")
        self.owner.get_by_role("link", name="Household access").click()
        step_up(self.owner, self.owner_email)  # 003: removal needs a code
        button(self.owner, f"Remove {self.member_email}").click()
        with self.owner.expect_response(f"{APP}/invitations/action") as response:
            button(self.owner, "Remove member").click()
        self.assertEqual(response.value.status, 204)
        self.cleared(self.member)
        self.account(self.owner)
        cash(self.owner, "$150.00")
        expect(entry(self.owner, "Private receipt")).to_be_visible()

    def test_other_tab_sign_out_clears_live_statement_and_draft(self):
        # A separate login lets this test sign out without invalidating the
        # shared fixture sessions for later tests or a different test order.
        self.account(self.owner)
        context = self.member_context.browser.new_context()
        self.addCleanup(context.close)
        tab = context.new_page()
        email = f"signout-{uid()}@example.test"
        sign_in(tab, email)
        share_fixture(self.home, email)
        active = context.new_page()
        self.private_draft(active)
        tab.goto(self.households)
        with tab.expect_response(f"{APP}/auth/session") as response:
            button(tab, "Sign out").click()
        self.assertEqual(response.value.status, 204)
        self.cleared(active)
        active.reload()
        expect(active).to_have_url(f"{APP}/auth")
        cash(self.owner, "$150.00")


if __name__ == "__main__":
    unittest.main(verbosity=2)
