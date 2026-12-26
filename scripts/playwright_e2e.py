import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

PORT = 4099
BASE_URL = f"http://127.0.0.1:{PORT}"
REPORT_DIR = Path("reports/playwright")
REPORT_DIR.mkdir(parents=True, exist_ok=True)

env = os.environ.copy()
env["API_PORT"] = str(PORT)
env["ENABLE_ORDER_SIMULATOR"] = "false"

proc = subprocess.Popen(
    ["C:\\Program Files\\nodejs\\node.exe", "node_modules/tsx/dist/cli.mjs", "apps/api/src/index.ts"],
    env=env,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
)

def wait_ready(timeout=20):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(f"{BASE_URL}/ready", timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.3)
    return False

console_errors = []
try:
    assert wait_ready(), "API server did not become ready on port 4099"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        page = context.new_page()
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

        # 1. Auth screen renders hero image & logo
        page.goto(BASE_URL, wait_until="networkidle")
        assert page.locator("#auth-screen").is_visible()
        assert page.locator("img.auth-hero-img").is_visible()
        page.screenshot(path=str(REPORT_DIR / "01_auth_desktop.png"))

        # 2. Quick profile login (real POST /api/eval/token)
        page.click("#tab-guest")
        page.click("#guest-form button[type='submit']")
        page.wait_for_selector("#app-shell:not([hidden])", timeout=10000)

        # 3. Home dashboard loads with empty cart panel hidden
        page.wait_for_selector("#home-greeting")
        assert page.locator("#cart-panel").is_hidden(), "Cart panel should stay hidden when empty"
        page.wait_for_timeout(1200)
        page.screenshot(path=str(REPORT_DIR / "02_home_dashboard.png"))

        # 4. Explore restaurants loads real cards
        page.click("button[data-section='explore']")
        page.wait_for_selector(".rest-card", timeout=10000)
        assert page.locator(".rest-card").count() > 0
        page.screenshot(path=str(REPORT_DIR / "03_explore_restaurants.png"))

        # 5. Open menu and add a real safe dish -> Order Summary appears
        page.locator(".rest-card button:has-text('View Menu')").first.click()
        page.wait_for_selector(".dish-card button:has-text('+ Add')", timeout=10000)
        page.locator(".dish-card button:has-text('+ Add')").first.click()
        page.wait_for_selector("#cart-panel:not([hidden])", timeout=10000)
        assert page.locator("#cart-hero").is_visible()
        page.screenshot(path=str(REPORT_DIR / "04_order_summary_with_photo.png"))

        # 6. Profile & Safety screen renders hero card & allergen chips
        page.click("button[data-section='profile']")
        page.wait_for_selector("#profile-allergen-chips .allergen-chip")
        page.screenshot(path=str(REPORT_DIR / "05_profile_safety.png"))

        # 7. Mobile viewport check (390x844)
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(300)
        assert page.locator(".mobile-nav").is_visible()
        page.screenshot(path=str(REPORT_DIR / "06_mobile_view.png"))

        browser.close()

    summary = {
        "status": "PASS",
        "consoleErrors": console_errors,
        "screenshots": sorted(str(f) for f in REPORT_DIR.glob("*.png")),
    }
    print(json.dumps(summary, indent=2))
    assert len(console_errors) == 0, f"Console errors found: {console_errors}"
finally:
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except Exception:
        proc.kill()
