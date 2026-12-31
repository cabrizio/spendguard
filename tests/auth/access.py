"""003 T046: household access journeys. Run via scripts/run-browser.py."""
from html import unescape
import re
import time
import unittest
from uuid import UUID, uuid4

from playwright.sync_api import expect, sync_playwright

from account_contract import fixture_sql, sign_out
from browser import launch
from session import APP, sign_in
from step_up import MAILPIT, inbox, mail, mail_ids, mail_messages


def uid():
    return str(uuid4())


class Access(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        browser = launch(playwright)
        cls.addClassCleanup(browser.close)
        expect.set_options(timeout=15000)

        def session():
            page = browser.new_context().new_page()
            email = f"access-{uid()}@example.test"
            sign_in(page, email)
            cls.addClassCleanup(sign_out, page)
            actor = fixture_sql(
                "select id from auth.users where email=:'email' and email_confirmed_at is not null;",
                email=email)
            return page, str(UUID(actor)), email

        cls.sam, cls.sam_id, cls.sam_email = session()
        cls.alex, cls.alex_id, cls.alex_email = session()

    def setUp(self):
        self.home = uid()
        fixture_sql("""
            begin;
            insert into public.households(id,name,owner_id,time_zone) values (:'home','Maple',:'sam','UTC');
            insert into public.household_members(household_id,user_id) values (:'home',:'alex');
            commit;
        """, home=self.home, sam=self.sam_id, alex=self.alex_id)
        self.access = f"{APP}/invitations?household={self.home}"
        # Tests share Sam's browser session. Start each without a step-up grant.
        fixture_sql("delete from private.step_up_grants where user_id = :'sam';", sam=self.sam_id)

    def sign_in_again(self, page, email):
        """A second device for an existing account: follow only a new sign-in link."""
        seen = mail_ids(email)
        page.goto(f"{APP}/auth")
        page.get_by_label("Email address").fill(email)
        page.get_by_role("button", name="Send sign-in link").click()
        expect(page.get_by_role("status")).to_contain_text("Open it in this browser")
        for _ in range(40):
            fresh = [m for m in mail_messages(email)
                     if m["ID"] not in seen and "sign-in" in m["Subject"].lower()]
            if fresh:
                html = page.request.get(f"{MAILPIT}/message/{fresh[0]['ID']}").json()["HTML"]
                page.goto(unescape(re.search(r'href="([^"]+)"', html).group(1)))
                expect(page).to_have_url(re.compile(r"/households"))
                return
            page.wait_for_timeout(250)
        raise AssertionError("Second-device sign-in email did not arrive")

    def confirm_with_code(self, before):
        dialog = self.sam.get_by_role("dialog", name="Confirm it’s you")
        text = mail(self.sam_email, "confirmation code", before)
        code = re.search(r"\b(\d{6})\b", text).group(1)
        self.assertNotRegex(text, r"https?://")
        dialog.get_by_label("Code").fill(code)
        dialog.get_by_role("button", name="Confirm").click()

    def test_remove_needs_code_then_alerts_owner_without_amounts(self):
        self.sam.goto(self.access)
        self.sam.get_by_role("button", name=f"Remove {self.alex_email}").click()
        before = inbox(self.sam_email, self.alex_email)
        self.sam.get_by_role("button", name="Remove member").click()
        self.confirm_with_code(before)
        expect(self.sam.get_by_text(self.alex_email)).to_have_count(1)  # activity only
        expect(self.sam.get_by_role("region", name="Access activity")).to_contain_text("removed")
        body = mail(self.sam_email, "removed from Maple", before)
        self.assertNotRegex(body, r"\$|https?://|token")

    def test_transfer_and_leave(self):
        self.sam.goto(self.access)
        before = inbox(self.sam_email, self.alex_email)
        self.sam.get_by_role("button", name="Offer ownership").click()
        self.confirm_with_code(before)
        self.alex.goto(f"{APP}/households?household={self.home}")
        self.alex.get_by_role("button", name="Accept ownership").click()
        expect(self.alex.get_by_role("link", name="Household access")).to_be_visible()
        mail(self.alex_email, "Ownership of Maple changed", before)
        self.sam.goto(f"{APP}/households?household={self.home}")
        self.sam.get_by_role("button", name="Leave household").click()
        self.sam.get_by_role("alertdialog").get_by_role("button", name="Leave").click()
        self.sam.wait_for_url(re.compile(r"/households"))

    def test_sign_out_other_devices_ends_saved_tokens_within_a_minute(self):
        other = self.sam.context.browser.new_context().new_page()
        self.sign_in_again(other, self.sam_email)
        other.goto(f"{APP}/households?household={self.home}")
        self.sam.goto(self.access)
        self.sam.get_by_role("button", name="Sign out other devices").click()
        self.sam.get_by_role("alertdialog").get_by_role("button", name="Sign them out").click()
        expect(self.sam.get_by_text("Other devices are signed out.")).to_be_visible()
        started = time.monotonic()
        other.goto(f"{APP}/households?household={self.home}")
        expect(other).to_have_url(re.compile(r"/auth"), timeout=60000)
        self.assertLess(time.monotonic() - started, 60)


if __name__ == "__main__":
    unittest.main()
