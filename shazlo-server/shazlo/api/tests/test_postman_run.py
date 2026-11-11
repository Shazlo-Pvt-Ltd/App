"""Run the Postman collection's own requests and test scripts against the real server code.

Postman itself needs Firebase tokens, which a test cannot get. So this plays the part of
Postman: it takes folders 1 and 6 to 9 of postman/shazlo-core.postman_collection.json (public
calls, catalog and feed, closets, cart, orders), fills in the {{variables}}, sends each request
through Django's test client with fake Firebase tokens for customer A, customer B and a guest, and
runs each request's test script with a small stand-in for Postman's `pm` object
(postman_shim.js, needs Node). A failing script means the collection and the server disagree.

Skipped, with the reason:
- folders 0 to 5 and 10: they talk to Google (sign-in, sign-up, delete account); here the three
  people already exist.
- publicConfig: it lists the sign-in methods, and these tests have to allow phone sign-in to mint
  their fake tokens, so it would not show the production default.
"""

import json
import re
import shutil
import subprocess
import uuid
from io import StringIO
from pathlib import Path
from typing import Any

import pytest
from django.core.management import call_command
from django.test import Client

from shazlo.auth.tests.customers import make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.users.models import ServiceablePincode, UserProfile

ROOT = Path(__file__).resolve().parents[3]  # shazlo-server
COLLECTION = json.loads((ROOT / "postman/shazlo-core.postman_collection.json").read_text("utf-8"))
SHIM = Path(__file__).with_name("postman_shim.js")
FOLDERS = ("1.", "6.", "7.", "8.", "9.")
SKIPPED_REQUESTS = ("publicConfig",)
# The message every unexpected server error is masked with (shazlo/api/extensions.py).
UNEXPECTED = '"message": "Unexpected error"'

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.skipif(shutil.which("node") is None, reason="Node is needed to run the scripts"),
]


def requests_in(folder: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for item in folder["item"]:
        out += requests_in(item) if "item" in item else [item]
    return out


def script_of(request: dict[str, Any], kind: str) -> str:
    return "\n".join(
        line
        for event in request.get("event", [])
        if event["listen"] == kind
        for line in event["script"]["exec"]
    )


def run_script(script: str, status: int, body: str, variables: dict[str, str]) -> dict[str, Any]:
    if not script:
        return {"tests": [], "variables": {}}
    node = shutil.which("node")  # the full path, so no partial executable name is run
    assert node is not None
    done = subprocess.run(  # noqa: S603 - our own fixed command, not user input
        [node, str(SHIM)],
        input=json.dumps(
            {"script": script, "status": status, "body": body, "variables": variables}
        ),
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    result: dict[str, Any] = json.loads(done.stdout)
    return result


def fill(text: str, variables: dict[str, str]) -> str:
    text = re.sub(r"\{\{\$guid\}\}", lambda _: str(uuid.uuid4()), text)
    return re.sub(r"\{\{([^}]+)\}\}", lambda m: str(variables.get(m.group(1), m.group(0))), text)


def test_the_collections_own_scripts_pass_against_the_real_server(
    firebase: FirebaseKit, settings: Any
) -> None:
    ServiceablePincode.objects.create(pincode="380015", area="Satellite")
    call_command("seed_demo_catalog", "--allow-non-debug", "--count", "60", stdout=StringIO())
    a_user, a_token = make_customer(firebase, "Asha")
    b_user, b_token = make_customer(firebase, "Bela")
    _, guest_token = make_guest(firebase)
    for user in (a_user, b_user):
        UserProfile.objects.create(user=user)

    variables = {v["key"]: v["value"] for v in COLLECTION["variable"]}
    variables.update(id_token=a_token, token_b=b_token, guest_token=guest_token, base_url="")
    client = Client()
    failures: list[str] = []
    ran = tests_run = 0

    for folder in COLLECTION["item"]:
        if not folder["name"].startswith(FOLDERS):
            continue
        for request in requests_in(folder):
            if any(skip in request["name"] for skip in SKIPPED_REQUESTS):
                continue
            before = run_script(script_of(request, "prerequest"), 0, "", variables)
            variables.update(before["variables"])
            failures += [  # a broken pre-request script (it sets variables) must not go unseen
                f"{folder['name'][:3]} {request['name']}: pre-request: {t['name']}: {t['error']}"
                for t in before["tests"]
                if not t["passed"]
            ]

            spec = request["request"]
            auth = spec.get("auth", COLLECTION["auth"])
            headers: dict[str, Any] = {}
            if auth["type"] == "bearer":
                token = fill(auth["bearer"][0]["value"], variables)
                headers["HTTP_AUTHORIZATION"] = f"Bearer {token}"

            if spec.get("body", {}).get("mode") == "graphql":
                graph = spec["body"]["graphql"]
                payload = {
                    "query": graph["query"],
                    "variables": json.loads(fill(graph["variables"], variables)),
                }
                response = client.post(
                    "/graphql", data=json.dumps(payload), content_type="application/json", **headers
                )
            else:
                path = fill(spec["url"]["raw"], variables)
                response = client.get(path, **headers)

            body = response.content.decode()
            # A crash is a failure whatever the request's own script checks: a script asserting
            # `data.order === null` would otherwise pass on a field that failed with a 500 inside.
            if response.status_code >= 500 or UNEXPECTED in body:
                failures.append(f"{folder['name'][:3]} {request['name']}: server error: {body}")
            result = run_script(script_of(request, "test"), response.status_code, body, variables)
            variables.update(result["variables"])
            ran += 1
            for test in result["tests"]:
                tests_run += 1
                if not test["passed"]:
                    failures.append(
                        f"{folder['name'][:3]} {request['name']}: {test['name']}: {test['error']}"
                    )

    assert ran > 80 and tests_run > 90, (ran, tests_run)
    assert not failures, "\n" + "\n".join(failures)


def test_the_shim_never_passes_an_assertion_it_cannot_check() -> None:
    """The stand-in used to read an unknown assertion (.true, .ok, .exist, .empty) as
    `undefined`, which never throws, so a false assertion passed; and `.not.include` on
    undefined passed too. Real Chai fails all of these."""
    false_ones = [
        "pm.expect(false).to.be.true",
        "pm.expect(null).to.be.ok",
        "pm.expect(undefined).to.exist",
        "pm.expect([]).to.not.be.empty",
        "pm.expect(undefined).to.not.include(1)",
        "pm.expect(undefined).to.not.match(/x/)",
    ]
    true_ones = [
        "pm.expect({a: 1}).to.eql({a: 1})",
        "pm.expect([1]).to.not.include(2)",
        "pm.expect('abc').to.match(/b/)",
        "pm.expect(3).to.be.a('number')",
        "pm.expect(undefined).to.be.undefined",
    ]
    script = "\n".join(
        f"pm.test({json.dumps(line)}, () => {line});" for line in false_ones + true_ones
    )
    result = run_script(script, 200, "{}", {})
    passed = {t["name"] for t in result["tests"] if t["passed"]}
    assert passed == set(true_ones)
