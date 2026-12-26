/* ==========================================================================
   GOLDEN PERKS - LOYALTY CARD APPLICATION LOGIC (11-TICK MILESTONE REWARD SYSTEM)
   Milestones:
   - Stamp #5:  20% OFF Offer
   - Stamp #8:  50% OFF Offer
   - Stamp #11: Grand FREE GIFT (Resets card for next cycle)
   ========================================================================== */

if (typeof window !== 'undefined' && window.__LOYALTY_APP_CLASS_DEFINED__) {
  console.log("LoyaltyApp already defined, skipping duplicate execution.");
} else {
  if (typeof window !== 'undefined') window.__LOYALTY_APP_CLASS_DEFINED__ = true;

const MAX_STAMPS = 11; // 11 loyalty tick boxes!
const MILESTONE_20_OFF = 5;
const MILESTONE_50_OFF = 8;
const MILESTONE_FREE_GIFT = 11;

// --- Storage Keys ---
const APP_STORAGE_KEY_USERS = 'golden_loyalty_users_v3_6ticks';
const APP_STORAGE_KEY_CURRENT = 'golden_loyalty_current_user_v3';
const APP_STORAGE_KEY_PROFILE = 'golden_loyalty_active_session_profile_v3';
const APP_STORAGE_KEY_OWNER = 'golden_loyalty_owner_session_v3';
const APP_STORAGE_KEY_STORE = 'golden_loyalty_store_config_v3';

const DEFAULT_STORE = {
  name: "Loyalty Reward",
  branch: "Main Store",
  rewardTitle: "Free Signature Reward or Gourmet Item",
  storeCode: "LOYALTY-REWARD-STORE-TOKEN-2026"
};

// Known mock demo customer phone numbers & automation accounts to purge
const MOCK_DEMO_PHONES = [
  "9876543211",
  "9999988888",
  "9990001111",
  "9840112233",
  "9840123456",
  "6369095106",
  "test_check_cols"
];
const DEFAULT_USERS = [];

const API_BASE_URL = (function() {
  if (window.location.protocol.startsWith('http') && 
      !window.location.hostname.includes('androidplatform.net')) {
    return window.location.origin;
  }
  return window.location.origin || "http://localhost:8085";
})();

const HAS_LOCAL_API_HOST = (typeof window !== 'undefined') && (
  window.location.port === '8085' ||
  window.location.hostname.includes('trycloudflare.com')
);
let localApiUnavailable = !HAS_LOCAL_API_HOST;

class LoyaltyApp {
  constructor() {
    this.users = [];
    this.currentUser = null;
    this.storeConfig = { ...DEFAULT_STORE };
    this.html5QrCode = null;
    this.isScanning = false;
    this.currentCameraFacing = "environment";
    this.lastScanTimestamp = 0;
    this.activeAuthTab = 'login';
    this.customerResetOtp = '';
    this.customerResetPhone = '';
    this.repeatApprovalPollTimer = null;
    this.appVersion = (typeof window !== 'undefined' && window.AndroidBridge && typeof window.AndroidBridge.getAppVersionName === 'function')
      ? window.AndroidBridge.getAppVersionName()
      : "1.6.28";
    this.versionCode = (typeof window !== 'undefined' && window.AndroidBridge && typeof window.AndroidBridge.getAppVersionCode === 'function')
      ? Number(window.AndroidBridge.getAppVersionCode())
      : 57;
    this.latestUpdateInfo = null;

    if (typeof window !== 'undefined') {
      window.loyaltyApp = this;
      window.customerApp = this;
    }

    this.init();
  }

  init() {
    window.addEventListener('loyalty-auth-expired', () => {
      if (this.currentUser) {
        this.showToast("Please sign in again to keep your loyalty pass safe.", "info");
        this.customerLogout(true);
      }
    });
    if ('scrollRestoration' in history) {
      try { history.scrollRestoration = 'manual'; } catch (e) {}
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    this.loadState();
    this.bindEvents();
    this.setupPhoneInputConstraints();
    this.setupBackNavigation();
    this.setupSupabaseAuthListener();
    this.setupPWA();
    this.setupCardParallax();
    this.render();
    this.checkUrlForStoreScan();
    this.syncWithServer();
    this.setupRealtimeCustomerSync();
    this.setupOfflineSync();
    this.checkForAppUpdates(false);
    setTimeout(() => this.checkForAppUpdates(false), 1200);
    setTimeout(() => this.checkForAppUpdates(false), 3000);

    // Ensure native bridge persistent session is restored if bridge attached slightly after sync
    if (!this.currentUser && typeof window !== 'undefined') {
      setTimeout(() => {
        if (!this.currentUser && window.AndroidBridge && window.AndroidBridge.getPersistentSessionPhone) {
          try {
            const bPhone = window.AndroidBridge.getPersistentSessionPhone();
            const bProf = window.AndroidBridge.getPersistentSessionProfile();
            if (bPhone && !MOCK_DEMO_PHONES.includes(bPhone)) {
              if (bProf) {
                try { this.currentUser = JSON.parse(bProf); } catch (e) {}
              }
              if (!this.currentUser) {
                this.currentUser = this.users.find(u => u.phone === bPhone) || {
                  phone: bPhone,
                  name: 'Valued Customer',
                  stamps: 0,
                  giftsEarned: 0,
                  memberId: 'GP-' + Math.floor(10000 + Math.random() * 90000),
                  history: []
                };
              }
              localStorage.setItem(APP_STORAGE_KEY_CURRENT, this.currentUser.phone);
              localStorage.setItem(APP_STORAGE_KEY_PROFILE, JSON.stringify(this.currentUser));
              this.render();
            }
          } catch (e) {}
        }
      }, 250);
    }

    // Auto-detect and record device name if not already saved
    if (this.currentUser && (!this.currentUser.deviceName || this.currentUser.deviceName === 'Mobile Device')) {
      if (window.detectDeviceName) {
        window.detectDeviceName().then(dev => {
          if (dev && dev !== this.currentUser.deviceName) {
            this.currentUser.deviceName = dev;
            this.saveCurrentUser();
          }
        });
      }
    }

    // Auto-record installed app version & build code on customer profile for store owner tracking
    if (this.currentUser && (this.currentUser.appVersion !== this.appVersion || !this.currentUser.appVersion)) {
      this.currentUser.appVersion = this.appVersion;
      this.currentUser.versionCode = this.versionCode;
      this.saveCurrentUser();
    }
  }

  setupOfflineSync() {
    // Clear any stale offline flags on startup
    localStorage.removeItem('offline_pending_sync');

    window.addEventListener('online', () => {
      this.syncOfflineQueue();
    });

    // Check periodically for network reconnection only if an offline sync is truly queued
    setInterval(() => {
      if (navigator.onLine && localStorage.getItem('offline_pending_sync') === 'true') {
        this.syncOfflineQueue();
      }
    }, 15000);
  }

  async syncOfflineQueue() {
    if (localStorage.getItem('offline_pending_sync') !== 'true') return;
    localStorage.removeItem('offline_pending_sync'); // Clear immediately to prevent repeat triggers
    try {
      let ok = false;
      if (this.currentUser) {
        ok = await this.pushUserToServer(this.currentUser);
      } else if (this.users.length > 0) {
        ok = await this.pushUserToServer(this.users);
      }
      if (ok) this.showToast("Back online. Your changes are saved.", "success");
    } catch (e) {
      // Offline still pending
    }
  }

  // --- State Persistence ---
  loadState() {
    const storedUsers = localStorage.getItem(APP_STORAGE_KEY_USERS);
    if (storedUsers) {
      try {
        let loaded = JSON.parse(storedUsers);
        // Only keep real registered/login customers, strictly exclude system records and mock demo names
        this.users = Array.isArray(loaded) ? loaded.filter(u => u && u.phone && !String(u.phone).startsWith('__') && String(u.phone).trim() !== '__APP_CONFIG_VERSION__' && !MOCK_DEMO_PHONES.includes(u.phone)) : [];
        // Purge any repeated login audit records from stamp history & sanitize legacy strings
        this.users.forEach(u => {
          if (Array.isArray(u.history)) {
            u.history = u.history.filter(h => h.type !== 'login');
            u.history.forEach(item => {
              if (item && typeof item.note === 'string' && item.note.includes('of 6')) {
                item.note = item.note.replace(/of 6 Collected/g, 'of 11 Collected')
                                     .replace(/\(Tick #1 of 6\)/g, '(Tick #1 of 11)')
                                     .replace(/of 6/g, 'of 11');
              }
            });
          }
        });
      } catch (e) {
        this.users = [];
      }
    } else {
      this.users = [];
    }

    const storedStore = localStorage.getItem(APP_STORAGE_KEY_STORE);
    if (storedStore) {
      try {
        this.storeConfig = { ...DEFAULT_STORE, ...JSON.parse(storedStore) };
      } catch (e) {
        this.storeConfig = { ...DEFAULT_STORE };
      }
    }

    // --- Permanent Customer Login Session Persistence ---
    // The customer stays logged in permanently across app restarts, APK updates, and cache clears.
    // The customer should ONLY be logged out if they explicitly tap the "Sign Out" button.
    let currentPhone = localStorage.getItem(APP_STORAGE_KEY_CURRENT);
    let storedProfile = null;

    try {
      const rawProf = localStorage.getItem(APP_STORAGE_KEY_PROFILE);
      if (rawProf) storedProfile = JSON.parse(rawProf);
    } catch (e) {
      storedProfile = null;
    }

    // Recover from native Android SharedPreferences if web storage was cleared or reloaded
    if (window.AndroidBridge) {
      try {
        if (!currentPhone && window.AndroidBridge.getPersistentSessionPhone) {
          const nativePhone = window.AndroidBridge.getPersistentSessionPhone();
          if (nativePhone && nativePhone.trim().length > 0) {
            currentPhone = nativePhone.trim();
          }
        }
        if (!storedProfile && window.AndroidBridge.getPersistentSessionProfile) {
          const nativeProf = window.AndroidBridge.getPersistentSessionProfile();
          if (nativeProf && nativeProf.trim().length > 0) {
            try {
              storedProfile = JSON.parse(nativeProf);
            } catch (err) {}
          }
        }
      } catch (err) {
        console.warn("Native bridge session recovery check:", err);
      }
    }

    if (currentPhone && MOCK_DEMO_PHONES.includes(currentPhone)) currentPhone = null;
    if (storedProfile && MOCK_DEMO_PHONES.includes(storedProfile.phone)) storedProfile = null;

    const sessionPhone = currentPhone || (storedProfile ? storedProfile.phone : null);

    if (sessionPhone) {
      let matchedUser = this.users.find(u => u.phone === sessionPhone);
      if (matchedUser && storedProfile) {
        this.currentUser = { ...storedProfile, ...matchedUser };
      } else if (matchedUser) {
        this.currentUser = matchedUser;
      } else if (storedProfile) {
        this.currentUser = storedProfile;
        this.users.push(this.currentUser);
      } else {
        // Fallback user object until cloud sync completes in background
        this.currentUser = {
          phone: sessionPhone,
          name: 'Valued Customer',
          stamps: 0,
          giftsEarned: 0,
          memberId: 'GP-' + Math.floor(10000 + Math.random() * 90000),
          history: [],
          lastStampDate: new Date().toLocaleDateString('en-CA'),
          createdAt: new Date().toLocaleDateString('en-GB')
        };
        this.users.push(this.currentUser);
      }

      // Reinforce session in all storage backends (NEVER remove it in loadState)
      try {
        localStorage.setItem(APP_STORAGE_KEY_CURRENT, this.currentUser.phone);
        localStorage.setItem(APP_STORAGE_KEY_PROFILE, JSON.stringify(this.currentUser));
        localStorage.setItem('golden_loyalty_is_logged_in', 'true');
        if (window.AndroidBridge && window.AndroidBridge.savePersistentSession) {
          window.AndroidBridge.savePersistentSession(this.currentUser.phone, JSON.stringify(this.currentUser));
        }
      } catch (e) {}
    } else {
      this.currentUser = null;
    }
  }

  saveUsers() {
    localStorage.setItem(APP_STORAGE_KEY_USERS, JSON.stringify(this.users));
    this.pushUserToServer(this.currentUser || this.users);
  }

  saveCurrentUser() {
    if (this.currentUser) {
      const idx = this.users.findIndex(u => u.phone === this.currentUser.phone);
      if (idx !== -1) {
        this.users[idx] = this.currentUser;
        this.saveUsers();
      } else {
        this.users.push(this.currentUser);
        this.saveUsers();
      }

      // Permanent Customer Session Persistence across Web Storage and Android/iOS Native Storage (never cache password locally)
      try {
        const safeSessionProfile = { ...this.currentUser };
        delete safeSessionProfile.password;
        localStorage.setItem(APP_STORAGE_KEY_CURRENT, this.currentUser.phone);
        localStorage.setItem(APP_STORAGE_KEY_PROFILE, JSON.stringify(safeSessionProfile));
        localStorage.setItem('golden_loyalty_is_logged_in', 'true');
        if (window.AndroidBridge && window.AndroidBridge.savePersistentSession) {
          window.AndroidBridge.savePersistentSession(this.currentUser.phone, JSON.stringify(safeSessionProfile));
        }
      } catch (e) {
        console.warn("Session save warning:", e);
      }
      this.pushUserToServer(this.currentUser);
    }
  }

  async pushUserToServer(userData) {
    if (!userData) return false;
    let synced = false;
    try {
      if (window.loyaltyDb && window.loyaltyDb.isReady) {
        if (Array.isArray(userData)) {
          synced = await window.loyaltyDb.upsertCustomers(userData);
        } else {
          synced = await window.loyaltyDb.upsertCustomer(userData);
        }
      }
    } catch (dbErr) {
      console.warn("Cloud DB sync attempt:", dbErr);
    }

    if (!localApiUnavailable) {
      try {
        const resp = await fetch(`${API_BASE_URL}/api/customers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(userData)
        });
        if (resp && resp.ok) {
          synced = true;
        } else if (resp && (resp.status === 404 || resp.status === 405 || resp.status === 501)) {
          localApiUnavailable = true;
        }
      } catch (e) {
        // Local endpoint offline or static host (expected on GitHub Pages / Android WebView)
      }
    }

    if (synced) {
      localStorage.removeItem('offline_pending_sync');
    } else {
      localStorage.setItem('offline_pending_sync', 'true');
    }
    return synced;
  }

  async syncWithServer() {
    try {
      if (!this.currentUser) return;

      let remoteMe = null;
      const db = window.loyaltyDb;
      if (db && db.isReady) {
        // A phone still signed in from an older version has no server session: use the saved password once.
        const noSession = db.hasCustomerSession && !db.hasCustomerSession();
        remoteMe = await db.fetchCustomer(this.currentUser.phone, noSession ? this.currentUser.password : undefined);
        if (!this.currentUser) return;
        // "This number exists" is not a card; reading it as one showed 0 stamps.
        if (remoteMe && /^__(exists|wrong_password)__$/.test(remoteMe.password)) {
          this.customerLogout(true);
          this.showToast("Please sign in again to see your stamps. They are safe.", "info");
          return;
        }
        if (noSession && remoteMe) this.setupRealtimeCustomerSync();
      }
      if (!remoteMe && !localApiUnavailable) {
        try {
          const resp = await fetch(`${API_BASE_URL}/api/customers`, { cache: 'no-cache' });
          if (resp.ok) {
            const remoteUsers = await resp.json();
            if (Array.isArray(remoteUsers)) {
              remoteMe = remoteUsers.find(u => u.phone === this.currentUser.phone);
            }
          } else if (resp.status === 404 || resp.status === 501) {
            localApiUnavailable = true;
          }
        } catch (e) {}
      }

      let needPush = false;

      // Handle App Version Update Detection
      if (!this.currentUser.appVersion || this.currentUser.appVersion !== this.appVersion) {
        this.currentUser.appVersion = this.appVersion;
        this.currentUser.versionCode = this.versionCode;
        if (!Array.isArray(this.currentUser.history)) this.currentUser.history = [];
        const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        this.currentUser.history.unshift({
          date: `${date}, ${time}`,
          type: "update_installed",
          note: `✅ App Updated to v${this.appVersion} Successfully`,
          appVersion: this.appVersion,
          versionCode: this.versionCode
        });
        needPush = true;
      }

      if (remoteMe) {
        const result = this.applyRemoteUserUpdate(remoteMe);
        if (result && result.needPush) needPush = true;
      } else {
        // Customer exists locally but not in cloud DB yet
        needPush = true;
      }

      if (needPush) {
        this.saveCurrentUser();
        await this.pushUserToServer(this.currentUser);
      }
    } catch (e) {
      console.warn("Server sync check:", e);
    }
  }

  applyRemoteUserUpdate(remoteMe) {
    if (!remoteMe || !this.currentUser) return { changed: false, needPush: false };
    let changed = false;
    let needPush = false;

    if (remoteMe.name && (this.currentUser.name === 'Valued Customer' || this.currentUser.name !== remoteMe.name)) {
      this.currentUser.name = remoteMe.name;
      changed = true;
    }
    if (remoteMe.memberId && (!this.currentUser.memberId || this.currentUser.memberId !== remoteMe.memberId)) {
      this.currentUser.memberId = remoteMe.memberId;
      changed = true;
    }
    if (remoteMe.lastStampDate && remoteMe.lastStampDate !== this.currentUser.lastStampDate) {
      this.currentUser.lastStampDate = remoteMe.lastStampDate;
      changed = true;
    }

    const remoteStamps = parseInt(remoteMe.stamps, 10) || 0;
    const localStamps = parseInt(this.currentUser.stamps, 10) || 0;

    if (remoteStamps !== localStamps) {
      // Remote cashier / cloud is authoritative for stamps (both add & remove)
      this.currentUser.stamps = remoteStamps;
      if (remoteMe.giftsEarned !== undefined) this.currentUser.giftsEarned = remoteMe.giftsEarned;
      if (Array.isArray(remoteMe.history) && remoteMe.history.length > 0) {
        this.currentUser.history = remoteMe.history;
      }
      changed = true;
    } else {
      if (remoteMe.giftsEarned !== undefined && remoteMe.giftsEarned !== this.currentUser.giftsEarned) {
        this.currentUser.giftsEarned = remoteMe.giftsEarned;
        changed = true;
      }
      if (Array.isArray(remoteMe.history) && remoteMe.history.length > 0) {
        if (!this.currentUser.history || remoteMe.history.length !== this.currentUser.history.length || JSON.stringify(remoteMe.history) !== JSON.stringify(this.currentUser.history)) {
          this.currentUser.history = remoteMe.history;
          changed = true;
        }
      }
    }

    // Evaluate store owner update alert
    const latestEvent = (remoteMe.history && remoteMe.history.length > 0) ? remoteMe.history[0] : null;
    const isUpdateAlert = latestEvent && latestEvent.type === 'update_alert';
    const targetVer = (isUpdateAlert && latestEvent.targetVersion)
      ? latestEvent.targetVersion
      : (remoteMe.updateAlert ? remoteMe.updateAlert.targetVersion : null);
    const targetCode = (isUpdateAlert && latestEvent.versionCode) ? Number(latestEvent.versionCode) : undefined;
    const isOutdated = targetVer ? this.isUpdateAvailable(targetVer, this.appVersion, targetCode, this.versionCode) : false;

    if (isOutdated && (isUpdateAlert || remoteMe.updateAlert)) {
      const alertMsg = (isUpdateAlert && latestEvent.note)
        ? latestEvent.note
        : `A new Loyalty Pass update (v${targetVer}) has been pushed by the Store Owner! Tap to install.`;

      this.verifyGitHubLiveRelease(targetVer, targetCode).then((isLive) => {
        if (!isLive) {
          this.renderUpdateTopBanner(false);
          return;
        }
        const isSnoozed = sessionStorage.getItem('customer_update_snooze_session') === 'true';
        if (!isSnoozed) {
          this.showOwnerUpdateAlertModal(alertMsg, targetVer);
        }
        this.renderUpdateTopBanner(true, targetVer);

        if (window.AndroidBridge && typeof window.AndroidBridge.postNativeNotification === 'function') {
          const lastNotifiedVer = localStorage.getItem('last_native_update_alert_ver');
          if (lastNotifiedVer !== String(targetVer)) {
            window.AndroidBridge.postNativeNotification("⚡ Store Owner Update Notice", alertMsg);
            localStorage.setItem('last_native_update_alert_ver', String(targetVer));
          }
        }
        this.checkForAppUpdates(false);
      });
    } else {
      this.renderUpdateTopBanner(false);
      if (!isOutdated) {
        if (this.currentUser.updateAlert) {
          delete this.currentUser.updateAlert;
          changed = true;
        }
        if (Array.isArray(this.currentUser.history) && this.currentUser.history.some(h => h && h.type === 'update_alert')) {
          this.currentUser.history = this.currentUser.history.filter(h => !(h && h.type === 'update_alert'));
          changed = true;
          needPush = true;
        }
      }
    }

    if (changed) {
      const idx = this.users.findIndex(u => u.phone === this.currentUser.phone);
      if (idx !== -1) {
        this.users[idx] = this.currentUser;
      } else {
        this.users.push(this.currentUser);
      }
      localStorage.setItem(APP_STORAGE_KEY_USERS, JSON.stringify(this.users));
      this.saveCurrentUser();
      this.render();
    }

    return { changed, needPush };
  }

  setupRealtimeCustomerSync() {
    if (window.loyaltyDb && window.loyaltyDb.isReady) {
      this.syncShopConfig();
      if (!this.shopConfigTimer) this.shopConfigTimer = setInterval(() => this.syncShopConfig(), 60000);
      if (this.currentUser) {
        window.loyaltyDb.subscribeToCustomerUpdates(
          this.currentUser.phone,
          (updatedCust) => {
            if (updatedCust && this.currentUser && updatedCust.phone === this.currentUser.phone) {
              this.applyRemoteUserUpdate(updatedCust);
            }
          },
          () => {
            this.showToast("Your loyalty pass was removed by the store owner.", "info");
            this.customerLogout(true);
          }
        );
      }

      // Realtime listener for Owner App Version Broadcasts
      window.loyaltyDb.subscribeToCustomerUpdates(
        '__APP_CONFIG_VERSION__',
        (configRow) => {
          if (configRow && Array.isArray(configRow.history) && configRow.history.length > 0) {
            const updateData = configRow.history[0];
            const targetCustomerVer = updateData.broadcastVersion || updateData.customerVersion || updateData.version;
            const targetCustomerCode = updateData.broadcastVersionCode || updateData.customerVersionCode || updateData.versionCode;
            // ONLY trigger if explicitly broadcasted by store owner AND live on GitHub for Android APKs!
            if (updateData && updateData.broadcastByOwner === true && targetCustomerVer && this.isUpdateAvailable(targetCustomerVer, this.appVersion, targetCustomerCode, this.versionCode)) {
              this.verifyGitHubLiveRelease(targetCustomerVer, targetCustomerCode).then((isLive) => {
                if (!isLive) return;
                this.latestUpdateInfo = updateData;
                this.showOwnerUpdateAlertModal(
                  updateData.notes || `Version ${targetCustomerVer} is ready to install! Tap to update.`,
                  targetCustomerVer
                );
                this.renderUpdateTopBanner(true, targetCustomerVer);
              });
            }
          }
        }
      );

      // Realtime listener for Owner Emotional Dessert Craving Specials
      window.loyaltyDb.subscribeToCustomerUpdates(
        '__APP_CONFIG_CRAVING__',
        (configRow) => {
          if (configRow) {
            const item = (Array.isArray(configRow.history) && configRow.history.length > 0) ? configRow.history[0] : {};
            this.handleOwnerCravingAlert({
              title: item.title || "💛 A Sweet Note from Sugar Cubes Hopes",
              message: item.message || configRow.name || "",
              sentAt: Number(item.sentAt || configRow.lastUpdated || 0)
            });
          }
        }
      );

      // Realtime listener for Owner Master Approval of Automated Daily Cravings
      window.loyaltyDb.subscribeToCustomerUpdates(
        '__APP_CONFIG_CRAVING_SETTINGS__',
        (configRow) => {
          if (configRow) {
            const item = (Array.isArray(configRow.history) && configRow.history.length > 0) ? configRow.history[0] : {};
            const approved = (typeof item.dailyAutomatedEnabled === 'boolean')
              ? item.dailyAutomatedEnabled
              : (configRow.name === 'APPROVED');
            this.syncOwnerDailyCravingApproval(!!approved);
          }
        }
      );

      // Sync Owner Master Approval state for Daily Cravings on initial connect/resume
      if (typeof window.loyaltyDb.fetchDailyCravingApproval === 'function') {
        window.loyaltyDb.fetchDailyCravingApproval().then(res => {
          if (res && res.known) {
            this.syncOwnerDailyCravingApproval(!!res.enabled);
          }
        }).catch(() => {});
      }

      // Also check latest craving special on initial connect/resume
      if (typeof window.loyaltyDb.fetchCravingAlert === 'function') {
        window.loyaltyDb.fetchCravingAlert().then(craving => {
          if (craving) this.handleOwnerCravingAlert(craving);
        }).catch(() => {});
      }
    }
  }

  // The shop's menu and today's special, kept on the phone for the home and order tabs.
  syncShopConfig() {
    if (!window.loyaltyDb || !window.loyaltyDb.fetchConfig) return;
    [['MENU', 'sc_menu_items'], ['SPECIAL', 'sc_todays_special']].forEach(([key, store]) => {
      window.loyaltyDb.fetchConfig(key).then(value => {
        if (value === undefined) return;
        const next = value ? JSON.stringify(value) : null;
        if (localStorage.getItem(store) === next) return;
        if (next) localStorage.setItem(store, next); else localStorage.removeItem(store);
        window.dispatchEvent(new Event('sc-shop-config'));
      }).catch(() => {});
    });
  }

  syncOwnerDailyCravingApproval(approved) {
    try {
      const isApproved = !!approved;
      localStorage.setItem('loyalty_owner_daily_cravings_approved', isApproved ? 'true' : 'false');
      if (window.AndroidBridge && typeof window.AndroidBridge.setDailyCravingsEnabled === 'function') {
        window.AndroidBridge.setDailyCravingsEnabled(isApproved);
      }
    } catch (_) {}
  }

  handleOwnerCravingAlert(craving) {
    try {
      if (!craving || !craving.message || !craving.sentAt) return;

      const eighteenHoursMs = 18 * 60 * 60 * 1000;
      if (Date.now() - Number(craving.sentAt) > eighteenHoursMs) return;

      const lastSeen = Number(localStorage.getItem('last_seen_owner_craving_ts') || 0);
      if (Number(craving.sentAt) <= lastSeen) return;
      localStorage.setItem('last_seen_owner_craving_ts', String(craving.sentAt));

      const rawName = (this.currentUser && this.currentUser.name && this.currentUser.name !== 'Valued Customer')
        ? this.currentUser.name.trim().split(' ')[0]
        : 'friend';
      const stamps = this.currentUser ? Number(this.currentUser.stamps || 0) : 0;
      let progress = 'Start collecting your 11-tick VIP rewards today!';
      if (stamps >= 11) progress = '🎁 Your FREE GIFT Voucher is unlocked & waiting for you!';
      else if (stamps === 10) progress = '🎁 Just 1 MORE TICK to unlock your FREE GIFT!';
      else if (stamps === 7) progress = '⚡ You are JUST 1 TICK away from 50% OFF!';
      else if (stamps === 4) progress = '🔥 You are JUST 1 TICK away from 20% OFF!';
      else if (stamps > 0) progress = `Collect Tick #${stamps + 1} of 11 on your visit!`;

      const title = String(craving.title).replace(/\{name\}/g, rawName).replace(/\{progress\}/g, progress).trim();
      const body = String(craving.message).replace(/\{name\}/g, rawName).replace(/\{progress\}/g, progress).trim();

      // The Android app already shows this one from its own background check.
      const bridge = window.AndroidBridge;
      if (bridge && typeof bridge.postNativeNotification === 'function' && typeof bridge.checkUpdatesNow !== 'function') {
        bridge.postNativeNotification(title, body);
      }
      this.showToast(`${title} — ${body}`, 'gold');
    } catch (_) {}
  }

  // --- Bind Event Handlers ---
  bindEvents() {
    // Resume & Focus Lifecycle Handlers for Instant Mobile Sync
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.syncWithServer();
        this.setupRealtimeCustomerSync();
        this.checkForAppUpdates(false);
        if (window.loyaltyDb && typeof window.loyaltyDb.reconnectIfNeeded === 'function') {
          window.loyaltyDb.reconnectIfNeeded();
        }
      }
    });
    window.addEventListener('focus', () => {
      this.syncWithServer();
    });
    window.addEventListener('online', () => {
      this.syncWithServer();
    });

    // Customer Auth tab switching (Login / Register)
    const loginTabBtn = document.getElementById('loginTabBtn');
    const registerTabBtn = document.getElementById('registerTabBtn');

    if (loginTabBtn) loginTabBtn.addEventListener('click', () => this.switchAuthTab('login'));
    if (registerTabBtn) registerTabBtn.addEventListener('click', () => this.switchAuthTab('register'));

    const switchToRegisterBtn = document.getElementById('switchToRegisterBtn');
    if (switchToRegisterBtn) switchToRegisterBtn.addEventListener('click', () => this.switchAuthTab('register'));

    const switchToLoginBtn = document.getElementById('switchToLoginBtn');
    if (switchToLoginBtn) switchToLoginBtn.addEventListener('click', () => this.switchAuthTab('login'));

    // Customer Auth Forms
    const loginForm = document.getElementById('loginForm');
    if (loginForm) loginForm.addEventListener('submit', (e) => this.handleCustomerLogin(e));

    const registerForm = document.getElementById('registerForm');
    if (registerForm) registerForm.addEventListener('submit', (e) => this.handleCustomerRegister(e));

    // Inline Account Not Found Prompt button
    const loginPromptBtn = document.getElementById('loginCreateAccountPromptBtn');
    if (loginPromptBtn) {
      loginPromptBtn.addEventListener('click', () => {
        const phone = (document.getElementById('loginPhone')?.value || '').replace(/\D/g, '').slice(0, 10);
        this.switchToRegisterWithPhone(phone);
      });
    }

    // Google Sign-In & Sign-Up Buttons - Direct Google Account Link
    const googleLoginBtn = document.getElementById('googleLoginBtn');
    if (googleLoginBtn) {
      googleLoginBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleGoogleAuthClick('login');
      });
    }

    const googleRegisterBtn = document.getElementById('googleRegisterBtn');
    if (googleRegisterBtn) {
      googleRegisterBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleGoogleAuthClick('register');
      });
    }

    const googleAuthForm = document.getElementById('googleAuthForm');
    if (googleAuthForm) {
      googleAuthForm.addEventListener('submit', (e) => this.handleGoogleAuthSubmit(e));
    }

    const loginPhoneInputEl = document.getElementById('loginPhone');
    if (loginPhoneInputEl) {
      loginPhoneInputEl.addEventListener('input', () => {
        const alertBox = document.getElementById('loginUserNotFoundAlert');
        if (alertBox && alertBox.style.display !== 'none') {
          alertBox.style.display = 'none';
        }
      });
    }

    // Customer Logout
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.customerLogout();
      });
    }

    // Scan Store QR Button
    const openScanBtn = document.getElementById('openScannerBtn');
    if (openScanBtn) openScanBtn.addEventListener('click', () => this.openScannerModal());

    // Google Review Button Handler
    const reviewBtn = document.getElementById('customerGoogleReviewBtn');
    if (reviewBtn) {
      const reviewUrl = 'https://share.google/q0NPPENHYIeZs7ReR';
      reviewBtn.addEventListener('click', (e) => {
        if (window.AndroidBridge && typeof window.AndroidBridge.openExternalUrl === 'function') {
          e.preventDefault();
          window.AndroidBridge.openExternalUrl(reviewUrl);
        }
      });
    }

    // Modal Close Triggers (Click, Touch & Backdrop Tap)
    const handleCloseModal = (e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      this.closeAllModals();
    };

    document.querySelectorAll('.modal-close-trigger').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (e) e.preventDefault();
        this.closeAllModals();
      });
    });

    // Close when tapping outside dialog on backdrop
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) this.closeAllModals();
      });
    });

    // Setup modal scroll isolation (locks background page scrolling while modal is active)
    this.setupModalScrollIsolation();

    // Settings & In-App Update Triggers (Header, Mobile Dashboard & Auth Card)
    ['openSettingsBtn', 'customerSettingsBtn', 'authSettingsBtn'].forEach(btnId => {
      const btn = document.getElementById(btnId);
      if (btn) btn.addEventListener('click', () => this.openSettingsModal());
    });

    const manualCheckUpdateBtn = document.getElementById('manualCheckUpdateBtn');
    if (manualCheckUpdateBtn) {
      manualCheckUpdateBtn.addEventListener('click', () => this.checkForAppUpdates(true));
    }

    const applyUpdateBtn = document.getElementById('applyUpdateBtn');
    if (applyUpdateBtn) {
      applyUpdateBtn.addEventListener('click', () => this.handleApplyUpdate());
    }

    // Customer Name Edit inside Settings
    const saveCustomerNameBtn = document.getElementById('saveCustomerNameBtn');
    if (saveCustomerNameBtn) {
      saveCustomerNameBtn.addEventListener('click', () => this.handleSaveCustomerName());
    }
    const editCustomerNameInput = document.getElementById('editCustomerNameInput');
    if (editCustomerNameInput) {
      editCustomerNameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.handleSaveCustomerName();
        }
      });
    }

    // Customer Dedicated Store Owner Update Alert Modal Buttons (Direct Bindings)
    const ownerUpdateModalActionBtn = document.getElementById('ownerUpdateModalActionBtn');
    if (ownerUpdateModalActionBtn) {
      ownerUpdateModalActionBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleApplyUpdate();
      });
    }

    const customerOwnerUpdateModal = document.getElementById('customerOwnerUpdateModal');
    if (customerOwnerUpdateModal) {
      const closeBtn = customerOwnerUpdateModal.querySelector('.modal-close-btn');
      if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this.closeOwnerUpdateModal();
        });
      }
      const remindBtn = customerOwnerUpdateModal.querySelector('button[onclick*="remindLaterUpdate"], [data-action="remind-later"]');
      if (remindBtn) {
        remindBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this.remindLaterUpdate();
        });
      }
    }

    // Capture-Phase Global Delegation: Guarantees button responses on mobile webviews even with nested tags
    document.addEventListener('click', (e) => {
      const updateBtn = e.target.closest('#ownerUpdateModalActionBtn, .btn-update-now, [data-action="apply-update"]');
      if (updateBtn && updateBtn.closest('#customerOwnerUpdateModal')) {
        e.preventDefault();
        e.stopPropagation();
        this.handleApplyUpdate();
        return;
      }
      const remindBtn = e.target.closest('#customerOwnerUpdateModal button[onclick*="remindLater"], [data-action="remind-later"]');
      if (remindBtn) {
        e.preventDefault();
        e.stopPropagation();
        this.remindLaterUpdate();
        return;
      }
      const closeBtn = e.target.closest('#customerOwnerUpdateModal .modal-close-btn, [data-action="close-update-modal"]');
      if (closeBtn) {
        e.preventDefault();
        e.stopPropagation();
        this.closeOwnerUpdateModal();
        return;
      }
    }, true);

    this.setupApkDownloadHooks();

    const customerUpdateTopBanner = document.getElementById('customerUpdateTopBanner');
    if (customerUpdateTopBanner) {
      customerUpdateTopBanner.addEventListener('click', () => this.showOwnerUpdateAlertModal());
    }

    const clearCacheReloadBtn = document.getElementById('clearCacheReloadBtn');
    if (clearCacheReloadBtn) {
      clearCacheReloadBtn.addEventListener('click', () => this.handleClearCache());
    }

    const settingSoundToggle = document.getElementById('settingSoundToggle');
    if (settingSoundToggle) {
      const soundPref = localStorage.getItem('loyalty_sound_enabled');
      if (soundPref !== null) {
        settingSoundToggle.checked = (soundPref === 'true');
        if (window.soundEngine) window.soundEngine.enabled = (soundPref === 'true');
      }
      settingSoundToggle.addEventListener('change', (e) => {
        localStorage.setItem('loyalty_sound_enabled', e.target.checked);
        if (window.soundEngine) window.soundEngine.enabled = e.target.checked;
      });
    }

    // Password Visibility Toggle (Show / Hide password with eye icon)
    document.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('.password-toggle-btn');
      if (!toggleBtn) return;
      e.preventDefault();
      const wrapper = toggleBtn.closest('.input-field-wrapper');
      if (!wrapper) return;
      const input = wrapper.querySelector('input');
      if (!input) return;

      const eyeIcon = toggleBtn.querySelector('.eye-icon');
      const eyeOffIcon = toggleBtn.querySelector('.eye-off-icon');

      if (input.type === 'password') {
        input.type = 'text';
        toggleBtn.setAttribute('aria-label', 'Hide password');
        toggleBtn.setAttribute('title', 'Hide password');
        if (eyeIcon) eyeIcon.style.display = 'none';
        if (eyeOffIcon) eyeOffIcon.style.display = 'block';
      } else {
        input.type = 'password';
        toggleBtn.setAttribute('aria-label', 'Show password');
        toggleBtn.setAttribute('title', 'Show password');
        if (eyeIcon) eyeIcon.style.display = 'block';
        if (eyeOffIcon) eyeOffIcon.style.display = 'none';
      }
      input.focus();
    });

    // Scanner actions
    const switchCameraBtn = document.getElementById('switchCameraBtn');
    if (switchCameraBtn) switchCameraBtn.addEventListener('click', () => this.toggleCameraFacing());

    // Claim / Redeem Reward Buttons
    const claimRewardBannerBtn = document.getElementById('claimRewardBannerBtn');
    if (claimRewardBannerBtn) {
      claimRewardBannerBtn.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MAX_STAMPS) {
          this.openRewardModal('gift');
        } else if (stamps >= MILESTONE_50_OFF) {
          this.openRewardModal('offer50');
        } else if (stamps >= MILESTONE_20_OFF) {
          this.openRewardModal('offer20');
        }
      });
    }

    // Milestone Slot 5: 20% OFF Click Handler
    const slot5El = document.getElementById('slot5');
    if (slot5El) {
      slot5El.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MILESTONE_20_OFF) {
          this.openRewardModal('offer20');
        } else {
          const rem = MILESTONE_20_OFF - stamps;
          this.showToast(`🏷️ 20% OFF Offer: Collect 5 stamps to unlock! (${rem} remaining)`, "gold");
        }
      });
    }

    // Milestone Slot 8: 50% OFF Click Handler
    const slot8El = document.getElementById('slot8');
    if (slot8El) {
      slot8El.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MILESTONE_50_OFF) {
          this.openRewardModal('offer50');
        } else {
          const rem = MILESTONE_50_OFF - stamps;
          this.showToast(`⚡ 50% OFF Mega Offer: Collect 8 stamps to unlock! (${rem} remaining)`, "gold");
        }
      });
    }

    // Milestone Slot 11: Free Gift Click Handler
    const slot11Gift = document.getElementById('slot11Gift') || document.getElementById('slot6Gift');
    if (slot11Gift) {
      slot11Gift.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MAX_STAMPS) {
          this.openRewardModal('gift');
        } else {
          const remaining = MAX_STAMPS - stamps;
          this.showToast(`🎁 Free Gift Box: Collect 11 stamps to unlock your reward! (${remaining} remaining)`, "gold");
        }
      });
    }

    // Tier summary strip clicks
    const tier5 = document.getElementById('tierStrip5');
    if (tier5) {
      tier5.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MILESTONE_20_OFF) {
          this.openRewardModal('offer20');
        } else {
          this.showToast(`🏷️ Tier 1: 5 Stamps unlocks 20% OFF! (${MILESTONE_20_OFF - stamps} more needed)`, "gold");
        }
      });
    }

    const tier8 = document.getElementById('tierStrip8');
    if (tier8) {
      tier8.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MILESTONE_50_OFF) {
          this.openRewardModal('offer50');
        } else {
          this.showToast(`⚡ Tier 2: 8 Stamps unlocks 50% OFF! (${MILESTONE_50_OFF - stamps} more needed)`, "gold");
        }
      });
    }

    const tier11 = document.getElementById('tierStrip11');
    if (tier11) {
      tier11.addEventListener('click', () => {
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MAX_STAMPS) {
          this.openRewardModal('gift');
        } else {
          this.showToast(`🎁 Tier 3: 11 Stamps unlocks Free Gift! (${MAX_STAMPS - stamps} more needed)`, "gold");
        }
      });
    }

    const redeemRewardActionBtn = document.getElementById('redeemRewardActionBtn');
    if (redeemRewardActionBtn) {
      redeemRewardActionBtn.addEventListener('click', () => {
        if (this.activeRewardModalType === 'offer20') {
          this.handleRedeemOffer(20);
        } else if (this.activeRewardModalType === 'offer50') {
          this.handleRedeemOffer(50);
        } else {
          this.handleRedeemGift();
        }
      });
    }

    // Modal 3 (One-QR Universal Flow) Button Listeners
    const scanAddStampBtn = document.getElementById('scanAddStampBtn');
    if (scanAddStampBtn) {
      scanAddStampBtn.addEventListener('click', () => {
        this.closeAllModals();
        this.processScannedCode(this.storeConfig.storeCode);
      });
    }

    const scanRedeemGiftBtn = document.getElementById('scanRedeemGiftBtn');
    if (scanRedeemGiftBtn) {
      scanRedeemGiftBtn.addEventListener('click', () => {
        this.closeAllModals();
        const stamps = this.currentUser ? this.currentUser.stamps : 0;
        if (stamps >= MAX_STAMPS) {
          this.openRewardModal('gift');
        } else if (stamps >= MILESTONE_50_OFF) {
          this.openRewardModal('offer50');
        } else if (stamps >= MILESTONE_20_OFF) {
          this.openRewardModal('offer20');
        } else {
          const remaining = MAX_STAMPS - stamps;
          this.showToast(`🎁 You need ${remaining} more tick${remaining > 1 ? 's' : ''} to unlock your Free Gift!`, "gold");
        }
      });
    }

    const scanViewPassBtn = document.getElementById('scanViewPassBtn');
    if (scanViewPassBtn) {
      scanViewPassBtn.addEventListener('click', () => {
        this.closeAllModals();
        this.render();
      });
    }

    const guestHasAccountBtn = document.getElementById('guestHasAccountBtn');
    if (guestHasAccountBtn) {
      guestHasAccountBtn.addEventListener('click', () => {
        this.closeAllModals();
        this.switchAuthTab('login');
        this.showPendingScanBanner("Store Purchase QR is active! Sign in with your mobile number to collect today's tick.");
      });
    }

    const guestRedeemGiftBtn = document.getElementById('guestRedeemGiftBtn');
    if (guestRedeemGiftBtn) {
      guestRedeemGiftBtn.addEventListener('click', () => {
        this.closeAllModals();
        this.switchAuthTab('login');
        this.showPendingScanBanner("Sign in to verify and show your 11/11 completed Gift Voucher to the cashier.");
      });
    }

    const guestNewCustomerBtn = document.getElementById('guestNewCustomerBtn');
    if (guestNewCustomerBtn) {
      guestNewCustomerBtn.addEventListener('click', () => {
        this.closeAllModals();
        this.switchAuthTab('register');
        this.showPendingScanBanner("Sign up in 10 seconds to create your loyalty pass & get your 1st purchase tick!");
      });
    }

    const clearPendingScanBtn = document.getElementById('clearPendingScanBtn');
    if (clearPendingScanBtn) {
      clearPendingScanBtn.addEventListener('click', () => {
        sessionStorage.removeItem('pending_store_token');
        this.hidePendingScanBanner();
      });
    }

    // Customer Forgot Password Triggers
    const customerForgotBtn = document.getElementById('customerForgotBtn');
    if (customerForgotBtn) {
      customerForgotBtn.addEventListener('click', () => this.openForgotPasswordModal());
    }

    const sendOtpBtn = document.getElementById('sendOtpBtn');
    if (sendOtpBtn) {
      sendOtpBtn.addEventListener('click', () => this.handleCustomerSendOtp());
    }

    const customerForgotForm = document.getElementById('customerForgotForm');
    if (customerForgotForm) {
      customerForgotForm.addEventListener('submit', (e) => this.handleCustomerPasswordReset(e));
    }

    const verifyPinBtn = document.getElementById('verifyPinBtn');
    if (verifyPinBtn) {
      verifyPinBtn.addEventListener('click', () => this.verifyCashierPinDirect());
    }
  }

  // --- Auth Tab Switching (Customer Login / Register) ---
  switchAuthTab(tab) {
    this.activeAuthTab = tab;
    const loginTabBtn = document.getElementById('loginTabBtn');
    const registerTabBtn = document.getElementById('registerTabBtn');

    const loginForm = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');

    // Hide any previous not-found alert
    const alertBox = document.getElementById('loginUserNotFoundAlert');
    if (alertBox) alertBox.style.display = 'none';

    if (loginTabBtn) loginTabBtn.classList.remove('active');
    if (registerTabBtn) registerTabBtn.classList.remove('active');
    if (loginForm) loginForm.style.display = 'none';
    if (registerForm) registerForm.style.display = 'none';

    if (tab === 'login') {
      if (loginTabBtn) loginTabBtn.classList.add('active');
      if (loginForm) loginForm.style.display = 'flex';
    } else if (tab === 'register') {
      if (registerTabBtn) registerTabBtn.classList.add('active');
      if (registerForm) registerForm.style.display = 'flex';
    }
  }

  switchToRegisterWithPhone(phone) {
    this.switchAuthTab('register');
    if (phone) {
      const regPhone = document.getElementById('regPhone');
      if (regPhone) {
        regPhone.value = phone;
      }
    }
    const regName = document.getElementById('regName');
    if (regName) {
      setTimeout(() => regName.focus(), 150);
    }
  }

  // --- Strict 10-Digit Mobile Number Constraint ---
  setupPhoneInputConstraints() {
    const phoneInputIds = ['loginPhone', 'regPhone', 'custForgotPhone', 'googleAuthPhone'];
    phoneInputIds.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;

      // Block non-numeric keystrokes immediately
      el.addEventListener('keydown', (e) => {
        // Allow control and navigation keys
        if ([
          'Backspace', 'Delete', 'Tab', 'Escape', 'Enter',
          'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
          'Home', 'End'
        ].includes(e.key)) {
          return;
        }
        // Allow Ctrl/Cmd shortcuts (Copy, Cut, Paste, Select All)
        if (e.ctrlKey || e.metaKey) {
          return;
        }
        // Disallow anything other than digits 0-9
        if (!/^\d$/.test(e.key)) {
          e.preventDefault();
          return;
        }
        // Strictly prevent entering more than 10 digits
        const selLen = (el.selectionEnd || 0) - (el.selectionStart || 0);
        if (el.value.length >= 10 && selLen === 0) {
          e.preventDefault();
        }
      });

      // Filter input to max 10 digits in real-time
      el.addEventListener('input', (e) => {
        const cleanDigits = e.target.value.replace(/\D/g, '').slice(0, 10);
        if (e.target.value !== cleanDigits) {
          e.target.value = cleanDigits;
        }
      });

      // Sanitize pasted content
      el.addEventListener('paste', (e) => {
        e.preventDefault();
        const pasteText = (e.clipboardData || window.clipboardData)?.getData('text') || '';
        const digits = pasteText.replace(/\D/g, '').slice(0, 10);
        const start = el.selectionStart || 0;
        const end = el.selectionEnd || 0;
        const cur = el.value;
        const next = (cur.slice(0, start) + digits + cur.slice(end)).replace(/\D/g, '').slice(0, 10);
        el.value = next;
        const newPos = Math.min(start + digits.length, 10);
        el.setSelectionRange(newPos, newPos);
      });
    });
  }

  // --- Customer Login & Register ---
  async handleCustomerLogin(e) {
    e.preventDefault();
    const phoneInput = document.getElementById('loginPhone');
    const passInput = document.getElementById('loginPassword');
    const submitBtn = e.target.querySelector('button[type="submit"]');

    const rawPhone = phoneInput ? phoneInput.value.trim() : '';
    const phone = rawPhone.replace(/\D/g, '').slice(0, 10);
    const password = passInput ? passInput.value : '';

    // 1. Validate 10-digit mobile number
    if (!phone || phone.length !== 10) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Please enter a valid 10-digit mobile number.", "error");
      if (phoneInput) {
        phoneInput.focus();
        phoneInput.classList.add('input-error');
        setTimeout(() => phoneInput.classList.remove('input-error'), 2000);
      }
      return;
    }

    // 2. Validate password entered
    if (!password) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Please enter your password.", "error");
      if (passInput) {
        passInput.focus();
        passInput.classList.add('input-error');
        setTimeout(() => passInput.classList.remove('input-error'), 2000);
      }
      return;
    }

    // Button feedback
    const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.innerHTML = '<span>Verifying Account...</span>';
      submitBtn.style.opacity = '0.85';
      submitBtn.disabled = true;
    }

    try {
      // 3. Search for registered customer (First in local cache, then in Supabase Cloud)
      const matchPhone = (userPhone, targetPhone) => {
        if (!userPhone || !targetPhone) return false;
        const cleanU = String(userPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        const cleanT = String(targetPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        return cleanU === cleanT || String(userPhone).trim() === String(targetPhone).trim();
      };

      let user = this.users.find(u => matchPhone(u.phone, phone));

      // Always query Supabase Cloud to verify latest registration and password
      if (window.loyaltyDb) {
        try {
          const cloudCust = await window.loyaltyDb.fetchCustomer(phone, password);
          if (cloudCust && cloudCust.phone && !String(cloudCust.phone).startsWith('__') && cloudCust.name !== '__DELETED__') {
            user = cloudCust;
            const idx = this.users.findIndex(u => matchPhone(u.phone, cloudCust.phone));
            if (idx === -1) {
              this.users.push(cloudCust);
            } else {
              this.users[idx] = cloudCust;
            }
            this.saveUsers();
          }
        } catch (err) {
          console.warn("Cloud lookup error during login:", err);
        }
      }

      // 4. STRICT RULE 1: Customer MUST already be signed up!
      if (!user && !navigator.onLine) {
        this.showToast("No internet connection. Please connect and try again.", "error");
        return;
      }
      if (!user) {
        if (window.soundEngine) window.soundEngine.playError();
        this.showToast("❌ No customer account found for this mobile number. Please tap 'Create New Account' to sign up.", "error");

        // Display inline Account Not Found Alert Box
        const alertBox = document.getElementById('loginUserNotFoundAlert');
        const phoneDisplay = document.getElementById('notFoundPhoneDisplay');
        if (phoneDisplay) phoneDisplay.textContent = phone;
        if (alertBox) {
          alertBox.style.display = 'flex';
          alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        if (phoneInput) {
          phoneInput.focus();
          phoneInput.classList.add('input-error');
          setTimeout(() => phoneInput.classList.remove('input-error'), 2500);
        }
        return;
      }

      // 5. STRICT RULE 2: Verify password against stored SHA-256 hash (auto-upgrade legacy plaintext)
      const storedPassword = String(user.password || '');
      let pwResult = { ok: false, needsRehash: false };
      if (window.LoyaltyCrypto && typeof window.LoyaltyCrypto.verifyPassword === 'function') {
        pwResult = await window.LoyaltyCrypto.verifyPassword(password, storedPassword);
      } else {
        pwResult = { ok: Boolean(storedPassword && storedPassword === String(password)), needsRehash: false };
      }

      if (!pwResult.ok) {
        if (window.soundEngine) window.soundEngine.playError();
        this.showToast("❌ Incorrect password for this mobile number. Please enter the password you created during sign up.", "error");
        if (passInput) {
          passInput.value = '';
          passInput.focus();
          passInput.classList.add('input-error');
          setTimeout(() => passInput.classList.remove('input-error'), 2500);
        }
        return;
      }

      if (pwResult.needsRehash && window.LoyaltyCrypto) {
        user.password = await window.LoyaltyCrypto.hashPassword(password);
      }

      // 6. Login Successful! Make sure a secure server session exists, then record device and session
      if (window.loyaltyDb && window.loyaltyDb.hasCustomerSession && !window.loyaltyDb.hasCustomerSession()) {
        await window.loyaltyDb.ensureCustomerSession(phone, password);
      }
      const devInfo = window.detectDeviceInfo ? await window.detectDeviceInfo() : { deviceName: "Mobile Device", deviceId: "" };
      user.deviceName = devInfo.deviceName;
      user.deviceId = devInfo.deviceId;
      user.lastLoginDevice = devInfo.deviceName;
      user.lastLoginAt = new Date().toISOString();
      user.appVersion = this.appVersion;
      user.versionCode = this.versionCode;

      if (!Array.isArray(user.history)) user.history = [];
      user.history = user.history.filter(h => h.type !== 'login');

      this.currentUser = user;
      this.saveCurrentUser();
      localStorage.setItem(APP_STORAGE_KEY_CURRENT, user.phone);
      this.setupRealtimeCustomerSync();
      this._hasScrolledToTop = false;
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

      // Check if arriving via Store QR scan
      const pendingScan = sessionStorage.getItem('pending_store_token');
      if (pendingScan) {
        sessionStorage.removeItem('pending_store_token');
        this.hidePendingScanBanner();
        if (window.soundEngine) window.soundEngine.playSuccessTone();
        this.showToast(`✨ Welcome back, ${user.name}! Store QR detected.`, "success");
        this.render();
        setTimeout(() => {
          this.processScannedCode(pendingScan);
        }, 400);
        return;
      }

      await this.pushUserToServer(user);
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.showToast(`✨ Welcome back, ${user.name}!`, "success");
      this.render();
    } finally {
      if (submitBtn) {
        submitBtn.innerHTML = origBtnHtml;
        submitBtn.style.opacity = '1';
        submitBtn.disabled = false;
      }
    }
  }
  async handleCustomerRegister(e) {
    e.preventDefault();
    const nameInput = document.getElementById('regName');
    const phoneInput = document.getElementById('regPhone');
    const passInput = document.getElementById('regPassword');
    const confPassInput = document.getElementById('regConfirmPassword');
    const submitBtn = e.target.querySelector('button[type="submit"]');

    const name = nameInput ? nameInput.value.trim() : '';
    const rawPhone = phoneInput ? phoneInput.value.trim() : '';
    const phone = rawPhone.replace(/\D/g, '').slice(0, 10);
    const password = passInput ? passInput.value : '';
    const confirmPassword = confPassInput ? confPassInput.value : '';

    if (!name) {
      this.showToast("Please enter your full name.", "error");
      if (nameInput) nameInput.focus();
      return;
    }

    if (!phone || phone.length !== 10) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Please enter a valid 10-digit mobile number.", "error");
      if (phoneInput) {
        phoneInput.focus();
        phoneInput.classList.add('input-error');
        setTimeout(() => phoneInput.classList.remove('input-error'), 2000);
      }
      return;
    }

    if (!password) {
      this.showToast("Please create a password for your Loyalty Pass.", "error");
      if (passInput) passInput.focus();
      return;
    }

    if (password !== confirmPassword) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Passwords do not match. Please re-enter.", "error");
      if (confPassInput) {
        confPassInput.value = '';
        confPassInput.focus();
        confPassInput.classList.add('input-error');
        setTimeout(() => confPassInput.classList.remove('input-error'), 2000);
      }
      return;
    }

    // Button feedback
    const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.innerHTML = '<span>Creating Loyalty Pass...</span>';
      submitBtn.style.opacity = '0.85';
      submitBtn.disabled = true;
    }

    try {
      const matchPhone = (userPhone, targetPhone) => {
        if (!userPhone || !targetPhone) return false;
        const cleanU = String(userPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        const cleanT = String(targetPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        return cleanU === cleanT || String(userPhone).trim() === String(targetPhone).trim();
      };

      // Check if already registered in local cache or cloud
      let existing = this.users.find(u => matchPhone(u.phone, phone));
      if (!existing && window.loyaltyDb) {
        try {
          existing = await window.loyaltyDb.fetchCustomer(phone);
        } catch (err) {}
      }

      if (existing) {
        if (window.soundEngine) window.soundEngine.playError();
        this.showToast("This mobile number is already registered! Please sign in with your password.", "error");
        this.switchAuthTab('login');
        const loginPhoneEl = document.getElementById('loginPhone');
        if (loginPhoneEl) loginPhoneEl.value = phone;
        const loginPassEl = document.getElementById('loginPassword');
        if (loginPassEl) {
          loginPassEl.value = '';
          loginPassEl.focus();
        }
        return;
      }

      // Read device info
      const devInfo = window.detectDeviceInfo ? await window.detectDeviceInfo() : { deviceName: "Mobile Device", deviceId: "" };
      const deviceName = devInfo.deviceName;
      const deviceId = devInfo.deviceId;

      // Welcome Stamp: 1st Loyalty Tick Unlocked on sign-up
      const initialStamps = 1;
      const timeStr = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      const dateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const fullDateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

      const initialHistory = [
        { 
          date: `${dateStr}, ${timeStr}`, 
          type: 'stamp', 
          note: `Welcome Reward Claimed: 1st Loyalty Tick Unlocked! (Tick #1 of ${MAX_STAMPS})`,
          device: deviceName,
          deviceId: deviceId
        },
        { 
          date: fullDateStr, 
          type: 'joined', 
          note: `Joined Loyalty Reward from ${deviceName}`,
          device: deviceName,
          deviceId: deviceId
        }
      ];

      const pendingScan = sessionStorage.getItem('pending_store_token');
      if (pendingScan) {
        sessionStorage.removeItem('pending_store_token');
        this.hidePendingScanBanner();
      }

      const hashedPassword = (window.LoyaltyCrypto && typeof window.LoyaltyCrypto.hashPassword === 'function')
        ? await window.LoyaltyCrypto.hashPassword(password)
        : password;

      const newUser = {
        phone,
        name,
        password: hashedPassword,
        stamps: initialStamps,
        giftsEarned: 0,
        memberId: 'GP-' + Math.floor(10000 + Math.random() * 90000),
        deviceName: deviceName,
        deviceId: deviceId,
        appVersion: this.appVersion,
        versionCode: this.versionCode,
        history: initialHistory,
        lastStampDate: new Date().toLocaleDateString('en-CA'),
        createdAt: fullDateStr
      };

      this.users.push(newUser);
      this.currentUser = newUser;
      this.saveCurrentUser();
      await this.pushUserToServer(newUser);
      this.setupRealtimeCustomerSync();
      this._hasScrolledToTop = false;
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

      if (window.soundEngine) window.soundEngine.playStampSound();
      this.triggerConfetti(false);
      this.showToast(`🎉 Welcome to ${this.storeConfig.name}, ${name}! Your Pass is ready with 1st Stamp! (1/${MAX_STAMPS})`, "success");
      this.render();

      if (pendingScan) {
        setTimeout(() => {
          this.processScannedCode(pendingScan);
        }, 500);
      }
    } finally {
      if (submitBtn) {
        submitBtn.innerHTML = origBtnHtml;
        submitBtn.style.opacity = '1';
        submitBtn.disabled = false;
      }
    }
  }

  // --- Direct Google OAuth Authentication ---
  async handleGoogleAuthClick(mode = 'login') {
    this.googleAuthMode = mode;
    const btn = mode === 'register' ? document.getElementById('googleRegisterBtn') : document.getElementById('googleLoginBtn');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.innerHTML = '<span style="display:inline-flex; align-items:center; gap:6px;"><span class="banner-pulse">⏳</span> Checking Google Sign-In...</span>';
      btn.disabled = true;
    }

    try {
      // Step 1: Pre-flight check if Google Provider is activated in Supabase backend
      let isGoogleEnabled = false;
      try {
        const checkUrl = "https://rhqpiskqgfmotazjzbnm.supabase.co/auth/v1/authorize?provider=google";
        const checkResp = await fetch(checkUrl, {
          method: 'GET',
          headers: {
            'apikey': (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.anonKey) || "sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY"
          }
        });
        if (checkResp.status === 400) {
          isGoogleEnabled = false;
        } else if (checkResp.ok || checkResp.status === 302 || checkResp.status === 303) {
          isGoogleEnabled = true;
        }
      } catch (checkErr) {
        console.warn("Google provider pre-flight check error:", checkErr);
      }

      // If Google Provider is NOT enabled in Supabase yet, DO NOT redirect to that raw 400 JSON page!
      if (!isGoogleEnabled) {
        if (window.soundEngine) window.soundEngine.playError();
        this.showGoogleSetupNoticeModal();
        return;
      }

      // Step 2: Google IS enabled, proceed with safe OAuth redirect
      if (window.loyaltyDb?.client?.auth) {
        let redirectUrl = window.location.href.split('#')[0].split('?')[0];
        if (window.location.protocol === 'https:' && window.location.host === 'appassets.androidplatform.net') {
          redirectUrl = 'https://appassets.androidplatform.net/assets/index.html';
        }

        const { data, error } = await window.loyaltyDb.client.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            skipBrowserRedirect: true,
            queryParams: {
              prompt: 'select_account'
            }
          }
        });

        if (error) {
          this.showGoogleSetupNoticeModal(error);
          return;
        }

        if (data?.url) {
          if (window.AndroidBridge && typeof window.AndroidBridge.openExternalUrl === 'function') {
            window.AndroidBridge.openExternalUrl(data.url);
          } else {
            window.location.href = data.url;
          }
          return;
        }
      } else {
        this.showGoogleSetupNoticeModal();
      }
    } catch (e) {
      console.error("Google Auth Click exception:", e);
      this.showGoogleSetupNoticeModal(e);
    } finally {
      if (btn) {
        btn.innerHTML = origHtml;
        btn.disabled = false;
      }
    }
  }

  showGoogleSetupNoticeModal(err) {
    const modal = document.getElementById('googleAuthModal');
    if (!modal) return;
    modal.classList.add('active');
  }

  setupSupabaseAuthListener() {
    if (!window.loyaltyDb?.client?.auth) return;

    try {
      // Check session on page load (e.g. returning from Google OAuth redirect)
      window.loyaltyDb.client.auth.getSession().then(({ data: { session } }) => {
        if (session?.user) {
          this.handleGoogleAuthenticatedUser(session.user);
        }
      });

      // Listen for auth changes
      window.loyaltyDb.client.auth.onAuthStateChange(async (event, session) => {
        if ((event === 'SIGNED_IN' || event === 'USER_UPDATED') && session?.user) {
          this.handleGoogleAuthenticatedUser(session.user);
        }
      });
    } catch (e) {
      console.warn("Auth listener init error:", e);
    }
  }

  async handleGoogleAuthenticatedUser(googleUser) {
    if (this.currentUser) return;
    const email = googleUser.email || '';
    const name = googleUser.user_metadata?.full_name || googleUser.user_metadata?.name || email.split('@')[0] || 'Loyalty Member';

    // Search existing user by googleEmail or email
    let user = this.users.find(u => (u.googleEmail && u.googleEmail.toLowerCase() === email.toLowerCase()) || (u.email && u.email.toLowerCase() === email.toLowerCase()));

    if (!user && window.loyaltyDb) {
      try {
        const all = await window.loyaltyDb.fetchAllCustomers();
        if (Array.isArray(all)) {
          user = all.find(u => (u.googleEmail && u.googleEmail.toLowerCase() === email.toLowerCase()) || (u.email && u.email.toLowerCase() === email.toLowerCase()));
        }
      } catch (e) {}
    }

    if (user) {
      user.googleEmail = email;
      this.currentUser = user;
      this.saveCurrentUser();
      localStorage.setItem(APP_STORAGE_KEY_CURRENT, user.phone);
      this.setupRealtimeCustomerSync();
      this.render();
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.showToast(`✨ Welcome back, ${user.name}! (Signed in with Google)`, "success");
    } else {
      // Prompt for phone number to link pass
      const phone = prompt(`Welcome, ${name}! Please enter your 10-digit mobile number so store cashiers can add loyalty stamps to your pass:`);
      const cleanPhone = (phone || '').replace(/\D/g, '').slice(0, 10);
      if (cleanPhone.length === 10) {
        const devInfo = window.detectDeviceInfo ? await window.detectDeviceInfo() : { deviceName: "Mobile Device", deviceId: "" };
        const timeStr = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const dateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        const fullDateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

        const newUser = {
          phone: cleanPhone,
          name: name,
          googleEmail: email,
          password: "google_oauth_" + Math.random().toString(36).substring(2, 10),
          stamps: 1,
          giftsEarned: 0,
          memberId: 'GP-' + Math.floor(10000 + Math.random() * 90000),
          deviceName: devInfo.deviceName,
          deviceId: devInfo.deviceId,
          appVersion: this.appVersion,
          versionCode: this.versionCode,
          history: [
            {
              date: `${dateStr}, ${timeStr}`,
              type: 'stamp',
              note: `Welcome Reward Claimed: 1st Loyalty Tick Unlocked! (Tick #1 of ${MAX_STAMPS})`,
              device: devInfo.deviceName,
              deviceId: devInfo.deviceId
            },
            {
              date: fullDateStr,
              type: 'joined',
              note: `Joined via Google Sign-In (${email})`,
              device: devInfo.deviceName,
              deviceId: devInfo.deviceId
            }
          ],
          lastStampDate: new Date().toLocaleDateString('en-CA'),
          createdAt: fullDateStr
        };

        this.users.push(newUser);
        this.currentUser = newUser;
        this.saveCurrentUser();
        await this.pushUserToServer(newUser);
        this.setupRealtimeCustomerSync();
        this.render();

        if (window.soundEngine) window.soundEngine.playStampSound();
        this.triggerConfetti(false);
        this.showToast(`🎉 Welcome, ${name}! Your Pass is ready with 1st Stamp! (1/${MAX_STAMPS})`, "success");
      }
    }
  }

  openGoogleAuthModal(mode = 'login') {
    this.handleGoogleAuthClick(mode);
  }

  async handleGoogleAuthSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('googleAuthEmail')?.value.trim();
    const name = document.getElementById('googleAuthName')?.value.trim();
    const phoneInput = document.getElementById('googleAuthPhone');
    const phone = (phoneInput?.value || '').replace(/\D/g, '').slice(0, 10);
    const submitBtn = document.getElementById('googleAuthSubmitBtn');

    if (!email || !name) {
      this.showToast("Please provide your Google email and name.", "error");
      return;
    }

    if (!phone || phone.length !== 10) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Please enter a valid 10-digit mobile number.", "error");
      if (phoneInput) {
        phoneInput.focus();
        phoneInput.classList.add('input-error');
        setTimeout(() => phoneInput.classList.remove('input-error'), 2000);
      }
      return;
    }

    const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.innerHTML = '<span>Connecting Google Account...</span>';
      submitBtn.disabled = true;
    }

    try {
      const matchPhone = (userPhone, targetPhone) => {
        if (!userPhone || !targetPhone) return false;
        const cleanU = String(userPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        const cleanT = String(targetPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
        return cleanU === cleanT || String(userPhone).trim() === String(targetPhone).trim();
      };

      // Search if user exists by phone or google email
      let user = this.users.find(u => matchPhone(u.phone, phone) || (u.googleEmail && u.googleEmail.toLowerCase() === email.toLowerCase()));

      if (!user && window.loyaltyDb) {
        try {
          user = await window.loyaltyDb.fetchCustomer(phone);
        } catch (err) {}
      }

      const devInfo = window.detectDeviceInfo ? await window.detectDeviceInfo() : { deviceName: "Mobile Device", deviceId: "" };
      const timeStr = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      const dateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const fullDateStr = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

      if (user && user.password === '__exists__') {
        this.showToast("Please sign in with your mobile number and password.", "info");
        return;
      }

      if (user) {
        // Existing user: Link google email and sign in!
        user.googleEmail = email;
        if (!user.name || user.name.startsWith('Customer')) user.name = name;
        user.deviceName = devInfo.deviceName;
        user.deviceId = devInfo.deviceId;
        user.lastLoginDevice = devInfo.deviceName;
        user.lastLoginAt = new Date().toISOString();
        user.appVersion = this.appVersion;
        user.versionCode = this.versionCode;

        this.currentUser = user;
        this.saveCurrentUser();
        localStorage.setItem(APP_STORAGE_KEY_CURRENT, user.phone);
        this.setupRealtimeCustomerSync();
        await this.pushUserToServer(user);
        this.closeAllModals();

        if (window.soundEngine) window.soundEngine.playSuccessTone();
        this.showToast(`✨ Welcome back, ${user.name}! (Signed in via Google)`, "success");
        this.render();
      } else {
        // New user: Create Loyalty Pass with Google Account!
        const initialStamps = 1;
        const initialHistory = [
          {
            date: `${dateStr}, ${timeStr}`,
            type: 'stamp',
            note: `Welcome Reward Claimed: 1st Loyalty Tick Unlocked! (Tick #1 of ${MAX_STAMPS})`,
            device: devInfo.deviceName,
            deviceId: devInfo.deviceId
          },
          {
            date: fullDateStr,
            type: 'joined',
            note: `Joined Loyalty Reward via Google Account (${email})`,
            device: devInfo.deviceName,
            deviceId: devInfo.deviceId
          }
        ];

        const newUser = {
          phone,
          name,
          googleEmail: email,
          password: "google_auth_" + Math.random().toString(36).substring(2, 10),
          stamps: initialStamps,
          giftsEarned: 0,
          memberId: 'GP-' + Math.floor(10000 + Math.random() * 90000),
          deviceName: devInfo.deviceName,
          deviceId: devInfo.deviceId,
          appVersion: this.appVersion,
          versionCode: this.versionCode,
          history: initialHistory,
          lastStampDate: new Date().toLocaleDateString('en-CA'),
          createdAt: fullDateStr
        };

        this.users.push(newUser);
        this.currentUser = newUser;
        this.saveCurrentUser();
        await this.pushUserToServer(newUser);
        this.setupRealtimeCustomerSync();
        this.closeAllModals();

        if (window.soundEngine) window.soundEngine.playStampSound();
        this.triggerConfetti(false);
        this.showToast(`🎉 Welcome, ${name}! Loyalty Pass created with Google! (1/${MAX_STAMPS} Ticks)`, "success");
        this.render();
      }
    } catch (err) {
      console.error("Google Auth error:", err);
      this.showToast("Could not complete Google Sign In. Please try again.", "error");
    } finally {
      if (submitBtn) {
        submitBtn.innerHTML = origBtnHtml;
        submitBtn.disabled = false;
      }
    }
  }

  customerLogout(force = false) {
    if (!force && !confirm("Are you sure you want to sign out of your Customer Pass?")) {
      return;
    }
    this.closeAllModals();
    if (window.loyaltyDb && window.loyaltyDb.clearCustomerSession) window.loyaltyDb.clearCustomerSession();
    this.currentUser = null;
    localStorage.removeItem(APP_STORAGE_KEY_CURRENT);
    localStorage.removeItem(APP_STORAGE_KEY_PROFILE);
    localStorage.removeItem('golden_loyalty_is_logged_in');
    this._hasScrolledToTop = false;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (window.AndroidBridge && window.AndroidBridge.clearPersistentSession) {
      try {
        window.AndroidBridge.clearPersistentSession();
      } catch (e) {
        console.warn("Native bridge clear session error:", e);
      }
    }
    if (window.soundEngine) window.soundEngine.playClick();
    this.showToast("Logged out from Customer Pass.", "gold");
    this.render();
  }

  // --- Password Recovery & Reset Handlers ---
  openForgotPasswordModal() {
    const modal = document.getElementById('forgotPasswordModal');
    if (!modal) return;

    const phoneInput = document.getElementById('custForgotPhone');
    const loginPhoneInput = document.getElementById('loginPhone');
    if (phoneInput && loginPhoneInput && loginPhoneInput.value) {
      phoneInput.value = loginPhoneInput.value;
    }

    const otpInput = document.getElementById('custForgotOtp');
    const newPassInput = document.getElementById('custNewPassword');
    const confPassInput = document.getElementById('custConfirmNewPassword');
    const otpHint = document.getElementById('otpHintNotice');
    if (otpInput) otpInput.value = '';
    if (newPassInput) newPassInput.value = '';
    if (confPassInput) confPassInput.value = '';
    if (otpHint) otpHint.style.display = 'none';

    this.pushBackHistory('forgotPasswordModal');
    modal.classList.add('active');
  }

  async handleCustomerSendOtp() {
    const phoneInput = document.getElementById('custForgotPhone');
    const rawPhone = phoneInput ? phoneInput.value.trim() : '';
    const phone = rawPhone.replace(/\D/g, '').slice(0, 10);

    if (!phone || phone.length !== 10) {
      this.showToast("Please enter a valid 10-digit registered mobile number.", "error");
      if (phoneInput) phoneInput.focus();
      return;
    }

    const matchPhone = (userPhone, targetPhone) => {
      if (!userPhone || !targetPhone) return false;
      const cleanU = String(userPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
      const cleanT = String(targetPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
      return cleanU === cleanT || String(userPhone).trim() === String(targetPhone).trim();
    };

    let customer = this.users.find(u => matchPhone(u.phone, phone));
    if (!customer && window.loyaltyDb) {
      try {
        customer = await window.loyaltyDb.fetchCustomer(phone);
        if (customer) {
          const idx = this.users.findIndex(u => matchPhone(u.phone, customer.phone));
          if (idx === -1) this.users.push(customer);
          else this.users[idx] = customer;
          this.saveUsers();
        }
      } catch (_) {}
    }

    if (!customer) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Mobile number not found in registered loyalty passes.", "error");
      return;
    }

    // Generate random 4-digit verification code
    const code = Math.floor(1000 + Math.random() * 9000).toString();
    this.customerResetOtp = code;
    this.customerResetPhone = phone;

    const otpInput = document.getElementById('custForgotOtp');
    if (otpInput) otpInput.value = code;

    const hintNotice = document.getElementById('otpHintNotice');
    if (hintNotice) {
      hintNotice.innerText = `✓ SMS verification code: ${code} (Auto-filled for quick test)`;
      hintNotice.style.display = 'block';
    }

    if (window.soundEngine) window.soundEngine.playSuccessTone();
    this.showToast(`💬 SMS OTP code sent: ${code}`, "success");
  }

  async handleCustomerPasswordReset(e) {
    e.preventDefault();
    const rawPhone = document.getElementById('custForgotPhone').value.trim();
    const phone = rawPhone.replace(/\D/g, '').slice(0, 10);
    const otp = document.getElementById('custForgotOtp').value.trim();
    const newPassword = document.getElementById('custNewPassword').value;
    const confirmPassword = document.getElementById('custConfirmNewPassword').value;

    const matchPhone = (userPhone, targetPhone) => {
      if (!userPhone || !targetPhone) return false;
      const cleanU = String(userPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
      const cleanT = String(targetPhone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
      return cleanU === cleanT || String(userPhone).trim() === String(targetPhone).trim();
    };

    let customer = this.users.find(u => matchPhone(u.phone, phone));
    if (!customer && window.loyaltyDb) {
      try {
        customer = await window.loyaltyDb.fetchCustomer(phone);
        if (customer) {
          const idx = this.users.findIndex(u => matchPhone(u.phone, customer.phone));
          if (idx === -1) this.users.push(customer);
          else this.users[idx] = customer;
          this.saveUsers();
        }
      } catch (_) {}
    }

    if (!customer) {
      this.showToast("Mobile number not found in registered accounts.", "error");
      return;
    }

    if (!this.customerResetOtp || otp !== this.customerResetOtp) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Invalid verification code. Tap 'Get Code' to receive OTP.", "error");
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      this.showToast("Please choose a password with at least 4 characters.", "error");
      return;
    }

    if (newPassword !== confirmPassword) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("Passwords do not match.", "error");
      return;
    }

    // Store hashed password locally & sync to Supabase
    customer.password = (window.LoyaltyCrypto && typeof window.LoyaltyCrypto.hashPassword === 'function')
      ? await window.LoyaltyCrypto.hashPassword(newPassword)
      : newPassword;
    this.saveUsers();
    await this.pushUserToServer(customer);

    // Fill in customer login form
    const loginPhone = document.getElementById('loginPhone');
    const loginPass = document.getElementById('loginPassword');
    if (loginPhone) loginPhone.value = phone;
    if (loginPass) loginPass.value = newPassword;

    this.closeAllModals();
    this.switchAuthTab('login');
    if (window.soundEngine) window.soundEngine.playSuccessTone();
    this.showToast(`✅ Password reset for ${customer.name}! Ready to sign in.`, "success");
  }

  // --- Smart Store Scan URL Detection & Prompt Engine ---
  checkUrlForStoreScan() {
    const urlParams = new URLSearchParams(window.location.search);
    const storeScanParam = urlParams.get('store_scan') || urlParams.get('token') || urlParams.get('stamp') || urlParams.get('qr');

    if (storeScanParam) {
      const token = (typeof storeScanParam === 'string' && storeScanParam !== '1' && storeScanParam !== 'counter')
        ? storeScanParam
        : this.storeConfig.storeCode;

      // Clean the URL query string gracefully without reloading
      try {
        const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname;
        window.history.replaceState({ path: cleanUrl }, '', cleanUrl);
      } catch (e) {
        console.log(e);
      }

      // If logged in, automatically process the stamp without extra prompt dialog
      setTimeout(() => {
        if (this.currentUser) {
          this.processScannedCode(token);
        } else {
          sessionStorage.setItem('pending_store_token', token);
        }
      }, 350);
    } else {
      // Check if there was an active pending store token saved in sessionStorage
      const pending = sessionStorage.getItem('pending_store_token');
      if (pending && !this.currentUser) {
        this.showPendingScanBanner("Store Purchase QR is active! Sign in or register to claim your loyalty tick.");
      }
    }
  }

  openStoreScanModal(token = null) {
    // Popup modal completely disabled per user request
    return;
  }

  showPendingScanBanner(msg) {
    const alertEl = document.getElementById('pendingScanAlert');
    const msgEl = document.getElementById('pendingScanAlertMsg');
    if (alertEl && msgEl) {
      msgEl.innerText = msg;
      alertEl.style.display = 'flex';
    }
  }

  hidePendingScanBanner() {
    const alertEl = document.getElementById('pendingScanAlert');
    if (alertEl) alertEl.style.display = 'none';
  }

  // --- Step-by-Step Back Navigation & History Controller ---
  setupBackNavigation() {
    window.handleAppBack = () => this.handleBack();

    // Listen for mobile browser & iOS Safari back gestures / popstate
    window.addEventListener('popstate', () => {
      this.handleBack(true);
    });

    // Support ESC key on desktop/laptop keyboards
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        this.handleBack();
      }
    });
  }

  pushBackHistory(modalId) {
    if (typeof window !== 'undefined' && window.history && window.history.pushState) {
      try {
        window.history.pushState({ loyaltyBackModal: modalId || 'modal' }, '');
      } catch (_) {}
    }
  }

  handleBack(fromPopstate = false) {
    // 1. Check for any active modals in reverse DOM order
    const activeModals = Array.from(document.querySelectorAll('.modal-backdrop.active, .modal-backdrop[style*="display: flex"], .modal-backdrop[style*="display:flex"], .modal-backdrop[style*="display: block"], .modal-backdrop[style*="display:block"]'))
      .filter(m => {
        const style = window.getComputedStyle(m);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
      });

    if (activeModals.length > 0) {
      const topModal = activeModals[activeModals.length - 1];
      const modalId = topModal.id;

      if (modalId === 'scannerModal' && typeof this.stopLiveScanner === 'function') {
        this.stopLiveScanner();
      }
      if (modalId === 'repeatApprovalModal' && this.repeatApprovalPollTimer) {
        clearInterval(this.repeatApprovalPollTimer);
        this.repeatApprovalPollTimer = null;
      }

      topModal.classList.remove('active');
      topModal.style.setProperty('display', 'none', 'important');

      // Check if any other modal is still active
      const remaining = Array.from(document.querySelectorAll('.modal-backdrop.active, .modal-backdrop[style*="display: flex"], .modal-backdrop[style*="display:flex"], .modal-backdrop[style*="display: block"], .modal-backdrop[style*="display:block"]'))
        .filter(m => {
          const style = window.getComputedStyle(m);
          return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
        });

      if (!remaining || remaining.length === 0) {
        document.body.classList.remove('modal-open');
      }

      if (!fromPopstate && window.history && window.history.state && window.history.state.loyaltyBackModal) {
        try { window.history.back(); } catch (_) {}
      }
      return true;
    }

    // 2. Check if search or text inputs are focused
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
      document.activeElement.blur();
      return true;
    }

    // 3. Check if on auth screen and not in main login tab
    if (this.activeAuthTab && this.activeAuthTab !== 'login') {
      this.switchAuthTab('login');
      return true;
    }

    return false;
  }

  // --- Camera QR Scanner Engine ---
  openScannerModal() {
    const modal = document.getElementById('scannerModal');
    if (!modal) return;
    this.pushBackHistory('scannerModal');
    modal.classList.add('active');
    this.startLiveScanner();
  }

  setupModalScrollIsolation() {
    const updateBodyLock = () => {
      const activeBackdrop = document.querySelector('.modal-backdrop.active');
      if (activeBackdrop) {
        document.body.classList.add('modal-open');
      } else {
        document.body.classList.remove('modal-open');
      }
    };

    updateBodyLock();

    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => updateBodyLock());
      document.querySelectorAll('.modal-backdrop').forEach(modal => {
        observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
      });
    }
  }

  closeAllModals() {
    if (this.repeatApprovalPollTimer) {
      clearInterval(this.repeatApprovalPollTimer);
      this.repeatApprovalPollTimer = null;
    }
    document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.remove('active'));
    this.stopLiveScanner();
    document.body.classList.remove('modal-open');
  }

  startLiveScanner() {
    if (typeof Html5Qrcode === 'undefined') return;
    const qrContainer = document.getElementById('qr-reader-container');
    if (!qrContainer) return;

    if (!this.html5QrCode) {
      this.html5QrCode = new Html5Qrcode("qr-reader-container");
    }

    const config = {
      fps: 15,
      qrbox: { width: 250, height: 250 },
      aspectRatio: 1.0
    };

    this.html5QrCode.start(
      { facingMode: this.currentCameraFacing },
      config,
      (decodedText) => this.processScannedCode(decodedText),
      (error) => {}
    ).then(() => {
      this.isScanning = true;
    }).catch(err => {
      console.warn("Camera could not initialize (sandbox/permission):", err);
    });
  }

  stopLiveScanner() {
    if (this.html5QrCode && this.isScanning) {
      this.html5QrCode.stop().then(() => {
        this.isScanning = false;
      }).catch(err => console.log(err));
    }
  }

  toggleCameraFacing() {
    this.stopLiveScanner();
    this.currentCameraFacing = this.currentCameraFacing === "environment" ? "user" : "environment";
    setTimeout(() => this.startLiveScanner(), 200);
  }

  handleQrFileUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    if (!this.html5QrCode && typeof Html5Qrcode !== 'undefined') {
      const qrContainer = document.getElementById('qr-reader-container');
      if (qrContainer) {
        this.html5QrCode = new Html5Qrcode("qr-reader-container");
      }
    }

    if (this.html5QrCode) {
      this.html5QrCode.scanFile(file, true)
        .then(decodedText => this.processScannedCode(decodedText))
        .catch(err => {
          this.showToast("No QR code detected in this image. Try another.", "error");
        });
    }
  }

  processScannedCode(codeString) {
    if (!codeString || typeof codeString !== 'string') {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("⚠️ Invalid QR code. Please scan the official Store QR standee.", "error");
      return;
    }

    let token = null;
    try {
      const clean = codeString.trim();
      if (clean.includes('store_scan=')) {
        const match = clean.match(/store_scan=([^&;#\s]+)/);
        if (match && match[1]) token = decodeURIComponent(match[1]);
      } else if (clean.includes('token=')) {
        const match = clean.match(/token=([^&;#\s]+)/);
        if (match && match[1]) token = decodeURIComponent(match[1]);
      } else if (clean.startsWith('{')) {
        const parsed = JSON.parse(clean);
        if (parsed.code) token = parsed.code;
      } else if (clean === this.storeConfig.storeCode || clean === 'LOYALTY-REWARD-STORE-TOKEN-2026') {
        token = clean;
      }
    } catch (e) {
      console.warn("Error parsing scanned code:", e);
    }

    const expectedToken = this.storeConfig.storeCode || 'LOYALTY-REWARD-STORE-TOKEN-2026';
    const isValidToken = token && (token === expectedToken || token === 'LOYALTY-REWARD-STORE-TOKEN-2026' || token.startsWith('LOYALTY-REWARD-'));

    if (!isValidToken) {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast("⚠️ Unrecognized QR code. Please scan the official Store Counter QR code.", "error");
      return;
    }

    // If not logged in, save pending store token and switch to login tab directly
    if (!this.currentUser) {
      this.closeAllModals();
      sessionStorage.setItem('pending_store_token', token);
      this.switchAuthTab('login');
      this.showToast("Store QR detected! Please sign in or register to claim your tick.", "info");
      return;
    }

    // Check if card is already complete at 11/11
    if (this.currentUser.stamps >= MAX_STAMPS) {
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.closeAllModals();
      this.showToast("🎁 You already have 11/11 stamps! Showing your FREE GIFT voucher!", "gold");
      this.openRewardModal('gift');
      return;
    }

    // Two-Tier Protection for Wall Sticker:
    // 1st scan of the day: Instant frictionless automatic stamp.
    // 2nd (or more) scan on same day: Sends live approval request to Owner App & Cashier PIN bypass.
    const todayIso = new Date().toLocaleDateString('en-CA');
    const todayShort = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const hasStampTodayInHistory = this.currentUser.history && this.currentUser.history.some(h => 
      h.type === 'stamp' && (
        (h.date && h.date.startsWith(todayShort)) || 
        (h.date && h.date.includes(todayIso))
      )
    );
    const alreadyStampedToday = (this.currentUser.lastStampDate === todayIso) || Boolean(hasStampTodayInHistory);

    if (alreadyStampedToday) {
      this.showScannedToday();
      return;
    }

    // Cooldown check for 1st stamp (prevent accidental double scan within 15 seconds)
    const now = Date.now();
    if (now - this.lastScanTimestamp < 15000) {
      const waitSec = Math.ceil((15000 - (now - this.lastScanTimestamp)) / 1000);
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast(`⚠️ Stamp already registered! Please wait ${waitSec}s before scanning again.`, "gold");
      return;
    }

    // 1st stamp of today -> grant immediately!
    this.grantStampDirect();
  }

  grantStampDirect(noteSuffix = null) {
    const now = Date.now();
    this.lastScanTimestamp = now;
    const todayIso = new Date().toLocaleDateString('en-CA');
    this.currentUser.lastStampDate = todayIso;
    this.currentUser.stamps += 1;
    const stampNum = this.currentUser.stamps;

    let milestoneTag = '';
    if (stampNum === MILESTONE_20_OFF) milestoneTag = ' [🏷️ 20% OFF UNLOCKED]';
    else if (stampNum === MILESTONE_50_OFF) milestoneTag = ' [⚡ 50% OFF UNLOCKED]';
    else if (stampNum >= MAX_STAMPS) milestoneTag = ' [🎁 FREE GIFT UNLOCKED]';

    const stampTime = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const stampDate = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const note = noteSuffix 
      ? `Store Purchase (${noteSuffix}) - Tick #${stampNum} of ${MAX_STAMPS} Collected${milestoneTag}`
      : `Store Purchase - Tick #${stampNum} of ${MAX_STAMPS} Collected${milestoneTag}`;

    this.currentUser.history.unshift({
      date: `${stampDate}, ${stampTime}`,
      type: "stamp",
      note: note
    });

    this.saveCurrentUser();
    this.closeAllModals();

    if (this.currentUser.stamps >= MAX_STAMPS) {
      // 11th STAMP ACHIEVED! UNLOCK GRAND FREE GIFT!
      if (window.soundEngine) window.soundEngine.playGiftFanfare();
      this.triggerConfetti(true);
      this.showToast(`🎉 STAMP 11/11 COMPLETE! Grand Free Gift is UNLOCKED!`, "gold");
      this.render();
      setTimeout(() => this.openRewardModal('gift'), 800);
    } else if (this.currentUser.stamps === MILESTONE_50_OFF) {
      // 8th STAMP ACHIEVED! UNLOCK 50% OFF!
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.triggerConfetti(false);
      this.showToast(`⚡ STAMP 8/11 COMPLETE! 50% OFF Mega Offer is UNLOCKED!`, "gold");
      this.render();
      setTimeout(() => this.openRewardModal('offer50'), 750);
    } else if (this.currentUser.stamps === MILESTONE_20_OFF) {
      // 5th STAMP ACHIEVED! UNLOCK 20% OFF!
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.triggerConfetti(false);
      this.showToast(`🏷️ STAMP 5/11 COMPLETE! 20% OFF Offer is UNLOCKED!`, "gold");
      this.render();
      setTimeout(() => this.openRewardModal('offer20'), 750);
    } else {
      // Standard stamps
      if (window.soundEngine) window.soundEngine.playStampSound();
      this.triggerConfetti(false);
      let nextTarget = '';
      if (stampNum < MILESTONE_20_OFF) {
        const rem = MILESTONE_20_OFF - stampNum;
        nextTarget = `${rem} more to 20% OFF!`;
      } else if (stampNum < MILESTONE_50_OFF) {
        const rem = MILESTONE_50_OFF - stampNum;
        nextTarget = `${rem} more to 50% OFF!`;
      } else {
        const rem = MAX_STAMPS - stampNum;
        nextTarget = `${rem} more to Free Gift!`;
      }
      this.showToast(`✨ Stamp ${stampNum}/${MAX_STAMPS} Collected! (${nextTarget})`, "success");
      this.render();
    }
  }

  async initiateRepeatVisitApproval() {
    this.closeAllModals();
    this.showToast("⚠️ Daily stamp already collected! Extra visit today requires cashier approval.", "gold");
    const modal = document.getElementById('repeatApprovalModal');
    if (modal) modal.classList.add('active');

    const waitingBox = document.getElementById('approvalWaitingBox');
    if (waitingBox) {
      waitingBox.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: center; gap: 10px; margin-bottom: 8px;">
          <div style="width: 20px; height: 20px; border: 2.5px solid rgba(245, 158, 11, 0.2); border-top-color: #f59e0b; border-radius: 50%; animation: spin 0.8s linear infinite;"></div>
          <span style="font-size: 0.88rem; font-weight: 700; color: #fbbf24;">Waiting for Cashier Confirmation...</span>
        </div>
        <p style="font-size: 0.74rem; color: #94a3b8; margin: 0;">
          Please show your purchase bill to the cashier to approve.
        </p>
      `;
    }

    const requestId = "req_" + Date.now() + "_" + Math.floor(1000 + Math.random() * 9000);
    this.currentRepeatRequestId = requestId;
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const dateStr = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

    const reqData = {
      id: requestId,
      phone: this.currentUser.phone,
      name: this.currentUser.name,
      memberId: this.currentUser.memberId || '',
      currentStamps: this.currentUser.stamps,
      device: this.currentUser.deviceName || 'Mobile Device',
      timeStr,
      dateStr,
      timestamp: Date.now(),
      status: 'pending'
    };

    let sentViaSupabase = false;
    if (window.loyaltyDb && window.loyaltyDb.isReady) {
      sentViaSupabase = await window.loyaltyDb.createStampRequest(reqData);
      if (sentViaSupabase) {
        window.loyaltyDb.subscribeToRequestStatus(requestId, async (status) => {
          if (status === 'approved') {
            if (this.repeatApprovalPollTimer) clearInterval(this.repeatApprovalPollTimer);
            this.repeatApprovalPollTimer = null;
            this.closeAllModals();
            await this.syncWithServer();
            if (window.soundEngine) window.soundEngine.playStampSound();
            this.triggerConfetti(this.currentUser && this.currentUser.stamps >= MAX_STAMPS);
            this.showToast(`🎉 2nd Visit Approved! Stamp added by cashier! (${this.currentUser ? this.currentUser.stamps : ''}/${MAX_STAMPS})`, "success");
            this.render();
          } else if (status === 'declined') {
            if (this.repeatApprovalPollTimer) clearInterval(this.repeatApprovalPollTimer);
            this.repeatApprovalPollTimer = null;
            this.closeAllModals();
            if (window.soundEngine) window.soundEngine.playError();
            this.showToast("❌ 2nd visit stamp was declined by the store cashier.", "error");
          }
        });
      }
    }

    try {
      const resp = await fetch(`${API_BASE_URL}/api/stamp-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqData)
      });
      const data = await resp.json();
      if (data.success && data.requestId) {
        this.pollRepeatApprovalStatus(data.requestId);
        return;
      }
    } catch (e) {
      console.warn("Local server ping error:", e);
    }

    if (sentViaSupabase) {
      this.pollRepeatApprovalStatus(requestId);
    } else {
      this.showToast("Store terminal connecting. Cashier will approve on store screen.", "gold");
    }
  }

  pollRepeatApprovalStatus(requestId) {
    if (this.repeatApprovalPollTimer) clearInterval(this.repeatApprovalPollTimer);
    this.repeatApprovalPollTimer = setInterval(async () => {
      try {
        let status = null;
        if (window.loyaltyDb && window.loyaltyDb.isReady) {
          status = await window.loyaltyDb.getStampRequestStatus(requestId);
        }
        if (!status || status === 'not_found' || status === 'pending') {
          const resp = await fetch(`${API_BASE_URL}/api/stamp-request/status?id=${encodeURIComponent(requestId)}`, { cache: 'no-cache' });
          if (resp.ok) {
            const res = await resp.json();
            status = res.status;
          }
        }
        if (status === 'approved') {
          clearInterval(this.repeatApprovalPollTimer);
          this.repeatApprovalPollTimer = null;
          this.closeAllModals();
          await this.syncWithServer();
          if (window.soundEngine) window.soundEngine.playStampSound();
          this.triggerConfetti(this.currentUser && this.currentUser.stamps >= MAX_STAMPS);
          this.showToast(`🎉 2nd Visit Approved! Stamp added by cashier! (${this.currentUser ? this.currentUser.stamps : ''}/${MAX_STAMPS})`, "success");
          this.render();
        } else if (status === 'declined') {
          clearInterval(this.repeatApprovalPollTimer);
          this.repeatApprovalPollTimer = null;
          this.closeAllModals();
          if (window.soundEngine) window.soundEngine.playError();
          this.showToast("❌ 2nd visit stamp was declined by the store cashier.", "error");
        }
      } catch (e) {
        // Continue polling
      }
    }, 1500);
  }

  async verifyCashierPinDirect() {
    const pinInput = document.getElementById('manualCashierPinInput');
    const pin = pinInput ? pinInput.value.trim() : '';
    if (!pin || pin.length < 4) {
      this.showToast("Please enter the Cashier PIN.", "error");
      return;
    }
    // The PIN is checked on the server only; it is never stored in the app.
    const result = (window.loyaltyDb && window.loyaltyDb.approveWithCashierPin)
      ? await window.loyaltyDb.approveWithCashierPin(this.currentRepeatRequestId, pin)
      : { ok: false, error: 'No connection to the server.' };
    if (result.ok) {
      if (this.repeatApprovalPollTimer) clearInterval(this.repeatApprovalPollTimer);
      this.repeatApprovalPollTimer = null;
      if (pinInput) pinInput.value = '';
      this.closeAllModals();
      this.grantStampDirect("Cashier PIN Verified");
    } else {
      if (window.soundEngine) window.soundEngine.playError();
      this.showToast(result.error || "Incorrect Cashier PIN. Please ask the store staff.", "error");
    }
  }

  // --- Confetti Celebrations ---
  triggerConfetti(isGrand = false) {
    if (typeof confetti === 'undefined') return;

    if (isGrand) {
      const end = Date.now() + 2.5 * 1000;
      const colors = ['#f59e0b', '#10b981', '#34d399', '#fbbf24', '#ffffff'];
      (function frame() {
        confetti({ particleCount: 5, angle: 60, spread: 55, origin: { x: 0 }, colors });
        confetti({ particleCount: 5, angle: 120, spread: 55, origin: { x: 1 }, colors });
        if (Date.now() < end) requestAnimationFrame(frame);
      }());
    } else {
      confetti({
        particleCount: 45,
        spread: 60,
        origin: { y: 0.65 },
        colors: ['#10b981', '#34d399', '#f59e0b']
      });
    }
  }

  // --- Reward Unlocking & Redemption (20% OFF, 50% OFF, FREE GIFT) ---
  // One scan a day. A box the customer has to close, so it is not missed.
  showScannedToday() {
    this.closeAllModals();
    if (window.soundEngine) window.soundEngine.playError();
    if (document.getElementById('scannedTodayBox')) return;
    const box = document.createElement('div');
    box.id = 'scannedTodayBox';
    box.setAttribute('role', 'alertdialog');
    box.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,0.6);';
    box.innerHTML = '<div style="background:#fff;color:#2b1810;border-radius:18px;padding:26px 22px;max-width:320px;text-align:center;">'
      + '<div style="font-size:2.2rem;">⏳</div>'
      + '<p style="font-size:1.1rem;font-weight:800;line-height:1.4;margin:10px 0 18px;">You\'ve already scanned today. Please come back tomorrow.</p>'
      + '<button type="button" style="width:100%;padding:12px;border:0;border-radius:12px;background:#2b1810;color:#fff;font-weight:800;font-size:1rem;">OK</button></div>';
    box.querySelector('button').addEventListener('click', () => box.remove());
    document.body.appendChild(box);
  }

  openRewardModal(rewardType = 'gift') {
    if (!this.currentUser) return;
    const modal = document.getElementById('rewardModal');
    if (!modal) return;

    this.activeRewardModalType = rewardType;
    const last4 = (this.currentUser.phone ? this.currentUser.phone.slice(-4) : '0000');
    const rand2 = Math.floor(10 + Math.random() * 90);

    const iconEl = document.getElementById('rewardModalIcon');
    const titleEl = document.getElementById('rewardModalTitle');
    const subEl = document.getElementById('rewardModalSubtitle');
    const vTitle = document.getElementById('rewardVoucherTitle');
    const vDesc = document.getElementById('rewardVoucherDesc');
    const codeEl = document.getElementById('rewardVoucherCode');
    const btnTextEl = document.getElementById('redeemRewardBtnText');
    const footerNotice = document.getElementById('rewardModalFooterNotice');

    let claimCode = '';
    let qrPayload = {};

    if (rewardType === 'offer20') {
      claimCode = `OFFER20-${last4}-${rand2}`;
      if (iconEl) iconEl.innerText = '🏷️';
      if (titleEl) {
        titleEl.innerText = '20% OFF Unlocked!';
        titleEl.style.color = '#fbbf24';
      }
      if (subEl) subEl.innerText = "You've earned 5 stamps! Enjoy 20% OFF on your bill.";
      if (vTitle) vTitle.innerText = '20% Discount Voucher';
      if (vDesc) vDesc.innerText = 'Show this voucher to cashier for 20% discount on today’s bill!';
      if (btnTextEl) btnTextEl.innerText = '✓ Confirm 20% OFF with Cashier';
      if (footerNotice) footerNotice.innerText = 'Redeeming 20% OFF does not reset your card. Keep collecting for 50% OFF & Free Gift!';
      qrPayload = {
        type: 'REWARD_OFFER_20_PERCENT',
        member: this.currentUser.name,
        phone: this.currentUser.phone,
        voucher: claimCode,
        discount: '20%'
      };
    } else if (rewardType === 'offer50') {
      claimCode = `OFFER50-${last4}-${rand2}`;
      if (iconEl) iconEl.innerText = '⚡';
      if (titleEl) {
        titleEl.innerText = '50% OFF Mega Offer Unlocked!';
        titleEl.style.color = '#c084fc';
      }
      if (subEl) subEl.innerText = "You've earned 8 stamps! Enjoy 50% OFF on your bill.";
      if (vTitle) vTitle.innerText = '50% Mega Discount Voucher';
      if (vDesc) vDesc.innerText = 'Show this voucher to cashier for 50% discount on today’s bill!';
      if (btnTextEl) btnTextEl.innerText = '✓ Confirm 50% OFF with Cashier';
      if (footerNotice) footerNotice.innerText = 'Only 3 more stamps until your Grand Free Gift! Stamps continue towards Stamp 11.';
      qrPayload = {
        type: 'REWARD_OFFER_50_PERCENT',
        member: this.currentUser.name,
        phone: this.currentUser.phone,
        voucher: claimCode,
        discount: '50%'
      };
    } else {
      // Grand Free Gift (Stamp 11)
      rewardType = 'gift';
      this.activeRewardModalType = 'gift';
      claimCode = `GIFT-${last4}-${rand2}`;
      if (iconEl) iconEl.innerText = '🎁';
      if (titleEl) {
        titleEl.innerText = 'Grand Free Gift Unlocked!';
        titleEl.style.color = 'var(--gold-light)';
      }
      if (subEl) subEl.innerText = `You have collected all ${MAX_STAMPS} loyalty stamps!`;
      if (vTitle) vTitle.innerText = 'Free Gift Reward';
      if (vDesc) vDesc.innerText = this.storeConfig.rewardTitle || 'Free Signature Beverage or Gourmet Pastry of your choice!';
      if (btnTextEl) btnTextEl.innerText = 'Approve & Redeem Free Gift with Cashier';
      if (footerNotice) footerNotice.innerText = `Once approved, your card will reset back to 0 so you can collect ${MAX_STAMPS} more stamps for your next reward!`;
      qrPayload = {
        type: 'REWARD_REDEMPTION_11_TICKS',
        member: this.currentUser.name,
        phone: this.currentUser.phone,
        voucher: claimCode,
        store: this.storeConfig.name
      };
    }

    if (codeEl) codeEl.innerText = claimCode;

    const voucherQrBox = document.getElementById('rewardVoucherQr');
    if (voucherQrBox && typeof QRCode !== 'undefined') {
      voucherQrBox.innerHTML = '';
      new QRCode(voucherQrBox, {
        text: JSON.stringify(qrPayload),
        width: 140,
        height: 140,
        colorDark: "#000000",
        colorLight: "#ffffff",
        correctLevel: QRCode.CorrectLevel.M
      });
    }

    this.pushBackHistory('rewardModal');
    modal.classList.add('active');
  }

  handleRedeemOffer(percent) {
    if (!this.currentUser) return;
    const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

    this.currentUser.history.unshift({
      date: `${date}, ${time}`,
      type: "reward",
      note: `🏷️ ${percent}% OFF OFFER REDEEMED AT COUNTER`
    });

    this.saveCurrentUser();
    this.closeAllModals();

    if (window.soundEngine) window.soundEngine.playSuccessTone();
    this.triggerConfetti(false);
    this.showToast(`✅ ${percent}% OFF Discount verified & applied! Your card continues towards ${percent === 20 ? '50% OFF and Free Gift' : 'your Grand Free Gift'}!`, "gold");
    this.render();
  }

  handleRedeemGift() {
    if (!this.currentUser || this.currentUser.stamps < MAX_STAMPS) return;

    this.currentUser.stamps = 0;
    this.currentUser.giftsEarned = (this.currentUser.giftsEarned || 0) + 1;

    const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    this.currentUser.history.unshift({
      date: `${date}, ${time}`,
      type: "reward",
      note: `🎁 FREE GIFT REDEEMED: ${this.storeConfig.rewardTitle}`
    });

    this.saveCurrentUser();
    this.closeAllModals();

    if (window.soundEngine) window.soundEngine.playSuccessTone();
    this.triggerConfetti(true);
    this.showToast(`🎁 Free Gift redeemed! A fresh 11-tick card is ready for your next purchases!`, "gold");
    this.render();
  }

  // --- In-App Version & Update System ---
  openSettingsModal() {
    this.closeAllModals();
    const modal = document.getElementById('settingsModal');
    if (!modal) return;

    const accountSection = document.getElementById('settingsAccountSection');
    if (accountSection) {
      accountSection.style.display = this.currentUser ? 'block' : 'none';
    }

    const profileSection = document.getElementById('settingsProfileSection');
    if (profileSection) {
      profileSection.style.display = this.currentUser ? 'block' : 'none';
      const nameInput = document.getElementById('editCustomerNameInput');
      const phoneDisplay = document.getElementById('settingsCustomerPhoneDisplay');
      const saveStatus = document.getElementById('editNameSaveStatus');
      if (saveStatus) saveStatus.style.display = 'none';
      if (this.currentUser) {
        if (nameInput) nameInput.value = this.currentUser.name || '';
        if (phoneDisplay) phoneDisplay.textContent = this.currentUser.phone || '-';
      }
    }

    this.pushBackHistory('settingsModal');
    modal.classList.add('active');
    this.checkForAppUpdates(false);
  }

  async handleSaveCustomerName() {
    if (!this.currentUser) return;
    const nameInput = document.getElementById('editCustomerNameInput');
    const saveBtn = document.getElementById('saveCustomerNameBtn');
    const saveStatus = document.getElementById('editNameSaveStatus');
    if (!nameInput) return;

    const newName = nameInput.value.trim();
    if (!newName) {
      this.showToast("Please enter a valid customer name", "error");
      nameInput.focus();
      return;
    }

    if (newName.length < 2) {
      this.showToast("Name must be at least 2 characters", "error");
      nameInput.focus();
      return;
    }

    if (newName === this.currentUser.name) {
      this.showToast("Name is already up to date ✓", "info");
      return;
    }

    const oldName = this.currentUser.name;
    this.currentUser.name = newName;
    this.saveCurrentUser();

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<span>Saving...</span>';
    }

    let saved = false;
    try {
      saved = await this.pushUserToServer(this.currentUser);
    } catch (e) {
      console.warn("Failed to sync customer name to cloud:", e);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<span>💾 Save</span>';
      }
    }

    if (saveStatus) {
      saveStatus.style.display = 'inline-block';
      setTimeout(() => {
        if (saveStatus) saveStatus.style.display = 'none';
      }, 2500);
    }

    this.render();
    if (window.soundEngine) window.soundEngine.playSuccessTone();
    this.showToast(saved ? `Customer name updated to "${newName}"! ✓` : "Name saved on this phone only. It will be sent when you are online.", saved ? "success" : "error");
  }

  isUpdateAvailable(targetVer, currentVer, remoteCode, currentCode) {
    if (!targetVer || !currentVer) return false;
    const cleanT = String(targetVer).trim().toLowerCase().replace(/^v/, '');
    const cleanC = String(currentVer).trim().toLowerCase().replace(/^v/, '');
    if (cleanT === cleanC) return false;

    // If version codes differ (e.g. 37 > 36), version code is the ground truth
    if (typeof remoteCode === 'number' && typeof currentCode === 'number' && !isNaN(remoteCode) && !isNaN(currentCode)) {
      if (remoteCode > currentCode) return true;
      if (remoteCode <= currentCode) return false;
    }

    // Otherwise strictly check if target semver is newer (NEVER return true on older or equal versions)
    return this.isNewerVersion(cleanT, cleanC, remoteCode, currentCode);
  }

  isNewerVersion(remoteVer, currentVer, remoteCode, currentCode) {
    if (!remoteVer || !currentVer) return false;

    // Check version codes if available (e.g. Build 37 > Build 36)
    if (typeof remoteCode === 'number' && typeof currentCode === 'number' && !isNaN(remoteCode) && !isNaN(currentCode) && remoteCode !== currentCode) {
      return remoteCode > currentCode;
    }

    const cleanR = String(remoteVer).trim().toLowerCase().replace(/^v/, '');
    const cleanC = String(currentVer).trim().toLowerCase().replace(/^v/, '');
    if (cleanR === cleanC) return false;

    const parse = (v) => String(v).replace(/^[^\d]*/, '').split('.').map(n => parseInt(n, 10) || 0);
    const r = parse(cleanR);
    const c = parse(cleanC);
    const len = Math.max(r.length, c.length);
    for (let i = 0; i < len; i++) {
      const rNum = r[i] || 0;
      const cNum = c[i] || 0;
      if (rNum > cNum) return true;
      if (rNum < cNum) return false;
    }
    return false;
  }

  async verifyGitHubLiveRelease(targetVer, targetCode) {
    const isIos = !!window.IosBridge || /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isAndroid = !isIos && (!!window.AndroidBridge || /android/i.test(navigator.userAgent));
    if (!isAndroid) return true;

    try {
      const resp = await fetch(`https://sughan21.github.io/New-loyal-cards/data/version.json?_t=${Date.now()}`, {
        cache: 'no-store'
      });
      if (!resp.ok) return false;
      const live = await resp.json();
      if (!live || live.offline) return false;
      const liveVer = live.customerVersion || live.version;
      const liveCode = Number(live.customerVersionCode || live.versionCode || 0) || undefined;
      if (!liveVer || !this.isUpdateAvailable(liveVer, this.appVersion, liveCode, this.versionCode)) {
        return false;
      }
      if (targetVer && this.isNewerVersion(targetVer, liveVer, targetCode, liveCode)) {
        return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  async checkForAppUpdates(isManual = false) {
    const checkBtn = document.getElementById('manualCheckUpdateBtn');
    const checkBtnText = document.getElementById('checkUpdateBtnText');
    if (isManual && checkBtn) {
      checkBtn.classList.add('spinning');
      if (checkBtnText) checkBtnText.textContent = "Checking...";
    }

    // Ensure Current Version chip always reflects the true running version immediately
    const initialCurVerEl = document.getElementById('currentVerDisplay');
    if (initialCurVerEl) {
      initialCurVerEl.innerHTML = `<span class="version-num">v${this.appVersion}</span><span class="version-chip-badge latest" id="currentVerBadge">Latest ✅</span>`;
    }

    let updateData = null;
    let isBroadcastedByOwner = false;

    // 1. Primary priority: Check Owner Broadcast from Supabase Realtime Cloud (__APP_CONFIG_VERSION__)
    let cloudConfig = null;
    if (window.loyaltyDb && window.loyaltyDb.isReady) {
      try {
        cloudConfig = await window.loyaltyDb.fetchAppVersion();
      } catch (e) {}
    }
    // Direct REST fallback if supabase-js client is still initializing
    if (!cloudConfig) {
      try {
        const resp = await fetch(`https://rhqpiskqgfmotazjzbnm.supabase.co/rest/v1/customers?phone=eq.__APP_CONFIG_VERSION__&select=name,stamps,history&_t=${Date.now()}`, {
          cache: 'no-store',
          headers: {
            'apikey': 'sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY',
            'Authorization': 'Bearer sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY'
          }
        });
        if (resp.ok) {
          const rows = await resp.json();
          if (Array.isArray(rows) && rows.length > 0 && Array.isArray(rows[0].history) && rows[0].history.length > 0) {
            cloudConfig = rows[0].history[0];
          }
        }
      } catch (e) {}
    }
    if (cloudConfig) {
      const targetCustomerVer = cloudConfig.broadcastVersion || cloudConfig.customerVersion || cloudConfig.version;
      const targetCustomerCode = cloudConfig.broadcastVersionCode || cloudConfig.customerVersionCode || cloudConfig.versionCode;
      if (cloudConfig.broadcastByOwner === true && targetCustomerVer && this.isUpdateAvailable(targetCustomerVer, this.appVersion, targetCustomerCode, this.versionCode)) {
        updateData = cloudConfig;
        isBroadcastedByOwner = true;
      }
    }

    // 2. Secondary check: Direct updateAlert sent to this customer's card by Store Owner
    if (this.currentUser && this.currentUser.updateAlert && this.currentUser.updateAlert.targetVersion) {
      const alertVer = this.currentUser.updateAlert.targetVersion;
      if (this.isUpdateAvailable(alertVer, this.appVersion)) {
        if (!updateData) {
          isBroadcastedByOwner = true;
          updateData = {
            version: alertVer,
            customerVersion: alertVer,
            broadcastVersion: alertVer,
            broadcastByOwner: true,
            notes: "Store Owner released a new update for your Loyalty Pass!"
          };
        }
      } else {
        // Clear stale update alert that is no longer newer than installed version
        delete this.currentUser.updateAlert;
        this.saveCurrentUser();
      }
    }

    // 3. Fallback: Check local terminal broadcast in localStorage (if testing in same browser environment)
    if (!updateData) {
      try {
        const broadcastStr = localStorage.getItem('loyalty_broadcast_version');
        if (broadcastStr) {
          const parsed = JSON.parse(broadcastStr);
          const targetVer = parsed.broadcastVersion || parsed.customerVersion || parsed.version;
          const targetCode = parsed.broadcastVersionCode || parsed.customerVersionCode || parsed.versionCode;
          if (parsed.broadcastByOwner === true && targetVer && this.isUpdateAvailable(targetVer, this.appVersion, targetCode, this.versionCode)) {
            updateData = parsed;
            isBroadcastedByOwner = true;
          } else {
            // Clean up stale or outdated local broadcast
            localStorage.removeItem('loyalty_broadcast_version');
            localStorage.removeItem('loyalty_cached_version');
          }
        }
      } catch (e) {}
    }

    // Also check if GitHub actually hosts the newer APK before prompting Android users
    if (isBroadcastedByOwner && updateData) {
      const checkVer = updateData.broadcastVersion || updateData.customerVersion || updateData.version;
      const checkCode = updateData.broadcastVersionCode || updateData.customerVersionCode || updateData.versionCode;
      const isLiveOnGitHub = await this.verifyGitHubLiveRelease(checkVer, checkCode);
      if (!isLiveOnGitHub) {
        isBroadcastedByOwner = false;
        updateData = null;
      }
    }

    if (isManual && checkBtn) {
      checkBtn.classList.remove('spinning');
      if (checkBtnText) checkBtnText.textContent = "Check for Updates";
    }

    // STAGED ROLLOUT ENFORCEMENT:
    // Every update must appear FIRST in the Owner App.
    // The Customer App must ONLY update AFTER the owner clicks "📢 Broadcast to Customers"!
    // If the owner has NOT clicked "Broadcast to Customers", the customer app will NOT show any update banner or modal.
    if (!isBroadcastedByOwner || !updateData) {
      if (isManual) {
        this.showToast("Your Loyalty Pass is up to date! ✅", "success");
      }
      this.renderUpdateTopBanner(false);
      const newUpdateBanner = document.getElementById('newUpdateBanner');
      if (newUpdateBanner) newUpdateBanner.style.setProperty('display', 'none', 'important');
      const updateVersionStrip = document.getElementById('updateVersionStrip');
      const versionChipArrow = document.getElementById('versionChipArrow');
      const newVersionChip = document.getElementById('newVersionChip');
      if (updateVersionStrip) updateVersionStrip.classList.remove('has-update');
      if (versionChipArrow) versionChipArrow.style.setProperty('display', 'none', 'important');
      if (newVersionChip) newVersionChip.style.setProperty('display', 'none', 'important');
      ['settingsUpdateBadge', 'customerSettingsBadge', 'authSettingsBadge'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.style.setProperty('display', 'none', 'important');
      });
      const updateIconPulse = document.getElementById('updateIconPulse');
      const updateIconSymbol = document.getElementById('updateIconSymbol');
      const updateStatusTitle = document.getElementById('updateStatusTitle');
      const updateStatusSubtitle = document.getElementById('updateStatusSubtitle');
      if (updateIconPulse) updateIconPulse.classList.remove('has-update');
      if (updateIconSymbol) updateIconSymbol.textContent = '✅';
      if (updateStatusTitle) updateStatusTitle.textContent = 'App is up to date';
      if (updateStatusSubtitle) updateStatusSubtitle.textContent = `You have the latest version installed`;
      return;
    }

    this.latestUpdateInfo = updateData;

    const targetCustomerVer = updateData.broadcastVersion || updateData.customerVersion || updateData.version;
    const hasNewVersion = this.isUpdateAvailable(targetCustomerVer, this.appVersion, updateData.versionCode || updateData.customerVersionCode, this.versionCode);

    const badgeIds = ['settingsUpdateBadge', 'customerSettingsBadge', 'authSettingsBadge'];
    const updateIconPulse = document.getElementById('updateIconPulse');
    const updateIconSymbol = document.getElementById('updateIconSymbol');
    const updateStatusTitle = document.getElementById('updateStatusTitle');
    const updateStatusSubtitle = document.getElementById('updateStatusSubtitle');
    const newUpdateBanner = document.getElementById('newUpdateBanner');
    const newUpdateVerText = document.getElementById('newUpdateVerText');
    const newUpdateNotesText = document.getElementById('newUpdateNotesText');

    const updateVersionStrip = document.getElementById('updateVersionStrip');
    const currentVerDisplay = document.getElementById('currentVerDisplay');
    const versionChipArrow = document.getElementById('versionChipArrow');
    const newVersionChip = document.getElementById('newVersionChip');
    const newVerDisplay = document.getElementById('newVerDisplay');

    if (currentVerDisplay) {
      currentVerDisplay.innerHTML = `<span class="version-num">v${this.appVersion}</span><span class="version-chip-badge ${hasNewVersion ? 'installed' : 'latest'}">${hasNewVersion ? 'Installed' : 'Latest ✅'}</span>`;
    }

    if (hasNewVersion) {
      if (updateVersionStrip) updateVersionStrip.classList.add('has-update');
      if (versionChipArrow) versionChipArrow.style.setProperty('display', 'flex', 'important');
      if (newVersionChip) newVersionChip.style.setProperty('display', 'flex', 'important');
      if (newVerDisplay) {
        newVerDisplay.innerHTML = `<span class="version-num">v${targetCustomerVer}</span><span class="version-chip-badge update">⚡ New</span>`;
      }

      // Show glowing red notification badge on all Settings icons
      badgeIds.forEach(id => {
        const b = document.getElementById(id);
        if (b) b.style.setProperty('display', 'block', 'important');
      });

      if (updateIconPulse) updateIconPulse.classList.add('has-update');
      if (updateIconSymbol) updateIconSymbol.textContent = '⚡';
      if (updateStatusTitle) updateStatusTitle.textContent = 'New Update Available!';
      if (updateStatusSubtitle) updateStatusSubtitle.textContent = `Version ${targetCustomerVer} is ready to install`;

      if (newUpdateBanner) {
        newUpdateBanner.classList.add('visible');
        newUpdateBanner.style.setProperty('display', 'flex', 'important');
      }
      if (newUpdateVerText) newUpdateVerText.textContent = `Version ${targetCustomerVer} Available`;
      if (newUpdateNotesText) newUpdateNotesText.textContent = updateData.notes || updateData.description || 'New features, improvements and fixes.';

      // Dynamically populate What's New Feature List
      const featureListEl = document.getElementById('newUpdateFeatureList');
      if (featureListEl) {
        featureListEl.innerHTML = '';
        let items = [];

        if (Array.isArray(updateData.features) && updateData.features.length > 0) {
          items = updateData.features;
        } else if (updateData.notes) {
          items = updateData.notes.split(/\n|•|;|\band\b|(?<=\.)\s+/).map(s => s.trim().replace(/^[-*•]\s*/, '')).filter(s => s.length > 4);
        }

        if (items.length === 0) {
          items = [
            "Seamless 1-tap app updates without uninstalling",
            "Instant cloud stamp & reward sync",
            "Apple iPhone Safari pass & Android dual mode",
            "Verified release security & performance fixes"
          ];
        }

        items.forEach(feat => {
          const itemEl = document.createElement('div');
          itemEl.className = 'new-update-feature-item';
          itemEl.innerHTML = `<span class="new-update-feature-dot">✓</span><span>${feat}</span>`;
          featureListEl.appendChild(itemEl);
        });
      }

      // Deliver instant system notification to customer
      if (window.AndroidBridge && typeof window.AndroidBridge.postNativeNotification === 'function') {
        window.AndroidBridge.postNativeNotification(
          "⚡ Sugar Cubes Loyalty Pass Update",
          `Version ${targetCustomerVer} is ready to install! Tap to update.`
        );
      } else if ('Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification("⚡ Sugar Cubes Loyalty Pass Update", {
            body: `Version ${targetCustomerVer} is ready to install! Tap to update.`,
            icon: './icons/icon-192.png'
          });
        } catch (_) {}
      }

      // Auto show Update Modal on app open with Update button and Remind Me Later
      const isSnoozedSession = sessionStorage.getItem('customer_update_snooze_session') === 'true';
      if (!isSnoozedSession || isManual) {
        setTimeout(() => {
          this.showOwnerUpdateAlertModal(
            updateData.notes || `Version ${targetCustomerVer} is ready to install! Update now to enjoy the latest rewards and features.`,
            targetCustomerVer
          );
        }, 500);
      }

      if (isManual) {
        this.showToast(`⚡ New version ${updateData.version} is available!`, "gold");
      }
    } else {
      if (updateVersionStrip) updateVersionStrip.classList.remove('has-update');
      if (versionChipArrow) versionChipArrow.style.setProperty('display', 'none', 'important');
      if (newVersionChip) newVersionChip.style.setProperty('display', 'none', 'important');

      badgeIds.forEach(id => {
        const b = document.getElementById(id);
        if (b) b.style.setProperty('display', 'none', 'important');
      });

      if (updateIconPulse) updateIconPulse.classList.remove('has-update');
      if (updateIconSymbol) updateIconSymbol.textContent = '✅';
      if (updateStatusTitle) updateStatusTitle.textContent = 'App is up to date';
      if (updateStatusSubtitle) updateStatusSubtitle.textContent = `You have the latest version installed`;

      if (newUpdateBanner) {
        newUpdateBanner.classList.remove('visible');
        newUpdateBanner.style.setProperty('display', 'none', 'important');
      }

      if (isManual) {
        this.showToast(`✅ You are using the latest version (v${this.appVersion})`, "success");
      }
    }
  }

  setupApkDownloadHooks() {
    window.onApkDownloadStart = () => {
      const actionBtn = document.getElementById('ownerUpdateModalActionBtn');
      const progressBox = document.getElementById('ownerUpdateProgressBox');
      const progressBar = document.getElementById('ownerUpdateProgressBar');
      const progressStatus = document.getElementById('ownerUpdateProgressStatus');
      if (actionBtn) {
        actionBtn.innerHTML = '⏳ Downloading Update...';
        actionBtn.style.opacity = '0.85';
        actionBtn.style.pointerEvents = 'none';
      }
      if (progressBox) progressBox.style.display = 'block';
      if (progressBar) progressBar.style.width = '10%';
      if (progressStatus) progressStatus.textContent = 'Connecting & downloading update package (10.3 MB)...';
    };

    window.onApkDownloadProgress = (percent) => {
      const actionBtn = document.getElementById('ownerUpdateModalActionBtn');
      const progressBox = document.getElementById('ownerUpdateProgressBox');
      const progressBar = document.getElementById('ownerUpdateProgressBar');
      const progressStatus = document.getElementById('ownerUpdateProgressStatus');
      if (progressBox) progressBox.style.display = 'block';
      if (actionBtn) actionBtn.innerHTML = `⏳ Downloading... ${percent}%`;
      if (progressBar) progressBar.style.width = `${percent}%`;
      if (progressStatus) progressStatus.textContent = `Downloading update: ${percent}% (10.3 MB)`;
    };

    window.onApkDownloadComplete = () => {
      const actionBtn = document.getElementById('ownerUpdateModalActionBtn');
      const progressBar = document.getElementById('ownerUpdateProgressBar');
      const progressStatus = document.getElementById('ownerUpdateProgressStatus');
      if (actionBtn) actionBtn.innerHTML = '✅ Ready! Launching Installer...';
      if (progressBar) progressBar.style.width = '100%';
      if (progressStatus) progressStatus.textContent = 'Download complete! Opening Android installer...';
      setTimeout(() => {
        this.closeOwnerUpdateModal();
      }, 3500);
    };

    window.onApkDownloadError = (errMsg) => {
      const actionBtn = document.getElementById('ownerUpdateModalActionBtn');
      const progressStatus = document.getElementById('ownerUpdateProgressStatus');
      if (actionBtn) {
        actionBtn.innerHTML = '⚠️ Tap to Download in Browser';
        actionBtn.style.opacity = '1';
        actionBtn.style.pointerEvents = 'auto';
        actionBtn.onclick = () => {
          window.location.href = 'https://github.com/sughan21/New-loyal-cards/releases/latest/download/LoyaltyPass-Customer.apk';
        };
      }
      if (progressStatus) {
        progressStatus.innerHTML = '<span style="color:#ef4444; font-weight:700;">Download interrupted. Tap button above to download directly in browser.</span>';
      }
    };
  }

  showOwnerUpdateAlertModal(note, targetVer) {
    const modal = document.getElementById('customerOwnerUpdateModal');
    if (!modal) return;
    const title = document.getElementById('ownerUpdateModalTitle');
    const desc = document.getElementById('ownerUpdateModalDesc');
    const actionBtn = document.getElementById('ownerUpdateModalActionBtn') ||
                      modal.querySelector('.btn-update-now') ||
                      modal.querySelector('button[onclick*="handleApplyUpdate"]');
    const progressBox = document.getElementById('ownerUpdateProgressBox');
    const progressBar = document.getElementById('ownerUpdateProgressBar');
    if (progressBox) progressBox.style.display = 'none';
    if (progressBar) progressBar.style.width = '0%';

    let target = targetVer;
    if (!target && this.latestUpdateInfo) {
      target = this.latestUpdateInfo.customerVersion || this.latestUpdateInfo.version;
    }
    if (!target) {
      target = this.appVersion || "1.0";
    }
    if (title) title.textContent = `New Update Available (v${target})`;
    if (desc && note) desc.textContent = note;
    if (actionBtn) {
      actionBtn.innerHTML = `🚀 Update & Install Now (v${target})`;
      actionBtn.style.opacity = '1';
      actionBtn.style.pointerEvents = 'auto';
    }
    this.pushBackHistory('customerOwnerUpdateModal');
    modal.classList.add('active');
    modal.style.setProperty('display', 'flex', 'important');
    document.body.classList.add('modal-open');
    if (window.soundEngine) window.soundEngine.playSuccessTone();
  }

  remindLaterUpdate() {
    try {
      sessionStorage.setItem('customer_update_snooze_session', 'true');
      localStorage.removeItem('customer_update_snooze_version');
      localStorage.removeItem('loyalty_update_remind_later_until');
      localStorage.removeItem('loyalty_update_remind_later');
    } catch (_) {}
    this.closeOwnerUpdateModal();
    this.showToast("🕒 We'll remind you about the update later.", "info");
  }

  closeOwnerUpdateModal() {
    const modal = document.getElementById('customerOwnerUpdateModal');
    if (modal) {
      modal.classList.remove('active');
      modal.style.setProperty('display', 'none', 'important');
      document.body.classList.remove('modal-open');
    }
  }

  renderUpdateTopBanner(show, targetVer) {
    const banner = document.getElementById('customerUpdateTopBanner');
    if (!banner) return;
    if (show) {
      banner.style.setProperty('display', 'flex', 'important');
      const textEl = banner.querySelector('.banner-text');
      if (textEl) {
        textEl.innerHTML = `Store Owner sent an update alert! <strong>Tap to update to v${targetVer || '1.6.9'}</strong>`;
      }
    } else {
      banner.style.setProperty('display', 'none', 'important');
    }
  }

  handleApplyUpdate() {
    const isIos = !!window.IosBridge || /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isAndroid = !isIos && (!!window.AndroidBridge || /android/i.test(navigator.userAgent));
    const customerApkUrl = 'https://github.com/sughan21/New-loyal-cards/releases/latest/download/LoyaltyPass-Customer.apk';
    const actionBtn = document.getElementById('ownerUpdateModalActionBtn');
    const progressBox = document.getElementById('ownerUpdateProgressBox');
    const progressBar = document.getElementById('ownerUpdateProgressBar');
    const progressStatus = document.getElementById('ownerUpdateProgressStatus');

    if (actionBtn) {
      actionBtn.innerHTML = '⏳ Downloading Update... (Please wait)';
      actionBtn.style.opacity = '0.85';
      actionBtn.style.pointerEvents = 'none';
    }
    if (progressBox) progressBox.style.display = 'block';
    if (progressBar) progressBar.style.width = '8%';

    if (isAndroid) {
      this.showToast("⚡ Downloading updated Loyalty Pass APK...", "gold");

      if (window.AndroidBridge && typeof window.AndroidBridge.downloadApk === 'function') {
        window.AndroidBridge.downloadApk(customerApkUrl);
        return;
      }

      // Browser fallback: direct navigation triggers browser download manager
      window.location.href = customerApkUrl;
    } else {
      // iPhone / Desktop Web
      this.closeOwnerUpdateModal();
      this.handleClearCache();
    }
  }

  async handleClearCache() {
    this.showToast("⚡ Refreshing application cache...", "info");
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          await reg.unregister();
        }
      }
      this.showToast("✅ Cache cleared! Reloading fresh version...", "success");
      setTimeout(() => {
        window.location.reload(true);
      }, 600);
    } catch (e) {
      window.location.reload(true);
    }
  }

  handleCashierManualRedeem() {
    const codeInput = document.getElementById('cashierVoucherCode');
    const code = codeInput ? codeInput.value.trim().toUpperCase() : '';

    if (!code) {
      this.showToast("Please enter customer's voucher code.", "error");
      return;
    }

    const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

    if (code.startsWith('OFFER20')) {
      let customer = this.users.find(u => u.stamps >= MILESTONE_20_OFF);
      if (!customer && this.currentUser && this.currentUser.stamps >= MILESTONE_20_OFF) {
        customer = this.currentUser;
      }
      if (!customer) {
        this.showToast("No active 20% OFF voucher found for this code (requires 5+ stamps).", "error");
        return;
      }
      customer.history.unshift({
        date: `${date}, ${time}`,
        type: "reward",
        note: `🏷️ 20% OFF DISCOUNT REDEEMED AT COUNTER`
      });
      this.saveUsers();
      if (this.currentUser && this.currentUser.phone === customer.phone) this.currentUser = customer;
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.showToast(`🏷️ 20% OFF verified & applied for ${customer.name}! Card continues towards 11 stamps!`, "gold");
      if (codeInput) codeInput.value = '';
      this.render();
      return;
    }

    if (code.startsWith('OFFER50')) {
      let customer = this.users.find(u => u.stamps >= MILESTONE_50_OFF);
      if (!customer && this.currentUser && this.currentUser.stamps >= MILESTONE_50_OFF) {
        customer = this.currentUser;
      }
      if (!customer) {
        this.showToast("No active 50% OFF voucher found for this code (requires 8+ stamps).", "error");
        return;
      }
      customer.history.unshift({
        date: `${date}, ${time}`,
        type: "reward",
        note: `⚡ 50% OFF DISCOUNT REDEEMED AT COUNTER`
      });
      this.saveUsers();
      if (this.currentUser && this.currentUser.phone === customer.phone) this.currentUser = customer;
      if (window.soundEngine) window.soundEngine.playSuccessTone();
      this.showToast(`⚡ 50% OFF verified & applied for ${customer.name}! Only 3 more stamps for Free Gift!`, "gold");
      if (codeInput) codeInput.value = '';
      this.render();
      return;
    }

    // Default: Free Gift (GIFT-XXXX)
    let customer = this.users.find(u => u.stamps >= MAX_STAMPS);
    if (!customer && this.currentUser && this.currentUser.stamps >= MAX_STAMPS) {
      customer = this.currentUser;
    }

    if (!customer) {
      this.showToast("No active reward voucher found for this code.", "error");
      return;
    }

    customer.stamps = 0;
    customer.giftsEarned = (customer.giftsEarned || 0) + 1;
    customer.history.unshift({
      date: `${date}, ${time}`,
      type: "reward",
      note: `🎁 GIFT REDEEMED AT COUNTER: ${this.storeConfig.rewardTitle}`
    });

    this.saveUsers();
    if (this.currentUser && this.currentUser.phone === customer.phone) {
      this.currentUser = customer;
    }

    if (window.soundEngine) window.soundEngine.playSuccessTone();
    this.showToast(`🎁 Gift verified & redeemed for ${customer.name}! Card reset to 0/11 for next cycle.`, "gold");
    if (codeInput) codeInput.value = '';
    this.render();
  }

  // --- 3D Card Parallax Tilt & Sheen ---
  setupCardParallax() {
    const card = document.getElementById('loyaltyCard3D');
    if (!card) return;

    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;

      const rotateX = ((y - centerY) / centerY) * -9;
      const rotateY = ((x - centerX) / centerX) * 9;

      card.style.transform = `rotateX(${rotateX}deg) rotateY(${rotateY}deg)`;
    });

    card.addEventListener('mouseleave', () => {
      card.style.transform = 'rotateX(0deg) rotateY(0deg)';
    });
  }

  // --- Service Worker & PWA Setup ---
  setupPWA() {
    window.addEventListener('beforeinstallprompt', (e) => {
      // Prevent browser default install banner inside APK / web environment
      e.preventDefault();
    });

    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(err => console.log(err));
    }
  }

  // --- Toast System ---
  showToast(message, type = "normal") {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    // Clear previous toasts so multiple toasts don't stack or stay permanently
    container.innerHTML = '';

    const toast = document.createElement('div');
    toast.className = `custom-toast ${type}`;

    let iconSvg = '';
    if (type === 'success') {
      iconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    } else if (type === 'gold') {
      iconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`;
    } else if (type === 'error') {
      iconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`;
    }

    toast.innerHTML = `${iconSvg}<span></span>`;
    toast.querySelector('span').textContent = message;
    container.appendChild(toast);

    // Auto-hide toast after 3.2 seconds
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => {
        if (toast.parentElement) toast.remove();
      }, 300);
    }, 3200);
  }

  // --- Main Render Function (Customer Loyalty Pass) ---
  render() {
    const authView = document.getElementById('authView');
    const customerDashboard = document.getElementById('customerDashboard');

    // Customer Not Logged in -> Show Auth View
    if (!this.currentUser) {
      if (authView) authView.style.display = 'block';
      if (customerDashboard) customerDashboard.style.display = 'none';
      const headerSub = document.getElementById('appHeaderSubtitle');
      if (headerSub) headerSub.innerText = 'Digital Store Pass (11-Tick Rewards)';
      return;
    }

    // Customer Logged In -> Show 11-Tick Loyalty Pass
    if (authView) authView.style.display = 'none';
    if (customerDashboard) customerDashboard.style.display = 'flex';

    // Check if customer has an active update alert pending
    const history = Array.isArray(this.currentUser.history) ? this.currentUser.history : [];
    const latestEvent = history.length > 0 ? history[0] : null;
    const hasPendingAlert = latestEvent && latestEvent.type === 'update_alert';
    const targetVer = (hasPendingAlert && latestEvent.targetVersion) || (this.latestUpdateInfo && (this.latestUpdateInfo.customerVersion || this.latestUpdateInfo.version)) || this.appVersion;
    const targetCode = (hasPendingAlert && latestEvent.versionCode) ? Number(latestEvent.versionCode) : undefined;
    const isOutdated = this.isUpdateAvailable(targetVer, this.appVersion, targetCode, this.versionCode);
    this.renderUpdateTopBanner(isOutdated && hasPendingAlert, targetVer);

    const headerSub = document.getElementById('appHeaderSubtitle');
    if (headerSub) headerSub.innerText = `Digital Loyalty Member • ${this.currentUser.name}`;

    const greetingName = document.getElementById('customerGreetingName');
    if (greetingName) greetingName.innerText = this.currentUser.name;

    const cardMemberName = document.getElementById('cardMemberName');
    if (cardMemberName) cardMemberName.innerText = this.currentUser.name;

    const cardMemberPhone = document.getElementById('cardMemberPhone');
    if (cardMemberPhone) cardMemberPhone.innerText = this.currentUser.phone;

    const cardIdText = document.getElementById('cardIdText');
    if (cardIdText) cardIdText.innerText = this.currentUser.memberId || 'GP-10023';

    const cardStoreName = document.getElementById('cardStoreName');
    if (cardStoreName) cardStoreName.innerText = this.storeConfig.name;

    const stamps = this.currentUser.stamps;

    // Render Regular Slots (1-4, 6-7, 9-10)
    const regularSlots = [1, 2, 3, 4, 6, 7, 9, 10];
    regularSlots.forEach(i => {
      const slotEl = document.getElementById(`slot${i}`);
      if (!slotEl) return;

      if (i <= stamps) {
        slotEl.className = 'stamp-slot stamped';
        slotEl.innerHTML = `
          <div class="stamp-seal">
            <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>
          </div>
          <span class="stamp-date">TICK ${i}</span>
        `;
      } else {
        slotEl.className = 'stamp-slot';
        slotEl.innerHTML = `
          <span class="stamp-number">${i}</span>
          <span class="stamp-label">TICK</span>
        `;
      }
    });

    // Milestone Slot 5: 20% OFF
    const slot5El = document.getElementById('slot5');
    if (slot5El) {
      if (stamps >= MILESTONE_20_OFF) {
        slot5El.className = 'stamp-slot slot-offer-20 unlocked stamped';
        slot5El.innerHTML = `
          <div class="stamp-seal" style="background:#f59e0b;">
            <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>
          </div>
          <span class="stamp-date" style="color:#d97706; font-size:0.46rem; font-weight:800;">20% OFF</span>
          <span class="milestone-badge-pill" style="background:#f59e0b; color:#000;">20% OFF</span>
        `;
      } else {
        slot5El.className = 'stamp-slot slot-offer-20';
        slot5El.innerHTML = `
          <span class="stamp-number" style="color:#f59e0b; font-weight:800;">5</span>
          <span class="stamp-label" style="color:#d97706; font-weight:700;">20% OFF</span>
        `;
      }
    }

    // Milestone Slot 8: 50% OFF
    const slot8El = document.getElementById('slot8');
    if (slot8El) {
      if (stamps >= MILESTONE_50_OFF) {
        slot8El.className = 'stamp-slot slot-offer-50 unlocked stamped';
        slot8El.innerHTML = `
          <div class="stamp-seal" style="background:#a855f7;">
            <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>
          </div>
          <span class="stamp-date" style="color:#9333ea; font-size:0.46rem; font-weight:800;">50% OFF</span>
          <span class="milestone-badge-pill" style="background:#a855f7; color:#fff;">50% OFF</span>
        `;
      } else {
        slot8El.className = 'stamp-slot slot-offer-50';
        slot8El.innerHTML = `
          <span class="stamp-number" style="color:#c084fc; font-weight:800;">8</span>
          <span class="stamp-label" style="color:#a855f7; font-weight:700;">50% OFF</span>
        `;
      }
    }

    // Milestone Slot 11: Free Gift Box! (Spans 2 columns)
    const slot11El = document.getElementById('slot11Gift') || document.getElementById('slot6Gift');
    if (slot11El) {
      if (stamps >= MAX_STAMPS) {
        slot11El.className = 'stamp-slot slot-gift unlocked';
        slot11El.innerHTML = `
          <svg class="gift-icon-svg" viewBox="0 0 24 24">
            <path d="M20 12v10H4V12"></path>
            <path d="M2 7h20v5H2z"></path>
            <path d="M12 22V7"></path>
            <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path>
            <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path>
          </svg>
          <span class="milestone-badge-pill" style="background:#fbbf24; color:#000;">GIFT READY!</span>
        `;
      } else {
        slot11El.className = 'stamp-slot slot-gift locked';
        slot11El.innerHTML = `
          <svg class="gift-icon-svg" viewBox="0 0 24 24">
            <path d="M20 12v10H4V12"></path>
            <path d="M2 7h20v5H2z"></path>
            <path d="M12 22V7"></path>
            <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path>
            <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path>
          </svg>
          <span class="stamp-label">FREE GIFT</span>
        `;
      }
    }

    // Milestone 3-Tier Summary Strip
    const tier5 = document.getElementById('tierStrip5');
    if (tier5) {
      tier5.className = 'milestone-strip-item ' + (stamps >= MILESTONE_20_OFF ? 'achieved' : 'active');
    }

    const tier8 = document.getElementById('tierStrip8');
    if (tier8) {
      tier8.className = 'milestone-strip-item ' + (stamps >= MILESTONE_50_OFF ? 'achieved' : (stamps >= MILESTONE_20_OFF ? 'active' : ''));
    }

    const tier11 = document.getElementById('tierStrip11');
    if (tier11) {
      tier11.className = 'milestone-strip-item ' + (stamps >= MAX_STAMPS ? 'achieved' : (stamps >= MILESTONE_50_OFF ? 'active' : ''));
    }

    // Reward Unlocked Banner
    const rewardUnlockedBanner = document.getElementById('rewardUnlockedBanner');
    const rewardBannerBadge = document.getElementById('rewardBannerBadge');
    const rewardBannerTitle = document.getElementById('rewardBannerTitle');
    const rewardBannerDesc = document.getElementById('rewardBannerDesc');
    const claimRewardBannerBtnText = document.getElementById('claimRewardBannerBtnText');

    if (rewardUnlockedBanner) {
      if (stamps >= MAX_STAMPS) {
        rewardUnlockedBanner.style.display = 'flex';
        if (rewardBannerBadge) rewardBannerBadge.innerText = '🎉 Congratulations!';
        if (rewardBannerTitle) rewardBannerTitle.innerText = 'Grand Free Gift Unlocked!';
        if (rewardBannerDesc) rewardBannerDesc.innerText = "You've successfully completed all 11 purchases. Claim your free gift at the store counter!";
        if (claimRewardBannerBtnText) claimRewardBannerBtnText.innerText = '🎁 View Gift Voucher & Claim';
      } else if (stamps >= MILESTONE_50_OFF) {
        rewardUnlockedBanner.style.display = 'flex';
        if (rewardBannerBadge) rewardBannerBadge.innerText = '⚡ Milestone Achieved!';
        if (rewardBannerTitle) rewardBannerTitle.innerText = '50% OFF Mega Offer Unlocked!';
        if (rewardBannerDesc) rewardBannerDesc.innerText = "You've reached 8 stamps! Claim 50% OFF now or continue to Stamp 11 for Free Gift!";
        if (claimRewardBannerBtnText) claimRewardBannerBtnText.innerText = '⚡ View 50% OFF Voucher';
      } else if (stamps >= MILESTONE_20_OFF) {
        rewardUnlockedBanner.style.display = 'flex';
        if (rewardBannerBadge) rewardBannerBadge.innerText = '🏷️ Milestone Achieved!';
        if (rewardBannerTitle) rewardBannerTitle.innerText = '20% OFF Offer Unlocked!';
        if (rewardBannerDesc) rewardBannerDesc.innerText = "You've reached 5 stamps! Claim 20% OFF now or keep collecting for 50% OFF & Free Gift!";
        if (claimRewardBannerBtnText) claimRewardBannerBtnText.innerText = '🏷️ View 20% OFF Voucher';
      } else {
        rewardUnlockedBanner.style.display = 'none';
      }
    }

    // Progress Bar Track (out of 11)
    const progressCount = document.getElementById('progressCount');
    if (progressCount) progressCount.innerText = `${stamps} / ${MAX_STAMPS}`;

    const progressFill = document.getElementById('progressFill');
    if (progressFill) progressFill.style.width = `${Math.min(100, (stamps / MAX_STAMPS) * 100)}%`;

    const progressSubtext = document.getElementById('progressSubtext');
    if (progressSubtext) {
      if (stamps >= MAX_STAMPS) {
        progressSubtext.innerHTML = `🎉 <strong>11 of 11 Stamps complete!</strong> Your Free Gift is ready to claim at the counter!`;
      } else if (stamps >= MILESTONE_50_OFF) {
        const remaining = MAX_STAMPS - stamps;
        progressSubtext.innerHTML = `⚡ <strong>50% OFF Unlocked!</strong> Collect <strong>${remaining} more stamp${remaining > 1 ? 's' : ''}</strong> to unlock your <strong>Grand Free Gift</strong>!`;
      } else if (stamps >= MILESTONE_20_OFF) {
        const remaining = MILESTONE_50_OFF - stamps;
        progressSubtext.innerHTML = `🏷️ <strong>20% OFF Unlocked!</strong> Collect <strong>${remaining} more stamp${remaining > 1 ? 's' : ''}</strong> to unlock your <strong>50% OFF Mega Offer</strong>!`;
      } else {
        const remaining = MILESTONE_20_OFF - stamps;
        progressSubtext.innerHTML = `Collect <strong>${remaining} more stamp${remaining > 1 ? 's' : ''}</strong> after purchases to unlock your <strong>20% OFF Offer</strong>!`;
      }
    }

    // Customer Stats
    const totalVisitsCount = document.getElementById('totalVisitsCount');
    if (totalVisitsCount) {
      totalVisitsCount.innerText = this.currentUser.history.filter(h => h.type === 'stamp').length;
    }

    const totalGiftsCount = document.getElementById('totalGiftsCount');
    if (totalGiftsCount) {
      totalGiftsCount.innerText = this.currentUser.giftsEarned || 0;
    }

    // History Log (Synced with Rewards only)
    const historyList = document.getElementById('customerHistoryList');
    if (historyList) {
      const validHistoryTypes = new Set(['reward']);
      const displayHistory = (this.currentUser.history || []).filter(item => {
        if (!item || !item.type) return false;
        if (!validHistoryTypes.has(item.type)) return false;
        return true;
      });

      if (displayHistory.length === 0) {
        historyList.innerHTML = `<div style="text-align:center; padding:15px; color:var(--text-dark); font-size:0.8rem;">No rewards redeemed yet. Collect ticks to unlock your first reward!</div>`;
      } else {
        historyList.innerHTML = displayHistory.map(item => {
          const cleanNote = String(item.note || '').replace(/^\?\?\s*/, '🎁 ');
          const tagText = '🎁 REDEEMED';
          const tagColor = '#d97706';
          const tagBg = 'rgba(217, 119, 6, 0.12)';
          return `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:11px 0; border-bottom:1px solid var(--border-subtle); font-size:0.82rem; gap:12px;">
              <div style="flex:1;">
                <div style="font-weight:600; color:var(--text-primary); line-height:1.4;">${cleanNote}</div>
                <div style="font-size:0.72rem; color:var(--text-muted); margin-top:2px;">${item.date}</div>
              </div>
              <span style="font-size:0.7rem; font-weight:700; color:${tagColor}; background:${tagBg}; padding:4px 8px; border-radius:6px; white-space:nowrap;">
                ${tagText}
              </span>
            </div>
          `;
        }).join('');
      }
    }
  }
}

// Instantiate on DOM ready
document.addEventListener('DOMContentLoaded', () => {
  if (window.loyaltyApp) {
    window.customerApp = window.loyaltyApp;
    return;
  }
  const app = new LoyaltyApp();
  window.loyaltyApp = app;
  window.customerApp = app;
});

} // End of __LOYALTY_APP_CLASS_DEFINED__ guard
