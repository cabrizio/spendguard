"""Live account POST contracts. Run via scripts/run-browser.py on the local stack."""
from datetime import date, timedelta
import re
import subprocess
import unittest
from uuid import UUID, uuid4

from playwright.sync_api import Error, expect, sync_playwright

from browser import launch
from session import APP, sign_in
from step_up import step_up


SUMMARY = {"view": "summary"}
APRIL = {"view": "statement", "month": "2024-04", "page": 1}
ERRORS = {
    400: "invalid_request",
    401: "sign_in_required",
    403: "access_denied",
    409: "conflict",
    413: "too_large",
    415: "unsupported_format",
    503: "unavailable",
}


def uid():
    return str(uuid4())


def fixture_sql(sql, **params):
    # Only fixture setup touches local SQL. All assertions use HTTP and real cookies.
    args = ["docker", "exec", "-i", "supabase_db_spendguard", "psql",
            "-XqAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
    for key, value in params.items():
        args.extend(["-v", f"{key}={value}"])
    result = subprocess.run(args, input=sql, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError("Could not prepare local account fixtures")
    return result.stdout.strip()


def income():
    return {"action": "createIncome", "requestId": uid(), "id": uid(),
            "kind": "salary", "date": "2024-04-01", "cents": "200000",
            "description": "Synthetic payroll"}


def known(query, snapshot):
    # Bind identity and pagination even when two revisions happen to match.
    return {**query, "revision": snapshot["revision"], "today": snapshot["today"]}


def sign_out(page):
    response = page.request.post(f"{APP}/auth/session", headers={"Origin": APP},
                                 data={"action": "sign-out"}, max_redirects=0)
    if response.status != 204:
        raise AssertionError("Local session cleanup failed")


class AccountFixture(unittest.TestCase):
    # Spec 003: subclasses may run the same fixture in a EUR household.
    currency = "USD"

    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        browser = launch(playwright)
        cls.addClassCleanup(browser.close)
        expect.set_options(timeout=15000)

        def session():
            page = browser.new_page()
            email = f"contract-{uid()}@example.test"
            sign_in(page, email)
            cls.addClassCleanup(sign_out, page)
            actor = fixture_sql(
                "select id from auth.users where email=:'email' and email_confirmed_at is not null;",
                email=email,
            )
            return page, str(UUID(actor)), email

        cls.owner, cls.owner_id, cls.owner_email = session()
        cls.member, cls.member_id, _ = session()
        cls.anonymous = browser.new_page()

    def setUp(self):
        # Each scenario starts at the same revision in two separate households.
        self.home, self.other = uid(), uid()
        fixture_sql("""
            begin;
            insert into public.households(id,name,owner_id,time_zone,currency)
              values (:'home','Maple',:'owner','UTC',:'currency'),
                     (:'other','Cedar',:'owner','UTC',:'currency');
            insert into public.household_members(household_id,user_id)
              values (:'home',:'member');
            commit;
        """, home=self.home, other=self.other, owner=self.owner_id, member=self.member_id,
            currency=self.currency)
        self.scope = {"household": self.home, "pageUserId": self.owner_id}
        self.shared = {"household": self.home, "pageUserId": self.member_id}

    def post(self, page, route, payload, status=200, *, origin=APP, media="application/json"):
        headers = {"Content-Type": media}
        if origin is not None:
            headers["Origin"] = origin
        try:
            response = page.request.post(f"{APP}/account/{route}", headers=headers,
                                         data=payload, max_redirects=0)
        except Error:
            raise AssertionError(f"{route} request failed before a response arrived") from None
        self.assertEqual(response.status, status, f"Unexpected /account/{route} status")
        directives = {part.strip().lower() for part in
                      response.headers.get("cache-control", "").split(",")}
        self.assertTrue({"private", "no-store"} <= directives and "public" not in directives)
        self.assertNotIn("location", response.headers.keys())
        if status == 204:
            self.assertFalse(response.body())
            return None
        self.assertEqual(response.headers.get("content-type", "").split(";")[0], "application/json")
        body = response.json()
        self.assertTrue(isinstance(body, dict))
        if status >= 400:
            # Allow safe field references, but never echoed input or provider diagnostics.
            self.assertTrue(body.get("error") == ERRORS[status], "Expected a safe error code")
            self.assertTrue(body.keys() <= {"error", "field", "code"})
            # Spec 003: only a currency conflict names a code.
            if "code" in body:
                self.assertTrue(status == 409 and body["code"] == "currency")
            if "field" in body:
                self.assertTrue(body["field"] in {
                    "pageUserId", "household", "view", "month", "page", "known",
                    "action", "requestId", "id", "kind", "date", "cents", "description",
                    "expectedVersion", "revision", "today",
                    "candidateCount", "candidates", "rowId", "sourceToken", "direction",
                    "rows", "distinct", "payee", "category",
                })
        return body

    def snapshot(self, page, query, previous=None):
        request = query if previous is None else query | {"known": previous}
        body = self.post(page, "snapshot", request)
        self.assertTrue(body["household"] == query["household"])
        self.assertTrue(date.fromisoformat(body["today"]).isoformat() == body["today"])
        self.assertRegex(body["revision"], r"^(0|[1-9][0-9]*)$")
        opening = body["opening"]
        self.assertTrue({"date", "cents", "assumed", "version"} <= opening.keys())
        self.assertTrue(isinstance(opening["assumed"], bool))
        for value in (body["cashCents"], opening["cents"]):
            self.assertTrue(isinstance(value, str) and re.fullmatch(r"0|-?[1-9][0-9]*", value))
        if query["view"] == "summary":
            self.assertTrue(body.get("statement") is None)
        else:
            statement = body["statement"]
            self.assertEqual(statement["month"], query["month"])
            self.assertEqual(statement["page"], query["page"])
            self.assertIsInstance(statement["hasMore"], bool)
            self.assertTrue(isinstance(statement["rows"], list))
        return body

    def receipt(self, page, command, key, version):
        result = self.post(page, "write", command)
        self.assertTrue(result == {"key": key, "requestId": command["requestId"],
                                   "version": version}, "Unexpected receipt")
        return result

    def expense(self, page, household, status=204):
        response = page.request.post(
            f"{APP}/expenses/write", headers={"Origin": APP}, max_redirects=0,
            data={"household": household, "action": "create", "id": uid(),
                  "category": "Groceries", "date": "2024-04-01", "amount": "25.05",
                  "payee": "Market"},
        )
        self.assertEqual(response.status, status)

    def check_request_guard(self, route, fields):
        request = self.scope | fields
        self.post(self.anonymous, route, request, 401)
        self.post(self.owner, route, request, 403, origin=None)
        self.post(self.owner, route, request, 403, origin="https://other.example.test")
        self.post(self.owner, route, request, 415, media="text/plain")
        self.post(self.owner, route, "{", 400)
        self.post(self.owner, route, " " * (1024 * 1024 + 1), 413)
        self.post(self.owner, route, fields | {"household": self.home}, 400)
        for patch in ({"household": "invalid"}, {"pageUserId": None},
                      {"actor": self.owner_id}, {"role": "owner"}):
            self.post(self.owner, route, request | patch, 400)

        # Both sessions can access Maple. A request from the original page
        # must still fail when sent using the other session's cookies.
        self.post(self.member, route, request, 403)
        self.post(self.owner, route, self.shared | fields, 403)
        for target in (self.other, uid()):
            self.post(self.member, route, self.shared | fields | {"household": target}, 403)

        for method in ("GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"):
            with self.subTest(method=method):
                response = self.owner.request.fetch(
                    f"{APP}/account/{route}", method=method, max_redirects=0,
                )
                self.assertEqual(response.status, 405)
                self.assertEqual(response.headers.get("allow"), "POST")
                self.assertIn("no-store", response.headers.get("cache-control", ""))
                self.assertIn("private", response.headers.get("cache-control", ""))

    def remove_member(self):
        # 003: removing a member needs a fresh emailed code on this session.
        step_up(self.owner, self.owner_email)
        response = self.owner.request.post(
            f"{APP}/invitations/action", headers={"Origin": APP}, max_redirects=0,
            data={"action": "remove", "household": self.home, "id": self.member_id},
        )
        self.assertEqual(response.status, 204)


class AccountContract(AccountFixture):
    def test_isolated_sessions_and_households(self):
        self.expense(self.owner, self.other)
        self.expense(self.member, self.home)
        self.expense(self.member, self.other, 403)
        self.expense(self.anonymous, self.home, 401)

    def test_snapshot_full_unchanged_and_changed(self):
        query = self.scope | APRIL
        first = self.snapshot(self.owner, query)
        self.assertTrue(first["cashCents"] == "0" and first["opening"]["assumed"] is True)
        self.assertFalse(first["statement"]["rows"])
        previous = known(query, first)
        self.post(self.owner, "snapshot", query | {"known": previous}, 204)
        self.expense(self.member, self.home)
        changed = self.snapshot(self.owner, query, previous)
        self.assertGreater(int(changed["revision"]), int(first["revision"]))
        self.assertTrue(changed["cashCents"] == "-2505")
        statement = changed["statement"]
        self.assertTrue(statement["start"] == "2024-04-01" and statement["end"] == "2024-04-30")
        self.assertTrue(all(statement[key] == "0" for key in
                            ("openingCents", "salaryCents", "extraCents", "incomeCents")))
        self.assertTrue(statement["expensesCents"] == "2505" and statement["closingCents"] == "-2505")
        self.assertFalse(statement["hasMore"])
        self.assertEqual(len(statement["rows"]), 1)
        row = statement["rows"][0]
        self.assertTrue(row["changeCents"] == row["runningCents"] == "-2505")
        self.assertTrue(row["date"] == "2024-04-01" and row["category"] == "Groceries")
        self.assertTrue(row["kind"] == "expense" and row["payee"] == "Market")
        self.assertTrue(row["canEdit"] is True and row["version"] == 1)
        self.assertTrue(row["author"].startswith("member ") and self.member_id not in str(row))
        previous = known(query, changed)
        self.post(self.owner, "snapshot", query | {"known": previous}, 204)

        # A date correction changes the statement without changing current cash.
        response = self.member.request.post(
            f"{APP}/expenses/write", headers={"Origin": APP}, max_redirects=0,
            data={"household": self.home, "action": "update", "id": row["id"],
                  "version": row["version"], "date": "2024-04-02", "amount": "25.05",
                  "category": "Groceries", "payee": "Market"},
        )
        self.assertEqual(response.status, 204)
        corrected = self.snapshot(self.owner, query, previous)
        self.assertTrue(corrected["cashCents"] == changed["cashCents"])
        self.assertGreater(int(corrected["revision"]), int(changed["revision"]))
        self.assertTrue(corrected["statement"]["rows"][0]["date"] == "2024-04-02")

    def test_validator_is_specific_to_user_household_query_and_day(self):
        summary = self.scope | SUMMARY
        first = self.snapshot(self.owner, summary)
        previous = known(summary, first)
        self.post(self.owner, "snapshot", summary | {"known": previous}, 204)
        self.snapshot(self.member, self.shared | SUMMARY, previous)
        self.snapshot(self.owner, summary | {"household": self.other}, previous)
        yesterday = date.fromisoformat(first["today"]) - timedelta(days=1)
        self.snapshot(self.owner, summary, previous | {"today": yesterday.isoformat()})
        query = self.scope | APRIL
        statement = self.snapshot(self.owner, query, previous)
        previous = known(query, statement)
        self.snapshot(self.owner, query | {"month": "2024-05"}, previous)
        # Select a real second page so an out-of-range query cannot mask a bad 204.
        for _ in range(26):
            self.expense(self.owner, self.home)
        first_page = self.snapshot(self.owner, query)
        self.assertTrue(first_page["statement"]["hasMore"])
        second = self.snapshot(self.owner, query | {"page": 2}, known(query, first_page))
        self.assertEqual(len(second["statement"]["rows"]), 1)

    def test_snapshot_statement_defaults_and_explicit_selection(self):
        query = self.scope | {"view": "statement"}
        first = self.post(self.owner, "snapshot", query)
        self.assertEqual(first["statement"]["month"], first["today"][:7])
        self.assertEqual(first["statement"]["page"], 1)
        previous = known(query, first)
        self.post(self.owner, "snapshot", query | {"known": previous}, 204)
        explicit = query | {"month": first["today"][:7], "page": 1}
        self.snapshot(self.owner, explicit, previous)

    def test_snapshot_invalid_selections_and_fields(self):
        query = self.scope | APRIL
        invalid = [{"view": "other"}, {"month": "2024-13"}, {"month": "2024-4"},
                   {"page": 0}, {"page": -1}, {"page": 1.5}, {"page": "1"}, {"page": True},
                   {"view": "summary"}, {"known": []}, {"extra": "unexpected"},
                   {"known": query | {"today": "2024-02-30", "revision": "1"}},
                   {"known": query | {"today": "2024-04-01", "revision": 1}},
                   {"known": query | {"today": "2024-04-01", "revision": "1", "extra": 0}}]
        for patch in invalid:
            self.post(self.owner, "snapshot", query | patch, 400)
        self.post(self.owner, "snapshot", self.scope, 400)

    def test_write_invalid_operations_fields_and_values(self):
        command = self.scope | income()
        for patch in [
            {"action": "unknown"}, {"kind": "transfer"}, {"date": "2024-02-30"},
            {"date": "9999-12-31"}, {"cents": "0"}, {"cents": "-1"}, {"cents": 10},
            {"cents": "1.5"}, {"cents": "1000000000"}, {"description": "x" * 81},
            {"requestId": "invalid"}, {"id": None}, {"unexpected": True},
            {"expectedVersion": 1}, {"action": "updateIncome"},
            {"action": "updateIncome", "expectedVersion": 0},
            {"action": "deleteIncome", "expectedVersion": 1},
        ]:
            self.post(self.owner, "write", command | patch, 400)
        self.post(self.owner, "write", {k: v for k, v in command.items() if k != "requestId"}, 400)
        self.post(self.owner, "write", self.scope | {"action": "setOpening", "date": "2024-04-01",
                                                    "cents": "0", "requestId": uid()}, 400)

    def test_snapshot_request_guard(self):
        self.check_request_guard("snapshot", SUMMARY)

    def test_snapshot_revocation_precedes_unchanged_response(self):
        query = self.shared | APRIL
        self.expense(self.owner, self.home)
        previous = known(query, self.snapshot(self.member, query))
        poll = query | {"known": previous}
        self.post(self.member, "snapshot", poll, 204)
        self.remove_member()
        self.post(self.member, "snapshot", poll, 403)
        self.post(self.member, "snapshot", query, 403)

    def test_write_request_guard(self):
        self.check_request_guard("write", income())
        summary = self.snapshot(self.owner, self.scope | SUMMARY)
        self.assertTrue(summary["cashCents"] == "0")

    def test_receipts_retry_version_conflicts_and_delete(self):
        create = self.scope | income()
        key = create["id"]
        self.receipt(self.owner, create, key, 1)
        query = self.scope | APRIL
        first = self.snapshot(self.owner, query)
        self.assertTrue(first["cashCents"] == first["statement"]["salaryCents"] == "200000")
        self.assertEqual(len(first["statement"]["rows"]), 1)
        row = first["statement"]["rows"][0]
        self.assertTrue(row["id"] == key and row["version"] == 1)
        self.assertTrue(row["changeCents"] == row["runningCents"] == "200000")
        self.assertTrue(row["description"] == create["description"] and row["canEdit"] is True)
        self.assertTrue(row["author"] == "you" and self.owner_id not in str(row))
        self.receipt(self.owner, create, key, 1)
        self.post(self.owner, "write", create | {"cents": "1"}, 409)
        self.post(self.owner, "snapshot", query | {"known": known(query, first)}, 204)

        edit = create | {"action": "updateIncome", "requestId": uid(),
                         "expectedVersion": 1, "cents": "175000"}
        self.receipt(self.owner, edit, key, 2)
        self.post(self.owner, "write", edit | {"requestId": uid(), "cents": "1"}, 409)
        remove = self.scope | {"action": "deleteIncome", "id": key, "expectedVersion": 1,
                               "requestId": uid()}
        self.post(self.owner, "write", remove, 409)
        updated = self.snapshot(self.owner, query, known(query, first))
        self.assertTrue(updated["cashCents"] == "175000")
        remove = remove | {"expectedVersion": 2, "requestId": uid()}
        self.receipt(self.owner, remove, key, None)
        self.receipt(self.owner, remove, key, None)
        deleted = self.snapshot(self.owner, query, known(query, updated))
        self.assertTrue(deleted["cashCents"] == "0" and not deleted["statement"]["rows"])

        # Retries after deletion return the original receipts without restoring income.
        self.receipt(self.owner, create, key, 1)
        self.receipt(self.owner, edit, key, 2)
        self.post(self.owner, "snapshot", query | {"known": known(query, deleted)}, 204)

    def test_extra_income_owner_correction_and_member_deletion(self):
        create = self.shared | income() | {"kind": "extra", "cents": "15000"}
        del create["description"]
        key = create["id"]
        self.receipt(self.member, create, key, 1)
        edit = create | self.scope | {"action": "updateIncome", "requestId": uid(),
                                      "expectedVersion": 1, "cents": "10000"}
        self.receipt(self.owner, edit, key, 2)
        statement = self.snapshot(self.member, self.shared | APRIL)["statement"]
        self.assertTrue(statement["extraCents"] == "10000" and statement["salaryCents"] == "0")
        row = statement["rows"][0]
        self.assertTrue(row["author"] == "you" and row["canEdit"] and row["description"] is None)
        remove = self.shared | {"action": "deleteIncome", "id": key, "expectedVersion": 2,
                                "requestId": uid()}
        self.receipt(self.member, remove, key, None)
        self.assertTrue(self.snapshot(self.owner, self.scope | SUMMARY)["cashCents"] == "0")

    def test_owner_preview_confirmation_and_stale_review(self):
        proposal = {"action": "previewOpening", "date": "2024-04-01", "cents": "-500"}
        self.post(self.member, "write", self.shared | proposal, 403)

        def review():
            preview = self.post(self.owner, "write", self.scope | proposal)
            self.assertEqual(preview["version"], 0)
            self.assertTrue(isinstance(preview["revision"], str))
            command = proposal | {"action": "setOpening", "requestId": uid(),
                                  "expectedVersion": preview["version"],
                                  "revision": preview["revision"], "today": preview["today"]}
            return preview, command

        preview, command = review()
        self.assertTrue(preview["currentCents"] == "0" and preview["proposedCents"] == "-500")
        self.post(self.member, "write", self.shared | command, 403)
        self.expense(self.member, self.home)
        self.post(self.owner, "write", self.scope | command, 409)
        fresh, command = review()
        self.assertTrue(fresh["currentCents"] == "-2505" and fresh["proposedCents"] == "-3005")
        self.post(self.owner, "write", self.scope | command | {"today": "2020-01-01"}, 409)
        self.receipt(self.owner, self.scope | command, self.home, 1)
        self.receipt(self.owner, self.scope | command, self.home, 1)
        self.post(self.owner, "write", self.scope | command | {"cents": "0"}, 409)
        saved = self.snapshot(self.member, self.shared | SUMMARY)
        self.assertTrue(saved["cashCents"] == "-3005" and saved["opening"]["assumed"] is False)
        self.assertTrue(saved["opening"]["cents"] == "-500" and saved["opening"]["version"] == 1)

    def test_member_cannot_change_owner_income(self):
        create = self.scope | income()
        self.receipt(self.owner, create, create["id"], 1)
        edit = create | self.shared | {"action": "updateIncome", "requestId": uid(),
                                      "expectedVersion": 1, "cents": "1"}
        self.post(self.member, "write", edit, 403)
        remove = self.shared | {"action": "deleteIncome", "requestId": uid(),
                                "id": create["id"], "expectedVersion": 1}
        self.post(self.member, "write", remove, 403)
        statement = self.snapshot(self.member, self.shared | APRIL)["statement"]
        self.assertTrue(statement["closingCents"] == "200000")
        row = statement["rows"][0]
        self.assertTrue(row["version"] == 1 and row["canEdit"] is False)
        self.assertTrue(row["author"] == "owner" and self.owner_id not in str(row))

    def test_revocation_precedes_unchanged_response_and_replay(self):
        create = self.shared | income()
        self.receipt(self.member, create, create["id"], 1)
        query = self.shared | SUMMARY
        previous = known(query, self.snapshot(self.member, query))
        poll = query | {"known": previous}
        self.post(self.member, "snapshot", poll, 204)
        self.remove_member()
        self.post(self.member, "snapshot", poll, 403)
        self.post(self.member, "write", create, 403)
        self.post(self.member, "write", self.shared | income(), 403)
        saved = self.snapshot(self.owner, self.scope | SUMMARY)
        self.assertTrue(saved["cashCents"] == "200000")


if __name__ == "__main__":
    unittest.main(verbosity=2)
