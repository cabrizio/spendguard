"""003 FR-017 helpers: read local Mailpit and confirm an owner with an emailed code."""
import json
import re
import time
import urllib.parse
import urllib.request

from session import APP

MAILPIT = "http://127.0.0.1:54324/api/v1"


def mail_messages(to):
    """Local messages to `to`, newest first."""
    query = urllib.parse.quote(f"to:{to}")
    with urllib.request.urlopen(f"{MAILPIT}/search?query={query}") as response:
        return json.load(response)["messages"]


def mail_ids(to):
    return {m["ID"] for m in mail_messages(to)}


def inbox(*addresses):
    """Message IDs already delivered to each address. Pass to `mail` as `before`."""
    return {address: mail_ids(address) for address in addresses}


def mail(to, subject_contains, before):
    """Text of a new message to `to` with a matching subject.

    `before` is an `inbox()` snapshot taken before the action. Matching on
    unseen IDs, not timestamps, tolerates clock skew between the host and the
    Mailpit container.
    """
    seen = before.get(to, set())
    for _ in range(300):
        for message in mail_messages(to):
            if message["ID"] not in seen and subject_contains in message["Subject"]:
                with urllib.request.urlopen(f"{MAILPIT}/message/{message['ID']}") as full:
                    return json.load(full)["Text"]
        time.sleep(1)
    raise AssertionError(f"No '{subject_contains}' email within five minutes")


def step_up(page, email):
    """Give this page's session a 10-minute step-up grant through the app."""
    before = inbox(email)
    action = f"{APP}/invitations/action"
    response = page.request.post(action, headers={"Origin": APP}, max_redirects=0,
                                 data={"action": "requestCode"})
    assert response.status == 204, f"requestCode returned {response.status}"
    code = re.search(r"\b(\d{6})\b", mail(email, "confirmation code", before)).group(1)
    response = page.request.post(action, headers={"Origin": APP}, max_redirects=0,
                                 data={"action": "verifyCode", "code": code})
    assert response.status == 204, f"verifyCode returned {response.status}"
