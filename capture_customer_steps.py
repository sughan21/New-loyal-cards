import subprocess, tempfile, time, json, urllib.request, asyncio, websockets, base64, os, sys

PORT = 8089
CDP_PORT = 9222
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
ARTIFACT_DIR = r"C:\Users\SUGHAN RITHVIK K\.gemini\antigravity\brain\31d8e133-9290-4cf3-bd2a-8da7bcd2865f"
DOCS_DIR = os.path.join(os.getcwd(), "docs", "guide_images")
os.makedirs(DOCS_DIR, exist_ok=True)

server_proc = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)])
time.sleep(1.5)

tmp_profile = tempfile.mkdtemp()
chrome_cmd = [
    CHROME_PATH,
    f"--remote-debugging-port={CDP_PORT}",
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    f"--user-data-dir={tmp_profile}",
    "about:blank"
]
chrome_proc = subprocess.Popen(chrome_cmd)
time.sleep(2)

async def cdp_call(ws, method, params=None, msg_id=[1]):
    cid = msg_id[0]
    msg_id[0] += 1
    req = {"id": cid, "method": method, "params": params or {}}
    await ws.send(json.dumps(req))
    while True:
        resp = await ws.recv()
        data = json.loads(resp)
        if data.get("id") == cid:
            return data.get("result", {})

async def capture_all():
    resp = urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json").read()
    tabs = json.loads(resp.decode("utf-8"))
    tab = next(t for t in tabs if t.get("type") == "page")
    ws_url = tab["webSocketDebuggerUrl"]

    async with websockets.connect(ws_url, max_size=100_000_000) as ws:
        await cdp_call(ws, "Page.enable")
        await cdp_call(ws, "Runtime.enable")
        
        # Emulate high-end modern smartphone (412 x 915 @ 2x DPI)
        await cdp_call(ws, "Emulation.setDeviceMetricsOverride", {
            "width": 412,
            "height": 915,
            "deviceScaleFactor": 2.0,
            "mobile": True
        })

        async def save_screenshot(filename, clip=None):
            params = {"format": "png"}
            if clip: params["clip"] = clip
            res = await cdp_call(ws, "Page.captureScreenshot", params)
            img_bytes = base64.b64decode(res["data"])
            p_art = os.path.join(ARTIFACT_DIR, filename)
            p_doc = os.path.join(DOCS_DIR, filename)
            with open(p_art, "wb") as f:
                f.write(img_bytes)
            with open(p_doc, "wb") as f:
                f.write(img_bytes)
            print(f"  [OK] Saved {filename} ({len(img_bytes)} bytes)")

        # -------------------------------------------------------------
        # STEP 1: Download & Install Portal
        # -------------------------------------------------------------
        print("\n--- Capturing Step 1: Download Portal ---")
        await cdp_call(ws, "Page.navigate", {"url": f"http://127.0.0.1:{PORT}/download.html"})
        await asyncio.sleep(2)
        await save_screenshot("step1_download_app.png")

        # -------------------------------------------------------------
        # STEP 2: Customer Sign In & Registration Screen
        # -------------------------------------------------------------
        print("\n--- Capturing Step 2: Sign In / Registration ---")
        await cdp_call(ws, "Page.navigate", {"url": f"http://127.0.0.1:{PORT}/index.html"})
        await asyncio.sleep(2)
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": """
                window.customerApp.currentUser = null;
                window.customerApp.render();
                document.getElementById('loginPhone').value = '9698970896';
                document.getElementById('loginPassword').value = '••••••••';
            """
        })
        await asyncio.sleep(0.5)
        await save_screenshot("step2_sign_in.png")

        # -------------------------------------------------------------
        # STEP 3: Active Digital VIP Loyalty Card (4/11 Ticks)
        # -------------------------------------------------------------
        print("\n--- Capturing Step 3: VIP Loyalty Pass ---")
        user_4 = {
            "name": "Sughan",
            "phone": "9698970896",
            "memberId": "GP-20360",
            "stamps": 4,
            "giftsEarned": 1,
            "history": [
                { "date": "19 Nov, 12:09", "note": "Store Purchase - Tick #4 of 11 Collected", "type": "stamp" },
                { "date": "17 Nov, 06:25", "note": "Store Purchase - Tick #3 of 11", "type": "stamp" },
                { "date": "12 Nov, 07:27 PM", "note": "Store Purchase - Tick #2 of 11 Collected", "type": "stamp" },
                { "date": "18 Oct, 20:55", "note": "Welcome Purchase - Tick #1 Collected", "type": "stamp" },
                { "date": "18 Oct 2026", "note": "Joined Loyalty Reward (11-Tick Pass)", "type": "joined" }
            ]
        }
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": f"""
                window.customerApp.currentUser = {json.dumps(user_4)};
                window.customerApp.render();
                window.scrollTo(0, 0);
            """
        })
        await asyncio.sleep(1)
        await save_screenshot("step3_loyalty_card.png")

        # -------------------------------------------------------------
        # STEP 4: Live In-Store Camera Scanner Modal
        # -------------------------------------------------------------
        print("\n--- Capturing Step 4: Camera Scanner Modal ---")
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": """
                const m = document.getElementById('scannerModal');
                if (m) {
                    m.classList.add('active');
                    m.style.setProperty('display', 'flex', 'important');
                }
            """
        })
        await asyncio.sleep(0.6)
        await save_screenshot("step4_scanner.png")

        # -------------------------------------------------------------
        # STEP 5: Store Counter QR Action Modal
        # -------------------------------------------------------------
        print("\n--- Capturing Step 5: Store Counter QR Action ---")
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": """
                document.getElementById('scannerModal').style.setProperty('display', 'none', 'important');
                const sm = document.getElementById('storeScanModal');
                if (sm) {
                    sm.classList.add('active');
                    sm.style.setProperty('display', 'flex', 'important');
                    document.getElementById('scanLoggedInContent').style.display = 'block';
                    document.getElementById('scanGuestContent').style.display = 'none';
                    document.getElementById('scanUserName').textContent = 'Sughan';
                    document.getElementById('scanUserTicks').textContent = '4 of 11 Ticks Collected';
                }
            """
        })
        await asyncio.sleep(0.6)
        await save_screenshot("step5_store_qr_action.png")

        # -------------------------------------------------------------
        # STEP 6: Rewards Milestone (50% OFF Unlocked at 8 Ticks)
        # -------------------------------------------------------------
        print("\n--- Capturing Step 6: 50% OFF Milestone ---")
        user_8 = {
            "name": "Sughan",
            "phone": "9698970896",
            "memberId": "GP-20360",
            "stamps": 8,
            "giftsEarned": 1,
            "history": [
                { "date": "24 Nov, 13:10", "note": "Store Purchase - Tick #8 of 11 (⚡ 50% OFF Unlocked!)", "type": "stamp" },
                { "date": "22 Nov, 11:20", "note": "Store Purchase - Tick #5 of 11 (🏷️ 20% OFF Unlocked!)", "type": "stamp" },
                { "date": "18 Oct 2026", "note": "Joined Loyalty Reward", "type": "joined" }
            ]
        }
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": f"""
                document.getElementById('storeScanModal').style.setProperty('display', 'none', 'important');
                window.customerApp.currentUser = {json.dumps(user_8)};
                window.customerApp.render();
                window.scrollTo(0, 0);
            """
        })
        await asyncio.sleep(1)
        await save_screenshot("step6_milestone_unlocked.png")

        # -------------------------------------------------------------
        # STEP 7: Free Gift Voucher Claim Modal (11/11 Ticks)
        # -------------------------------------------------------------
        print("\n--- Capturing Step 7: Free Gift Voucher Modal ---")
        user_11 = {
            "name": "Sughan",
            "phone": "9698970896",
            "memberId": "GP-20360",
            "stamps": 11,
            "giftsEarned": 1,
            "history": []
        }
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": f"""
                window.customerApp.currentUser = {json.dumps(user_11)};
                window.customerApp.render();
                window.customerApp.openGiftVoucherModal();
            """
        })
        await asyncio.sleep(0.8)
        await save_screenshot("step7_gift_voucher_claim.png")

        # -------------------------------------------------------------
        # STEP 8: Customer Profile Editing (Name & Locked Phone)
        # -------------------------------------------------------------
        print("\n--- Capturing Step 8: Customer Profile Editing ---")
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": """
                const gvm = document.getElementById('giftVoucherModal');
                if (gvm) gvm.style.setProperty('display', 'none', 'important');
                window.customerApp.openSettingsModal();
                const pc = document.querySelector('.setting-profile-card');
                if (pc) pc.scrollIntoView({ behavior: 'instant', block: 'center' });
            """
        })
        await asyncio.sleep(0.8)
        await save_screenshot("step8_customer_profile.png")

        # -------------------------------------------------------------
        # STEP 9: Google Review Banner on Pass
        # -------------------------------------------------------------
        print("\n--- Capturing Step 9: Google Review Card ---")
        await cdp_call(ws, "Runtime.evaluate", {
            "expression": """
                window.customerApp.closeAllModals();
                const gr = document.getElementById('customerGoogleReviewBtn');
                if (gr) gr.scrollIntoView({ behavior: 'instant', block: 'center' });
            """
        })
        await asyncio.sleep(0.8)
        await save_screenshot("step9_google_review.png")

    print("\n✅ ALL 9 CUSTOMER APP STEP IMAGES SAVED SUCCESSFULLY!")

try:
    asyncio.run(capture_all())
finally:
    chrome_proc.terminate()
    server_proc.terminate()
