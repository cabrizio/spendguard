"""003 T017: live /vaults POST contracts. Run via scripts/run-browser.py on the local stack."""
import re
import unittest
from uuid import UUID, uuid4

from playwright.sync_api import Error, expect, sync_playwright

from account_contract import ERRORS, fixture_sql, sign_out
from browser import launch
from session import APP, sign_in


def uid():
    return str(uuid4())


class VaultContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        browser = launch(playwright)
        cls.addClassCleanup(browser.close)
        expect.set_options(timeout=15000)

        def session():
            page = browser.new_page()
            email = f"vault-contract-{uid()}@example.test"
            sign_in(page, email)
            cls.addClassCleanup(sign_out, page)
            actor = fixture_sql(
                "select id from auth.users where email=:'email' and email_confirmed_at is not null;",
                email=email,
            )
            return page, str(UUID(actor))

        cls.owner, cls.owner_id = session()
        cls.member, cls.member_id = session()
        cls.stranger, cls.stranger_id = session()
        cls.anonymous = browser.new_page()

    def setUp(self):
        self.home, self.other = uid(), uid()
        fixture_sql("""
            begin;
            insert into public.households(id,name,owner_id,time_zone)
              values (:'home','Maple',:'owner','UTC'), (:'other','Cedar',:'owner','UTC');
            insert into public.household_members(household_id,user_id) values (:'home',:'member');
            commit;
        """, home=self.home, other=self.other, owner=self.owner_id, member=self.member_id)
        self.scope = {"household": self.home, "pageUserId": self.owner_id}

    def post(self, page, route, payload, status=200, *, origin=APP):
        headers = {"Content-Type": "application/json"}
        if origin is not None:
            headers["Origin"] = origin
        try:
            response = page.request.post(f"{APP}/vaults/{route}", headers=headers,
                                         data=payload, max_redirects=0)
        except Error:
            raise AssertionError(f"{route} request failed before a response arrived") from None
        self.assertEqual(response.status, status, f"Unexpected /vaults/{route} status")
        directives = {p.strip().lower() for p in response.headers.get("cache-control", "").split(",")}
        self.assertTrue({"private", "no-store"} <= directives)
        if status == 204:
            self.assertFalse(response.body())
            return None
        body = response.json()
        if status >= 400:
            self.assertEqual(body.get("error"), ERRORS[status])
            # Conflicts may name one reason and one explanatory figure, nothing else.
            self.assertTrue(body.keys() <= {"error", "reason", "accountCents", "holdingCents"})
        return body

    def create(self, page, scope, name="Summer holiday", **fields):
        command = {"action": "createVault", "requestId": uid(), "id": uid(), "name": name,
                   "category": "holiday", "targetCents": "120000", **fields}
        receipt = self.post(page, "write", scope | command)
        self.assertEqual(receipt, {"requestId": command["requestId"], "key": command["id"], "version": 1})
        return command["id"]

    def test_snapshot_full_and_unchanged(self):
        vault = self.create(self.owner, self.scope)
        body = self.post(self.owner, "snapshot", self.scope)
        self.assertEqual(body["household"], self.home)
        self.assertRegex(body["accountCents"], r"^(0|-?[1-9][0-9]*)$")
        self.assertEqual(body["openLimit"], 20)
        (entry,) = body["vaults"]
        self.assertEqual(entry["id"], vault)
        self.assertEqual(entry["can"]["moveOut"], True)
        known = {"pageUserId": self.owner_id, "household": self.home,
                 "revision": body["revision"], "today": body["today"]}
        self.post(self.owner, "snapshot", self.scope | {"known": known}, 204)
        # A validator bound to another user never yields 204: the member
        # replaying the owner's validator gets the full view.
        self.post(self.member, "snapshot", {"household": self.home, "pageUserId": self.member_id,
                                            "known": known}, 200)
        # The member's own validator for the same revision is unchanged.
        self.post(self.member, "snapshot", {"household": self.home, "pageUserId": self.member_id,
                                            "known": known | {"pageUserId": self.member_id}}, 204)
        member_view = self.post(self.member, "snapshot", {"household": self.home, "pageUserId": self.member_id})
        self.assertEqual(member_view["vaults"][0]["can"]["moveOut"], False)
        detail = self.post(self.owner, "snapshot", self.scope | {"vault": vault})
        self.assertEqual(detail["detail"]["vault"], vault)

    def test_foreign_or_random_vaults_and_households_look_alike(self):
        foreign = self.create(self.owner, {"household": self.other, "pageUserId": self.owner_id}, "Cedar trip")
        random = self.post(self.owner, "snapshot", self.scope | {"vault": uid()}, 403)
        mixed = self.post(self.owner, "snapshot", self.scope | {"vault": foreign}, 403)
        self.assertEqual(random, mixed)
        stranger = {"household": self.home, "pageUserId": self.stranger_id}
        victim = self.post(self.stranger, "snapshot", stranger, 403)
        missing = self.post(self.stranger, "snapshot", stranger | {"household": uid()}, 403)
        self.assertEqual(victim, missing)

    def test_conflicts_carry_only_a_reason_and_one_figure(self):
        vault = self.create(self.owner, self.scope)
        move = {"action": "moveOut", "requestId": uid(), "id": uid(), "vault": vault,
                "date": self.post(self.owner, "snapshot", self.scope)["today"], "amountCents": "1"}
        body = self.post(self.owner, "write", self.scope | move, 409)
        self.assertEqual(body, {"error": "conflict", "reason": "exceeds_holding", "holdingCents": "0"})
        self.create(self.owner, self.scope, "Other goal")
        body = self.post(self.owner, "write", self.scope | {"action": "createVault", "requestId": uid(),
                         "id": uid(), "name": "summer HOLIDAY", "category": "car", "targetCents": "1"}, 409)
        self.assertEqual(body, {"error": "conflict", "reason": "name_taken"})
        # Members may add but never withdraw from someone else's vault.
        shared = {"household": self.home, "pageUserId": self.member_id}
        self.post(self.member, "write", shared | move | {"requestId": uid(), "id": uid()}, 403)

    def test_request_guard_and_strict_fields(self):
        request = self.scope | {"action": "deleteVault", "requestId": uid(), "vault": uid(), "expectedVersion": 1}
        self.post(self.anonymous, "write", request, 401)
        self.post(self.owner, "write", request, 403, origin=None)
        self.post(self.owner, "write", request, 403, origin="https://other.example.test")
        for patch in ({"role": "owner"}, {"actor": self.owner_id}, {"household": "x"},
                      {"pageUserId": self.member_id}):
            status = 403 if "pageUserId" in patch else 400
            self.post(self.owner, "write", request | patch, status)
        self.post(self.owner, "write", request | {"targetCents": "1.50"}, 400)
        self.assertTrue(re.fullmatch(r"[0-9a-f-]{36}", self.home))


if __name__ == "__main__":
    unittest.main()
