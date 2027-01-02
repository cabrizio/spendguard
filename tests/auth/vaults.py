"""003 T018: two-browser vault journeys for US1. Run via scripts/run-browser.py."""
import time
import unittest
from uuid import UUID, uuid4

from playwright.sync_api import expect, sync_playwright

from account_contract import fixture_sql, sign_out
from browser import launch
from session import APP, sign_in


def uid():
    return str(uuid4())


class Vaults(unittest.TestCase):
    # Spec 003 (household currency): subclasses may run in a EUR household.
    currency = "USD"

    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = launch(playwright)
        cls.addClassCleanup(cls.browser.close)
        expect.set_options(timeout=15000)

        def session():
            context = cls.browser.new_context()
            page = context.new_page()
            email = f"vaults-{uid()}@example.test"
            sign_in(page, email)
            cls.addClassCleanup(sign_out, page)
            actor = fixture_sql(
                "select id from auth.users where email=:'email' and email_confirmed_at is not null;",
                email=email,
            )
            return page, str(UUID(actor))

        cls.sam, cls.sam_id = session()
        cls.alex, cls.alex_id = session()

    def setUp(self):
        # Maple starts at $2,584.95 today through an opening dated today.
        self.home = uid()
        fixture_sql("""
            begin;
            insert into public.households(id,name,owner_id,time_zone,currency)
              values (:'home','Maple',:'sam','UTC',:'currency');
            insert into public.household_members(household_id,user_id) values (:'home',:'alex');
            -- Cash triggers run under household RLS, so act as Sam on a live session.
            select set_config('request.jwt.claims', json_build_object('sub', :'sam',
              'session_id', (select id from auth.sessions where user_id = :'sam'
                             order by created_at desc limit 1))::text, true);
            insert into public.account_openings(household_id,effective_on,amount_cents)
              values (:'home',(now() at time zone 'UTC')::date,258495);
            commit;
        """, home=self.home, sam=self.sam_id, alex=self.alex_id, currency=self.currency)
        self.url = f"{APP}/vaults?household={self.home}"

    def savings(self, page):
        return page.get_by_role("region", name="Savings")

    def create(self, page, name, target, starting=""):
        page.get_by_role("button", name="New vault").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Name").fill(name)
        dialog.get_by_label(f"Target ({self.currency})").fill(target)
        if starting:
            dialog.get_by_label(f"Already saved elsewhere (optional, {self.currency})").fill(starting)
        dialog.get_by_role("button", name="Create vault").click()
        expect(dialog).to_be_hidden()

    def move(self, page, name, direction, amount):
        page.get_by_role("link", name=name).click()
        page.get_by_role("button", name="Move in" if direction == "in" else "Move out").click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label(f"Amount ({self.currency})").fill(amount)
        dialog.get_by_role("button", name="Move in" if direction == "in" else "Move out").click()
        return dialog

    def test_us1_figures_refresh_and_permissions(self):
        self.sam.goto(self.url)
        self.alex.goto(self.url)
        self.create(self.sam, "Summer holiday", "1200")
        dialog = self.move(self.sam, "Summer holiday", "in", "300")
        expect(dialog).to_be_hidden()
        savings = self.savings(self.sam)
        expect(savings).to_contain_text("$2,284.95")
        expect(savings).to_contain_text("$300.00")
        expect(savings).to_contain_text("$2,584.95")
        expect(self.sam.get_by_text("$300.00 of $1,200.00 (25%)")).to_be_visible()

        # The other browser updates within five seconds without a reload.
        started = time.monotonic()
        expect(self.savings(self.alex)).to_contain_text("$2,284.95", timeout=5000)
        self.assertLess(time.monotonic() - started, 5.5)

        # Alex can add to Sam's vault but sees who may withdraw.
        self.alex.get_by_role("link", name="Summer holiday").click()
        expect(self.alex.get_by_role("button", name="Move out")).to_have_count(0)
        expect(self.alex.get_by_text("Only the owner and the vault’s creator")).to_be_visible()

        # Over the account total: rejected with the figure, nothing changes.
        self.sam.goto(self.url)
        dialog = self.move(self.sam, "Summer holiday", "in", "2500")
        expect(dialog.get_by_role("alert")).to_contain_text("The account holds $2,284.95")
        dialog.get_by_role("button", name="Cancel").click()
        expect(self.savings(self.sam)).to_contain_text("$2,284.95")

    def test_starting_amount_and_delete_confirmation(self):
        self.sam.goto(self.url)
        self.create(self.sam, "New car", "12000", starting="5000")
        expect(self.sam.get_by_text("$5,000.00 of $12,000.00 (41%)")).to_be_visible()
        expect(self.savings(self.sam)).to_contain_text("$2,584.95")
        self.create(self.sam, "Empty goal", "10")
        self.sam.get_by_role("link", name="Empty goal").click()
        self.sam.get_by_role("button", name="Delete vault").click()
        dialog = self.sam.get_by_role("dialog")
        # Cancel is focused first and cancelling changes nothing.
        expect(dialog.get_by_role("button", name="Cancel")).to_be_focused()
        dialog.get_by_role("button", name="Cancel").click()
        expect(self.sam.get_by_role("heading", name="Empty goal")).to_be_visible()
        self.sam.get_by_role("button", name="Delete vault").click()
        self.sam.get_by_role("dialog").get_by_role("button", name="Delete").click()
        expect(self.sam.get_by_role("dialog")).to_be_hidden()

    # 003 T028 (US2): removal, household switching and authorship.
    def test_removal_clears_open_forms_within_five_seconds(self):
        self.sam.goto(self.url)
        self.create(self.sam, "Summer holiday", "1200")
        self.alex.goto(self.url)
        self.alex.get_by_role("link", name="Summer holiday").click()
        self.alex.get_by_role("button", name="Move in").click()
        self.alex.get_by_role("dialog").get_by_label("Amount (USD)").fill("10")
        fixture_sql("delete from public.household_members where household_id=:'home' and user_id=:'alex';",
                    home=self.home, alex=self.alex_id)
        started = time.monotonic()
        expect(self.alex.get_by_text("These vaults are unavailable")).to_be_visible(timeout=5000)
        self.assertLess(time.monotonic() - started, 5.5)
        expect(self.alex.get_by_role("dialog")).to_have_count(0)
        expect(self.alex.get_by_text("Summer holiday")).to_have_count(0)
        # A late submission fails without figures.
        response = self.alex.request.post(f"{APP}/vaults/write", headers={"Origin": APP}, data={
            "household": self.home, "pageUserId": self.alex_id, "action": "createVault",
            "requestId": uid(), "id": uid(), "name": "Late", "category": "other", "targetCents": "1"})
        self.assertEqual(response.status, 403)
        self.assertEqual(response.json(), {"error": "access_denied"})

    def test_switching_household_leaves_no_maple_data(self):
        birch = uid()
        fixture_sql("""
            begin;
            insert into public.households(id,name,owner_id,time_zone) values (:'birch','Birch',:'alex','UTC');
            commit;
        """, birch=birch, alex=self.alex_id)
        self.sam.goto(self.url)
        self.create(self.sam, "Maple secret goal", "500")
        self.alex.goto(self.url)
        expect(self.alex.get_by_text("Maple secret goal")).to_be_visible()
        self.alex.goto(f"{APP}/vaults?household={birch}")
        expect(self.alex.get_by_role("heading", name="Goal vaults")).to_be_visible()
        expect(self.alex.get_by_text("Maple secret goal")).to_have_count(0)
        expect(self.alex.get_by_text("Maple savings")).to_have_count(0)

    def test_rejoining_keeps_earlier_authorship(self):
        self.sam.goto(self.url)
        self.create(self.sam, "Summer holiday", "1200")
        self.alex.goto(self.url)
        expect(self.move(self.alex, "Summer holiday", "in", "15")).to_be_hidden()
        self.sam.goto(self.url)
        self.sam.get_by_role("link", name="Summer holiday").click()
        alias = self.sam.get_by_text("by member").first.inner_text()
        fixture_sql("delete from public.household_members where household_id=:'home' and user_id=:'alex';",
                    home=self.home, alex=self.alex_id)
        fixture_sql("insert into public.household_members(household_id,user_id) values (:'home',:'alex');",
                    home=self.home, alex=self.alex_id)
        self.sam.reload()
        self.assertEqual(self.sam.get_by_text("by member").first.inner_text(), alias)

    # 003 T039 (US3): pay from a vault and close with an explicit choice.
    def test_paid_from_and_close_dialog(self):
        self.sam.goto(self.url)
        self.create(self.sam, "Summer holiday", "1200")
        expect(self.move(self.sam, "Summer holiday", "in", "50")).to_be_hidden()
        self.sam.goto(f"{APP}/expenses?household={self.home}")
        self.sam.get_by_role("button", name="Add expense").click()
        dialog = self.sam.get_by_role("dialog")
        dialog.get_by_label("Payee").fill("Flights")
        dialog.get_by_label("Amount (USD)").fill("60")
        dialog.get_by_label("Paid from").select_option(label="Summer holiday ($50.00 saved)")
        dialog.get_by_role("button", name="Save expense").click()
        expect(dialog.get_by_role("alert")).to_contain_text("The vault holds $50.00")
        dialog.get_by_role("button", name="Cancel").click()

        self.sam.goto(self.url)
        self.sam.get_by_role("link", name="Summer holiday").click()
        self.sam.get_by_role("button", name="Close vault").click()
        close = self.sam.get_by_role("dialog")
        expect(close.get_by_role("radio")).to_have_count(2)
        for radio in close.get_by_role("radio").all():
            expect(radio).not_to_be_checked()
        close.get_by_role("button", name="Cancel").click()
        expect(self.sam.get_by_text("Open", exact=False).first).to_be_visible()

    def test_narrow_layout(self):
        self.sam.set_viewport_size({"width": 320, "height": 800})
        self.sam.goto(self.url)
        width = self.sam.evaluate("document.documentElement.scrollWidth")
        self.assertLessEqual(width, 320)


if __name__ == "__main__":
    unittest.main()
