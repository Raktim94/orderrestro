#!/usr/bin/env python3
"""Prepare a freshly seeded CI database for order_flow.py and kiosk_flow.py.

Creates the three staff logins and switches the kiosk on. Prints the kiosk URL.
Only for throwaway databases: the password is the public demo one.
"""
import json
import os
import urllib.request
from http.cookiejar import CookieJar

STAFF = os.environ.get("STAFF_URL", "http://localhost:1995")
BRANCH = "demo-branch"
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))


def call(path, body=None):
    request = urllib.request.Request(
        f"{STAFF}/api/v1{path}",
        data=None if body is None else json.dumps(body).encode(),
        headers={"content-type": "application/json", "origin": STAFF},
    )
    with opener.open(request) as response:
        return json.load(response)


call("/auth/login", {"email": "owner@demo.local", "password": "Password123!"})
roles = {role["name"]: role["id"] for role in call("/users/roles")}
for role in ("WAITER", "KITCHEN_STAFF", "CASHIER"):
    call("/users", {"name": f"CI {role}", "email": f"{role.lower()}@ui.local",
                    "password": "Password123!", "roleId": roles[role], "branchIds": [BRANCH]})
print(f"{STAFF}/kiosk/{call(f'/settings/kiosk/enable?branchId={BRANCH}', {})['kioskToken']}")
