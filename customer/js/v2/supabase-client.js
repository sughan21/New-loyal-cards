/* ==========================================================================
   GOLDEN PERKS - SUPABASE CLOUD DATABASE CLIENT & REPOSITORY
   Connects Customer App and Store Owner Portal directly to Supabase
   Supports Real-time Approvals, Cloud Sync, and Local Offline Fallback
   ========================================================================== */

const SUPABASE_CONFIG = {
  url: "https://rhqpiskqgfmotazjzbnm.supabase.co",
  anonKey: "sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY"
};

if (typeof window !== 'undefined' && window.__LOYALTY_SUPABASE_CLIENT_LOADED__) {
  console.log("⚡ Supabase Client already loaded, skipping duplicate execution.");
} else {
  if (typeof window !== 'undefined') window.__LOYALTY_SUPABASE_CLIENT_LOADED__ = true;

class LoyaltySupabaseRepository {
  constructor() {
    this.client = null;
    this.isReady = false;
    this.activeChannels = new Map();
    this.init();
  }

  reconnectIfNeeded() {
    if (!this.client) {
      this.init();
      return;
    }
    try {
      if (this.client.realtime && typeof this.client.realtime.connect === 'function') {
        this.client.realtime.connect();
      }
    } catch (e) {
      console.warn("Realtime reconnect attempt:", e);
    }
  }

  init() {
    try {
      if (window.supabase && typeof window.supabase.createClient === 'function') {
        this.client = window.supabase.createClient(
          SUPABASE_CONFIG.url,
          SUPABASE_CONFIG.anonKey,
          {
            realtime: {
              params: {
                eventsPerSecond: 10
              }
            }
          }
        );
        this.isReady = true;
        console.log("⚡ Supabase Cloud Database Connected:", SUPABASE_CONFIG.url);
      } else {
        console.warn("⚠️ Supabase JS SDK not detected on window. Using local/REST fallback.");
      }
    } catch (e) {
      console.error("❌ Failed to initialize Supabase client:", e);
    }
  }



  // --- Data Mappers ---
  toDbCustomer(u) {
    if (!u) return null;
    let history = Array.isArray(u.history) ? [...u.history] : [];
    if (u.appVersion && history.length > 0) {
      if (!history[0].appVersion) {
        history[0] = { ...history[0], appVersion: u.appVersion, versionCode: u.versionCode || 12 };
      }
    }
    if (u.updateAlert && u.updateAlert.targetVersion) {
      const existingIdx = history.findIndex(h => h && h.type === 'update_alert');
      const prev = existingIdx !== -1 ? history[existingIdx] : null;
      const alertItem = {
        type: 'update_alert',
        targetVersion: u.updateAlert.targetVersion,
        versionCode: u.updateAlert.versionCode || (prev && prev.versionCode) || undefined,
        date: (prev && prev.targetVersion === u.updateAlert.targetVersion && prev.date)
          ? prev.date
          : new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        note: `Store Owner released a new update (v${u.updateAlert.targetVersion})`
      };
      if (existingIdx !== -1) {
        history[existingIdx] = alertItem;
      } else {
        history.unshift(alertItem);
      }
    }
    const row = {
      phone: String(u.phone).trim(),
      name: u.name || '',
      password: u.password || '',
      stamps: parseInt(u.stamps, 10) || 0,
      gifts_earned: parseInt(u.giftsEarned, 10) || 0,
      member_id: u.memberId || '',
      history: history,
      last_stamp_date: u.lastStampDate || null,
      last_updated: u.lastUpdated || Date.now()
    };
    if (u.deviceName) row.device_name = u.deviceName;
    if (u.deviceId) row.device_id = u.deviceId;
    return row;
  }

  toLocalCustomer(db) {
    if (!db) return null;
    let dev = db.device_name || '';
    let devId = db.device_id || '';
    let appVer = db.app_version || '';
    let verCode = db.version_code || 0;
    let alertObj = null;

    if (Array.isArray(db.history)) {
      const alertItem = db.history.find(h => h && h.type === 'update_alert');
      if (alertItem) {
        alertObj = {
          targetVersion: alertItem.targetVersion || '',
          sentAt: alertItem.date || '',
          status: 'pending'
        };
      }
      for (const h of db.history) {
        if (!dev && h && h.device) dev = h.device;
        if (!devId && h && h.deviceId) devId = h.deviceId;
        if (!appVer && h && (h.appVersion || h.version)) appVer = h.appVersion || h.version;
        if (!verCode && h && h.versionCode) verCode = h.versionCode;
      }
    }
    return {
      phone: String(db.phone),
      name: db.name || '',
      password: db.password || '',
      linked: db.linked === true,
      bdayDay: db.bday_day || 0,
      bdayMonth: db.bday_month || 0,
      bdayGiftYear: db.bday_gift_year || 0,
      stamps: parseInt(db.stamps, 10) || 0,
      giftsEarned: parseInt(db.gifts_earned, 10) || 0,
      saved: Array.isArray(db.saved) ? db.saved : [],
      memberId: db.member_id || '',
      deviceName: dev,
      deviceId: devId,
      appVersion: appVer || '',
      versionCode: verCode || 0,
      updateAlert: alertObj,
      history: Array.isArray(db.history) ? db.history : [],
      lastStampDate: db.last_stamp_date || null,
      lastUpdated: db.last_updated || Date.now(),
      createdAt: db.created_at ? new Date(db.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
    };
  }

  toDbRequest(r) {
    if (!r) return null;
    return {
      id: r.id,
      phone: String(r.phone).trim(),
      name: r.name || '',
      member_id: r.memberId || '',
      current_stamps: parseInt(r.currentStamps, 10) || 0,
      time_str: r.timeStr || '',
      date_str: r.dateStr || '',
      timestamp: r.timestamp || Date.now(),
      status: r.status || 'pending'
    };
  }

  toLocalRequest(db) {
    if (!db) return null;
    return {
      id: db.id,
      phone: String(db.phone),
      name: db.name || '',
      memberId: db.member_id || '',
      currentStamps: parseInt(db.current_stamps, 10) || 0,
      timeStr: db.time_str || '',
      dateStr: db.date_str || '',
      timestamp: db.timestamp || (db.created_at ? new Date(db.created_at).getTime() : Date.now()),
      status: db.status || 'pending'
    };
  }

  // --- Customers API ---
  async fetchAllCustomers() {
    if (!this.isReady) return null;
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('*')
        .neq('name', '__DELETED__')
        .order('last_updated', { ascending: false });

      if (error) {
        console.warn("Supabase fetchAllCustomers error:", error);
        return null;
      }
      return Array.isArray(data) 
        ? data.filter(d => d.phone && !d.phone.startsWith('__') && d.name !== '__DELETED__' && d.member_id !== '__DELETED__').map(d => this.toLocalCustomer(d)) 
        : [];
    } catch (e) {
      console.warn("Supabase network error:", e);
      return null;
    }
  }

  async fetchCustomer(phone) {
    if (!phone) return null;
    const cleanDigits = String(phone).replace(/\D/g, '');
    const clean10 = cleanDigits.slice(-10);

    const tryFetch = async (targetPhone) => {
      if (!targetPhone) return null;
      const cleanTarget = String(targetPhone).trim();

      if (this.isReady && this.client) {
        try {
          const { data, error } = await this.client
            .from('customers')
            .select('*')
            .eq('phone', cleanTarget)
            .maybeSingle();

          if (!error && data && data.name !== '__DELETED__' && data.member_id !== '__DELETED__') {
            return this.toLocalCustomer(data);
          }
        } catch (e) {
          console.warn("Supabase client fetchCustomer error:", e);
        }
      }

      // Direct REST fallback
      try {
        const res = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/customers?phone=eq.${encodeURIComponent(cleanTarget)}&select=*`, {
          headers: {
            'apikey': SUPABASE_CONFIG.anonKey,
            'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
          }
        });
        if (res.ok) {
          const rows = await res.json();
          if (Array.isArray(rows) && rows.length > 0) {
            const data = rows[0];
            if (data && data.name !== '__DELETED__' && data.member_id !== '__DELETED__') {
              return this.toLocalCustomer(data);
            }
          }
        }
      } catch (err) {
        console.warn("Supabase fetchCustomer REST error:", err);
      }
      return null;
    };

    // 1. Try clean 10-digit phone
    if (clean10.length === 10) {
      const res = await tryFetch(clean10);
      if (res) return res;
    }

    // 2. Try raw input if different
    const rawTrim = String(phone).trim();
    if (rawTrim && rawTrim !== clean10) {
      const res = await tryFetch(rawTrim);
      if (res) return res;
    }

    // 3. Try with 91 prefix
    if (clean10.length === 10) {
      const res = await tryFetch('91' + clean10);
      if (res) return res;
    }

    return null;
  }

  async deleteCustomer(phone) {
    if (!this.isReady || !phone) return false;
    // false only when the server could not do it; a card it does not have is already gone.
    const { error } = await this.client.rpc('owner_delete_customer', { p_phone: String(phone) });
    if (error) console.error('Supabase deleteCustomer error:', error);
    return !error;
  }

  async upsertCustomer(customer) {
    if (!this.isReady || !customer || !customer.phone) return false;
    try {
      const row = this.toDbCustomer(customer);
      if (row && this.ownerMode) delete row.password;
      // Clean out any transient fields not in Supabase customers schema
      delete row.app_version;
      delete row.version_code;

      let { error } = await this.client
        .from('customers')
        .upsert(row, { onConflict: 'phone' });

      // If unmapped column error occurs, extract the column name, strip it, and retry
      if (error && error.message) {
        const matches = error.message.match(/Could not find the '([^']+)' column/);
        if (matches && matches[1]) {
          delete row[matches[1]];
          const res = await this.client.from('customers').upsert(row, { onConflict: 'phone' });
          error = res.error;
        }
      }

      if (error) {
        console.error("Supabase upsertCustomer error:", error);
        return false;
      }
      return true;
    } catch (e) {
      console.error("Supabase network error:", e);
      return false;
    }
  }

  async upsertCustomers(customersList) {
    if (!this.isReady || !Array.isArray(customersList) || customersList.length === 0) return false;
    try {
      let rows = customersList.map(c => {
        const r = this.toDbCustomer(c);
        if (r) {
          if (this.ownerMode) delete r.password;
          delete r.app_version;
          delete r.version_code;
        }
        return r;
      }).filter(Boolean);

      let { error } = await this.client
        .from('customers')
        .upsert(rows, { onConflict: 'phone' });

      if (error && error.message) {
        const matches = error.message.match(/Could not find the '([^']+)' column/);
        if (matches && matches[1]) {
          rows.forEach(r => delete r[matches[1]]);
          const res = await this.client.from('customers').upsert(rows, { onConflict: 'phone' });
          error = res.error;
        }
      }

      if (error) {
        console.error("Supabase upsertCustomers error:", error);
        return false;
      }
      return true;
    } catch (e) {
      console.error("Supabase network error:", e);
      return false;
    }
  }

  // --- Stamp Requests API ---
  async createStampRequest(req) {
    if (!this.isReady || !req) return false;
    try {
      const row = this.toDbRequest(req);
      const { error } = await this.client
        .from('stamp_requests')
        .upsert(row, { onConflict: 'id' });

      if (error) {
        console.error("Supabase createStampRequest error:", error);
        return false;
      }
      return true;
    } catch (e) {
      console.error("Supabase network error:", e);
      return false;
    }
  }

  async fetchPendingStampRequests() {
    if (!this.isReady) return [];
    try {
      const cutoff = Date.now() - (12 * 60 * 60 * 1000); // last 12 hours
      const { data, error } = await this.client
        .from('stamp_requests')
        .select('*')
        .eq('status', 'pending')
        .gte('timestamp', cutoff)
        .order('timestamp', { ascending: false });

      if (error) {
        console.warn("Supabase fetchPendingStampRequests error:", error);
        return [];
      }
      return Array.isArray(data) ? data.map(d => this.toLocalRequest(d)) : [];
    } catch (e) {
      console.warn("Supabase network error:", e);
      return [];
    }
  }

  async getStampRequestStatus(requestId) {
    if (!this.isReady || !requestId) return 'not_found';
    try {
      const { data, error } = await this.client
        .from('stamp_requests')
        .select('status')
        .eq('id', requestId)
        .maybeSingle();

      if (error || !data) return 'not_found';
      return data.status || 'pending';
    } catch (e) {
      return 'not_found';
    }
  }

  async resolveStampRequest(requestId, action, customerObj = null) {
    if (!this.isReady || !requestId) return { success: false, error: 'Not ready' };
    try {
      // 1. Update request status
      const { data: updatedReq, error: reqErr } = await this.client
        .from('stamp_requests')
        .update({ status: action })
        .eq('id', requestId)
        .select()
        .single();

      if (reqErr) {
        return { success: false, error: reqErr.message };
      }

      // 2. If approved, add stamp to customer in database
      if (action === 'approved' && updatedReq) {
        const phone = updatedReq.phone;
        let currentCust = customerObj || await this.fetchCustomer(phone);
        if (!currentCust) {
          currentCust = {
            phone: phone,
            name: updatedReq.name || 'Loyalty Member',
            memberId: updatedReq.member_id || ('GP-' + Math.floor(10000 + Math.random() * 90000)),
            stamps: parseInt(updatedReq.current_stamps, 10) || 0,
            giftsEarned: 0,
            history: []
          };
        }
        const currentStamps = parseInt(currentCust.stamps, 10) || 0;
        if (currentStamps < 11) {
          const nextStamps = currentStamps + 1;
          const now = new Date();
          const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const dateStr = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
          const todayIso = now.toLocaleDateString('en-CA');

          const newHistItem = {
            date: `${dateStr}, ${timeStr}`,
            type: 'stamp',
            note: `Store Purchase (2nd Visit Cashier Approved) - Tick #${nextStamps} of 11 Collected`
          };

          const updatedHistory = [newHistItem, ...(currentCust.history || [])];
          currentCust.stamps = nextStamps;
          currentCust.history = updatedHistory;
          currentCust.lastStampDate = todayIso;
          currentCust.lastUpdated = Date.now();

          await this.upsertCustomer(currentCust);
        }
      }

      return { success: true, status: action };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // --- Realtime Subscriptions ---
  subscribeToRequestStatus(requestId, onStatusChange) {
    if (!this.isReady || !requestId) return null;
    const channelName = `req_status_${requestId}`;

    if (this.activeChannels.has(channelName)) {
      this.unsubscribe(channelName);
    }

    const channel = this.client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'stamp_requests',
          filter: `id=eq.${requestId}`
        },
        (payload) => {
          if (payload.new && payload.new.status) {
            onStatusChange(payload.new.status, this.toLocalRequest(payload.new));
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log(`📡 Realtime connected for request ${requestId}`);
        }
      });

    this.activeChannels.set(channelName, channel);
    return channel;
  }

  subscribeToPendingRequests(onNewOrUpdatedRequest) {
    if (!this.isReady) return null;
    const channelName = 'owner_pending_stream';

    if (this.activeChannels.has(channelName)) {
      this.unsubscribe(channelName);
    }

    const channel = this.client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'stamp_requests'
        },
        (payload) => {
          if (payload.new) {
            onNewOrUpdatedRequest(this.toLocalRequest(payload.new), payload.eventType);
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log("📡 Realtime live stream connected for Store Owner");
        }
      });

    this.activeChannels.set(channelName, channel);
    return channel;
  }

  subscribeToCustomerUpdates(phone, onUpdate, onDelete) {
    if (!this.isReady || !phone) return null;
    const channelName = `cust_sync_${phone}`;

    if (this.activeChannels.has(channelName)) {
      this.unsubscribe(channelName);
    }

    const channel = this.client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'customers',
          filter: `phone=eq.${String(phone).trim()}`
        },
        (payload) => {
          if (payload.eventType === 'DELETE' || (payload.new && (payload.new.name === '__DELETED__' || payload.new.member_id === '__DELETED__'))) {
            if (typeof onDelete === 'function') onDelete();
          } else if (payload.new) {
            onUpdate(this.toLocalCustomer(payload.new));
          }
        }
      )
      .subscribe();

    this.activeChannels.set(channelName, channel);
    return channel;
  }

  subscribeToAllCustomers(onCustomerChange) {
    if (!this.isReady) return null;
    const channelName = 'all_customers_stream';

    if (this.activeChannels.has(channelName)) {
      this.unsubscribe(channelName);
    }

    const channel = this.client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'customers'
        },
        (payload) => {
          if (payload.new) {
            if (payload.new.name === '__DELETED__' || payload.new.member_id === '__DELETED__') {
              onCustomerChange({ phone: payload.new.phone }, 'DELETE');
              return;
            }
            // Strict filter: exclude system config records from customer events
            if (payload.new.phone && (payload.new.phone.startsWith('__') || payload.new.phone === '__APP_CONFIG_VERSION__')) {
              return;
            }
            const cust = this.toLocalCustomer(payload.new);
            onCustomerChange(cust, payload.eventType);
          } else if (payload.eventType === 'DELETE' && payload.old) {
            if (payload.old.phone && !payload.old.phone.startsWith('__')) {
              onCustomerChange({ phone: payload.old.phone }, 'DELETE');
            }
          }
        }
      )
      .subscribe();

    this.activeChannels.set(channelName, channel);
    return channel;
  }

  // --- App Version Cloud Broadcast & Fetch ---
  async publishVersion(versionData) {
    if (!this.isReady || !versionData) return false;
    try {
      const row = {
        phone: '__APP_CONFIG_VERSION__',
        name: versionData.version || '1.6.10',
        password: '',
        stamps: 0, // CRITICAL: Always 0 so it never counts as active offers or ready for gift
        gifts_earned: 0,
        member_id: 'APP-CONFIG',
        history: [versionData],
        last_stamp_date: null,
        last_updated: Date.now()
      };
      const { error } = await this.client.from('customers').upsert(row, { onConflict: 'phone' });
      if (error) {
        console.warn("Supabase publishVersion error:", error);
        return false;
      }
      return true;
    } catch (e) {
      console.warn("Supabase publishVersion exception:", e);
      return false;
    }
  }

  async fetchAppVersion() {
    if (!this.isReady) return null;
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('*')
        .eq('phone', '__APP_CONFIG_VERSION__')
        .maybeSingle();

      if (error || !data) return null;
      if (Array.isArray(data.history) && data.history.length > 0) {
        return data.history[0];
      }
      return {
        version: data.name,
        versionCode: data.stamps,
        releaseDate: new Date().toISOString().slice(0, 10),
        title: "Loyalty Pass Update",
        notes: "Latest update from store owner."
      };
    } catch (e) {
      return null;
    }
  }

  // --- Store Owner Emotional Craving / Special Alert Broadcast ---
  async publishCravingAlert(cravingData) {
    if (!this.isReady || !cravingData) return false;
    try {
      const now = Date.now();
      const row = {
        phone: '__APP_CONFIG_CRAVING__',
        name: cravingData.message || '',
        password: '',
        stamps: 0,
        gifts_earned: 0,
        member_id: 'APP-CRAVING',
        history: [{ ...cravingData, sentAt: now }],
        last_stamp_date: null,
        last_updated: now
      };
      const { error } = await this.client.from('customers').upsert(row, { onConflict: 'phone' });
      if (error) {
        console.warn("Supabase publishCravingAlert error:", error);
        return false;
      }
      return true;
    } catch (e) {
      console.warn("Supabase publishCravingAlert exception:", e);
      return false;
    }
  }

  async fetchCravingAlert() {
    if (!this.isReady) return null;
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('name,history,last_updated')
        .eq('phone', '__APP_CONFIG_CRAVING__')
        .maybeSingle();
      if (error || !data) return null;
      const item = (Array.isArray(data.history) && data.history.length > 0) ? data.history[0] : {};
      return {
        title: item.title || "💛 A Sweet Note from Sugar Cubes Hopes",
        message: item.message || data.name || "",
        sentAt: Number(item.sentAt || data.last_updated || 0)
      };
    } catch (e) {
      return null;
    }
  }

  // --- Owner Master Approval for Automated Daily Customer Cravings ---
  async publishDailyCravingApproval(enabled) {
    if (!this.isReady) return false;
    try {
      const now = Date.now();
      const isApproved = !!enabled;
      const row = {
        phone: '__APP_CONFIG_CRAVING_SETTINGS__',
        name: isApproved ? 'APPROVED' : 'PAUSED',
        password: '',
        stamps: 0,
        gifts_earned: 0,
        member_id: 'APP-CRAVING-SETTINGS',
        history: [{
          dailyAutomatedEnabled: isApproved,
          approvedByOwner: isApproved,
          updatedAt: now
        }],
        last_stamp_date: null,
        last_updated: now
      };
      const { error } = await this.client.from('customers').upsert(row, { onConflict: 'phone' });
      if (error) {
        console.warn("Supabase publishDailyCravingApproval error:", error);
        return false;
      }
      return true;
    } catch (e) {
      console.warn("Supabase publishDailyCravingApproval exception:", e);
      return false;
    }
  }

  async fetchDailyCravingApproval() {
    if (!this.isReady) return { enabled: false, known: false };
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('name,history,last_updated')
        .eq('phone', '__APP_CONFIG_CRAVING_SETTINGS__')
        .maybeSingle();
      if (error || !data) return { enabled: false, known: true };
      const item = (Array.isArray(data.history) && data.history.length > 0) ? data.history[0] : {};
      const enabled = (typeof item.dailyAutomatedEnabled === 'boolean')
        ? item.dailyAutomatedEnabled
        : (data.name === 'APPROVED');
      return { enabled: !!enabled, known: true, updatedAt: Number(data.last_updated || 0) };
    } catch (e) {
      return { enabled: false, known: false };
    }
  }

  unsubscribe(channelName) {
    if (this.activeChannels.has(channelName)) {
      const ch = this.activeChannels.get(channelName);
      if (ch && this.client) {
        this.client.removeChannel(ch);
      }
      this.activeChannels.delete(channelName);
    }
  }
}

// ==========================================================================
// SECURE ACCESS LAYER (Dec 2026)
// Customers no longer read or write the tables directly. They use server
// functions (RPC) with a session token from cust_login / cust_register.
// The store owner signs in with Supabase Auth and keeps direct table access.
// ==========================================================================
(function (P) {
  const TOKEN_KEY = 'loyalty_cust_token_v1';
  const orig = {
    fetchCustomer: P.fetchCustomer, upsertCustomer: P.upsertCustomer, upsertCustomers: P.upsertCustomers,
    createStampRequest: P.createStampRequest, getStampRequestStatus: P.getStampRequestStatus,
    subscribeToRequestStatus: P.subscribeToRequestStatus, subscribeToCustomerUpdates: P.subscribeToCustomerUpdates
  };
  const getTok = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return ''; } };
  const setTok = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (_) {} };

  P.isOwnerSession = function () { return this.ownerMode === true; };
  P.clearCustomerSession = function () { setTok(''); };
  P.hasCustomerSession = function () { return Boolean(getTok()); };

  P._rpc = async function (fn, args) {
    if (!this.isReady || !this.client) return { data: null, error: { message: 'offline' } };
    const res = await this.client.rpc(fn, args);
    if (res.error && /auth/i.test(res.error.message || '') && (res.error.code === '28000' || res.error.message === 'auth')) {
      setTok('');
      try { window.dispatchEvent(new CustomEvent('loyalty-auth-expired')); } catch (_) {}
    }
    return res;
  };

  // Login with password (customer) or plain lookup.
  P.fetchCustomer = async function (phone, password) {
    if (this.isOwnerSession()) return orig.fetchCustomer.call(this, phone);
    if (!phone) return null;
    if (password) {
      const { data, error } = await this._rpc('cust_login', { p_phone: String(phone), p_password: String(password) });
      if (error || !data) return null;
      if (data.locked) return { phone: String(phone), name: '', password: '__locked__', stamps: 0, history: [] };
      if (!data.ok) return { phone: String(phone), name: '', password: '__wrong_password__', stamps: 0, history: [] };
      setTok(data.token);
      return this.toLocalCustomer(data.row);
    }
    if (getTok()) {
      const { data, error } = await this._rpc('cust_get', { p_token: getTok() });
      if (!error && data) {
        const mine = String(data.phone || '').slice(-10) === String(phone).replace(/\D/g, '').slice(-10);
        if (mine) return this.toLocalCustomer(data);
      }
    }
    const { data } = await this._rpc('cust_exists', { p_phone: String(phone) });
    return data ? { phone: String(phone).replace(/\D/g, '').slice(-10), name: '', password: '__exists__', stamps: 0, history: [] } : null;
  };

  // Called after a successful local password check to make sure a server session exists.
  P.ensureCustomerSession = async function (phone, password) {
    if (this.isOwnerSession()) return true;
    const { data } = await this._rpc('cust_login', { p_phone: String(phone), p_password: String(password) });
    if (data && data.ok) { setTok(data.token); return true; }
    return false;
  };

  P.upsertCustomer = async function (customer) {
    if (this.isOwnerSession()) return this.ownerWrite(customer);
    if (!this.isReady || !customer || !customer.phone) return false;
    const row = this.toDbCustomer(customer);
    delete row.app_version; delete row.version_code;
    if (!getTok()) return false;
    delete row.password;
    const { error } = await this._rpc('cust_save', { p_token: getTok(), p_row: row });
    return !error;
  };

  // The server deletes the card belonging to this session; no phone number is sent.
  P.deleteMyAccount = async function () {
    // Without a session, still ask: a database that cannot delete yet answers "no such function".
    if (!getTok()) {
      const probe = this.isReady && this.client ? await this.client.rpc('cust_delete_account', { p_token: '' }) : {};
      return { ok: false, reason: probe.error && probe.error.code === 'PGRST202' ? 'off' : 'signin' };
    }
    const { data, error } = await this._rpc('cust_delete_account', { p_token: getTok() });
    if (error && error.code === 'PGRST202') return { ok: false, reason: 'off' };
    if (error) return /auth/.test(error.message || '') ? { ok: false, reason: 'signin' } : { ok: false };
    return data === true ? { ok: true } : { ok: false, reason: 'signin' };
  };

  P.upsertCustomers = async function (list) {
    if (!Array.isArray(list)) return false;
    if (this.isOwnerSession()) {
      let all = true;
      for (const c of list) all = Boolean(await this.ownerWrite(c)) && all;
      return all;
    }
    let current = '';
    try { current = localStorage.getItem('golden_loyalty_current_user_v3') || ''; } catch (_) {}
    const mine = list.filter(c => c && c.phone && (!current || String(c.phone).slice(-10) === String(current).slice(-10)));
    let ok = true;
    for (const c of mine.slice(0, 1)) ok = (await this.upsertCustomer(c)) && ok;
    return ok;
  };

  P.createStampRequest = async function (req) {
    if (this.isOwnerSession()) return orig.createStampRequest.call(this, req);
    if (!req || !getTok()) return false;
    const { data, error } = await this._rpc('cust_request', { p_token: getTok(), p_req: req });
    return !error && data === true;
  };

  P.getStampRequestStatus = async function (requestId) {
    if (this.isOwnerSession()) return orig.getStampRequestStatus.call(this, requestId);
    if (!requestId || !getTok()) return 'not_found';
    const { data, error } = await this._rpc('cust_request_status', { p_token: getTok(), p_id: requestId });
    if (error || !data) return 'not_found';
    return data === 'pin_approved' ? 'approved' : data;
  };

  // Customers cannot use realtime on locked tables, so poll instead.
  P._poll = function (name, ms, fn) {
    this.unsubscribe(name);
    const id = setInterval(fn, ms);
    this.activeChannels.set(name, { __timer: id });
    return { __timer: id };
  };

  P.subscribeToRequestStatus = function (requestId, onStatusChange) {
    if (this.isOwnerSession()) return orig.subscribeToRequestStatus.call(this, requestId, onStatusChange);
    if (!requestId) return null;
    let last = 'pending';
    const name = `req_status_${requestId}`;
    return this._poll(name, 4000, async () => {
      const raw = getTok() ? (await this._rpc('cust_request_status', { p_token: getTok(), p_id: requestId })).data : null;
      if (!raw || raw === last || raw === 'pending') return;
      last = raw;
      // pin_approved means the stamp is claimed by the app itself; only report owner decisions.
      if (raw === 'approved' || raw === 'declined') { this.unsubscribe(name); onStatusChange(raw, { id: requestId, status: raw }); }
    });
  };

  P.subscribeToCustomerUpdates = function (phone, onUpdate, onDelete) {
    if (this.isOwnerSession()) return orig.subscribeToCustomerUpdates.call(this, phone, onUpdate, onDelete);
    // Shop announcements are their own public rows, not the signed-in customer's card.
    if (String(phone).startsWith('__')) {
      let seen = null;
      return this._poll(`cust_sync_${phone}`, 30000, async () => {
        const { data, error } = await this.client.from('customers').select('name,history,last_updated').eq('phone', phone).maybeSingle();
        if (error || !data) return;
        const lu = Number(data.last_updated || 0);
        if (lu === seen) return;
        seen = lu;
        onUpdate({ phone, name: data.name, history: data.history, lastUpdated: lu });
      });
    }
    if (!phone || !getTok()) return null;
    let lastSeen = 0;
    return this._poll(`cust_sync_${phone}`, 8000, async () => {
      if (!getTok()) return;
      const { data, error } = await this._rpc('cust_get', { p_token: getTok() });
      if (error || !data) return;
      if (data.name === '__DELETED__' || data.member_id === '__DELETED__') { if (typeof onDelete === 'function') onDelete(); return; }
      const lu = Number(data.last_updated || 0);
      if (lu && lu !== lastSeen) { const first = lastSeen === 0; lastSeen = lu; if (!first) onUpdate(this.toLocalCustomer(data)); }
    });
  };

  const origUnsub = P.unsubscribe;
  P.unsubscribe = function (name) {
    const ch = this.activeChannels.get(name);
    if (ch && ch.__timer) { clearInterval(ch.__timer); this.activeChannels.delete(name); return; }
    return origUnsub.call(this, name);
  };

  const myCall = async (self, fn, args) => {
    if (!getTok()) return { data: null, error: { message: 'signed out' } };
    return self._rpc(fn, Object.assign({ p_token: getTok() }, args || {}));
  };
  const plain = (error) => !error ? '' : /signed out|^auth$/.test(error.message || '') ? 'signin'
    : error.message || 'offline';

  // --- Stamps: the server checks the distance and whether today's stamp was already given ---
  P.scanStamp = async function (store, pos) {
    const p = pos || {};
    const { data, error } = await myCall(this, 'cust_scan', {
      p_store: String(store || ''), p_lat: p.lat ?? null, p_lng: p.lng ?? null, p_accuracy: p.accuracy ?? null
    });
    return (error || !data) ? { result: 'error', error: plain(error) || 'offline' } : data;
  };

  P.rewardsToday = async function () {
    const { data, error } = await myCall(this, 'cust_rewards_today', {});
    return error || !Array.isArray(data) ? [] : data;
  };

  // --- Sign up, or claim / reset an existing card with a counter setup code ---
  P.register = async function (customer, setupCode) {
    const row = this.toDbCustomer(customer);
    delete row.app_version; delete row.version_code;
    if (setupCode) row.setup_code = String(setupCode).trim();
    if (customer.bdayDay && customer.bdayMonth) { row.bday_day = customer.bdayDay; row.bday_month = customer.bdayMonth; }
    if (!this.auth()) return { ok: false, error: 'offline' };
    const { data, error } = await this.auth().rpc('cust_register', { p_row: row });
    if (error || !data) return { ok: false, error: plain(error) || 'offline' };
    if (data.error) return { ok: false, error: data.error };
    setTok(data.token);
    return { ok: true, customer: this.toLocalCustomer(data.row) };
  };
  P.setPassword = async function (hash) {
    const { error } = await myCall(this, 'cust_save', { p_row: { password: hash } });
    return !error;
  };

  // --- Birthday: saved once by the customer; after that only the shop changes it ---
  P.setBirthday = async function (day, month) {
    const { data, error } = await myCall(this, 'cust_set_birthday', { p_day: day, p_month: month });
    if (error || !data) return { ok: false, error: plain(error) || 'offline' };
    return data.ok ? { ok: true, customer: this.toLocalCustomer(data.row) } : data;
  };

  // --- Rewards: the server issues and spends voucher codes ---
  P.voucher = async function (kind) {
    const { data, error } = await myCall(this, 'cust_voucher', { p_kind: kind });
    return error ? { ok: false, error: plain(error) } : Object.assign({ ok: true }, data);
  };
  const ownerCall = async (self, fn, args) => {
    if (!self.isOwnerSession()) return { data: null, error: { message: 'Sign in as the store owner first.' } };
    return self.client.rpc(fn, args);
  };
  P.ownerRedeemVoucher = async function (code) {
    const { data, error } = await ownerCall(this, 'owner_redeem_voucher', { p_code: code });
    return error ? { ok: false, error: error.message } : data;
  };
  P.ownerRedeemFor = async function (phone, kind) {
    const { data, error } = await ownerCall(this, 'owner_redeem_for', { p_phone: String(phone), p_kind: kind });
    return error ? { ok: false, error: error.message } : data;
  };
  P.ownerSetupCode = async function (phone) {
    const { data, error } = await ownerCall(this, 'owner_make_setup_code', { p_phone: String(phone) });
    return error ? { ok: false, error: error.message } : { ok: true, code: data };
  };
  // Approving happens in one database step, so a double tap cannot give two stamps.
  P.resolveStampRequest = async function (requestId, action) {
    const { data, error } = await ownerCall(this, 'owner_resolve_request', { p_id: requestId, p_action: action });
    if (error) return { success: false, error: error.message };
    return data === true ? { success: true, status: action } : { success: false, error: "Nothing to add: already handled, or the customer already had that day's stamp or reward." };
  };

  P.ownerSetBirthday = async function (phone, day, month) {
    const { data, error } = await ownerCall(this, 'owner_set_birthday', { p_phone: String(phone), p_day: day, p_month: month });
    return !error && data === true;
  };

  // --- The shop's writes never recreate a card: only a counter sign-up inserts, everything else updates ---
  P.ownerWrite = async function (customer) {
    if (!this.isReady || !customer || !customer.phone) return false;
    const row = this.toDbCustomer(customer);
    delete row.password; delete row.app_version; delete row.version_code;
    if (customer.isNew) {
      const { error } = await this.client.from('customers').insert(row);
      if (error && error.code !== '23505') return false;
      delete customer.isNew;
      return error ? 'exists' : true;
    }
    const { data, error } = await this.client.from('customers').update(row).eq('phone', row.phone).select('phone');
    if (error) return false;
    return data.length ? true : 'gone';
  };
  // The card as the server has it now; null if deleted, undefined if we cannot tell.
  P.ownerFetchRow = async function (phone) {
    if (!this.isOwnerSession()) return undefined;
    const { data, error } = await this.client.from('customers').select('*').eq('phone', String(phone)).maybeSingle();
    if (error) return undefined;
    return data && data.name !== '__DELETED__' ? this.toLocalCustomer(data) : null;
  };

  // --- Menu and today's special: written by the shop, read by every customer ---
  P.saveConfig = async function (key, value) {
    if (!this.isOwnerSession()) return false;
    const { error } = await this.client.from('customers').upsert({
      phone: `__APP_CONFIG_${key}__`, name: key, password: '', stamps: 0, gifts_earned: 0, member_id: 'APP-CONFIG',
      history: [{ value }], last_stamp_date: null, last_updated: Date.now()
    }, { onConflict: 'phone' });
    return !error;
  };
  P.fetchConfig = async function (key) {
    if (!this.isReady) return undefined;
    const { data, error } = await this.client.from('customers').select('history').eq('phone', `__APP_CONFIG_${key}__`).maybeSingle();
    if (error || !data || !Array.isArray(data.history) || !data.history.length) return undefined;
    return data.history[0].value;
  };

  // --- Orders and feedback ---
  const toOrder = (r) => ({
    id: r.id, customerName: r.customer_name || 'Customer', customerPhone: r.phone || '',
    items: Array.isArray(r.items) ? r.items.join(', ') : String(r.items || ''), total: Number(r.total || 0),
    status: r.status || 'placed', fulfillment: r.fulfillment || 'pickup', pickupSlot: r.pickup_slot || '', address: r.address || '', createdAt: r.created_at
  });
  P.placeOrder = async function (order) {
    const { data, error } = await myCall(this, 'cust_place_order', { p_order: order });
    return (error || !data || !data.id) ? { ok: false, error: plain(error) || 'offline' } : { ok: true, order: toOrder(data) };
  };
  P.myOrders = async function () {
    const { data, error } = await myCall(this, 'cust_my_orders');
    return (error || !Array.isArray(data)) ? null : data.map(toOrder);
  };
  P.sendFeedback = async function (message) {
    const { data, error } = await myCall(this, 'cust_feedback', { p_message: message });
    if (error) return { ok: false, error: plain(error) };
    return data === true ? { ok: true } : { ok: false, error: 'limit' };
  };
  P.ownerOrders = async function () {
    if (!this.isOwnerSession()) return null;
    const { data, error } = await this.client.from('orders').select('*').order('created_at', { ascending: false }).limit(50);
    return error ? null : data.map(toOrder);
  };
  P.ownerSetOrderStatus = async function (id, status) {
    if (!this.isOwnerSession()) return false;
    const { data, error } = await this.client.from('orders').update({ status }).eq('id', id).select('id');
    return !error && data.length === 1;
  };
  P.ownerFeedback = async function () {
    if (!this.isOwnerSession()) return null;
    const { data, error } = await this.client.from('feedback').select('*').eq('resolved', false).order('created_at', { ascending: false }).limit(50);
    return error ? null : data.map(r => ({ id: String(r.id), customerName: r.customer_name, customerPhone: r.phone, message: r.message }));
  };
  P.ownerResolveFeedback = async function (id) {
    if (!this.isOwnerSession()) return false;
    const { data, error } = await this.client.from('feedback').update({ resolved: true }).eq('id', id).select('id');
    return !error && data.length === 1;
  };

  // --- Customer Google / email sign-in (kept apart from the owner's session) ---
  P.auth = function () {
    if (!this._authClient && window.supabase) {
      this._authClient = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey,
        { auth: { storageKey: 'sc_customer_auth', flowType: 'pkce', detectSessionInUrl: false } });
    }
    return this._authClient;
  };
  P.googleEnabled = async function () {
    try {
      const r = await fetch(SUPABASE_CONFIG.url + '/auth/v1/settings', { headers: { apikey: SUPABASE_CONFIG.anonKey } });
      return r.ok && (await r.json()).external.google === true;
    } catch (_) { return false; }
  };
  // The verified Gmail of the Google session on this device, or ''.
  P.gmail = async function () {
    if (!this.auth()) return '';
    const { data } = await this.auth().auth.getSession();
    const email = (data && data.session && data.session.user && data.session.user.email || '').toLowerCase();
    return /@(gmail|googlemail)\.com$/.test(email) ? email : '';
  };
  P.googleName = async function () {
    if (!this.auth()) return '';
    const { data } = await this.auth().auth.getSession();
    const meta = data && data.session && data.session.user && data.session.user.user_metadata || {};
    return String(meta.full_name || meta.name || '').trim();
  };
  P.authSignOut = async function () {
    if (this.auth()) { try { await this.auth().auth.signOut({ scope: 'local' }); } catch (_) {} }
  };
  // true / false, or null when we cannot tell (offline, signed out)
  P.cardLinked = async function () {
    if (!getTok()) return null;
    const { data, error } = await this._rpc('cust_get', { p_token: getTok() });
    return error || !data ? null : data.linked === true;
  };
  P.needsPassword = async function (phone) {
    const { data, error } = await this._rpc('cust_needs_password', { p_phone: String(phone) });
    return error ? null : data === true;
  };
  P.mySetupCode = async function () {
    if (!getTok()) return '';
    const { data, error } = await this._rpc('cust_my_setup_code', { p_token: getTok() });
    return error || !data ? '' : data;
  };
  P.linkAuth = async function () {
    if (!getTok()) return { ok: false, error: 'signin' };
    const { data, error } = await this.auth().rpc('cust_link_auth', { p_token: getTok() });
    return error ? { ok: false, error: error.message } : data;
  };
  P.authLogin = async function () {
    const { data, error } = await this.auth().rpc('cust_auth_login');
    if (error || !data) return null;
    setTok(data.token);
    return this.toLocalCustomer(data.row);
  };

  // --- Store owner (Supabase Auth) ---
  P.ownerSignIn = async function (email, password) {
    if (!this.isReady) return { ok: false, error: 'No connection to the server.' };
    const { error } = await this.client.auth.signInWithPassword({ email: String(email).trim(), password: String(password) });
    if (error) return { ok: false, error: 'Wrong email or password.' };
    return this.ownerCheckSession();
  };
  P.ownerCheckSession = async function () {
    if (!this.isReady) return { ok: false };
    const { data } = await this.client.auth.getSession();
    if (!data || !data.session) { this.ownerMode = false; return { ok: false }; }
    const r = await this.client.rpc('is_owner');
    this.ownerMode = r.data === true;
    if (!this.ownerMode) return { ok: false, error: 'This account is not set up as the store owner yet.' };
    return { ok: true, email: data.session.user && data.session.user.email };
  };
  // New-order notifications: the owner app hands its phone's address to the server.
  P.ownerRegisterPush = async function () {
    const bridge = window.AndroidBridge;
    const token = bridge && bridge.getPushToken ? bridge.getPushToken() : '';
    if (!token || !this.isReady || !this.ownerMode || this.pushToken === token) return;
    this.pushToken = token;
    const { error } = await this.client.rpc('owner_register_push', { p_token: token });
    if (error) this.pushToken = null;
  };
  P.ownerSignOut = async function () {
    // while still signed in, stop this phone getting order notifications
    if (this.pushToken && this.isReady) { try { await this.client.rpc('owner_unregister_push', { p_token: this.pushToken }); } catch (_) {} }
    this.pushToken = null;
    this.ownerMode = false;
    if (this.isReady) { try { await this.client.auth.signOut(); } catch (_) {} }
  };
  // --- Approvals dashboard and shop location ---
  P.ownerStampLog = async function () {
    const { data, error } = await ownerCall(this, 'owner_stamp_log');
    return (error || !Array.isArray(data)) ? null : data;
  };
  P.ownerShopLocation = async function () {
    const { data, error } = await ownerCall(this, 'owner_shop_location');
    return error ? { ok: false, error: error.message } : { ok: true, location: data };
  };
  P.ownerSetShopLocation = async function (lat, lng, radius) {
    const { error } = await ownerCall(this, 'owner_set_shop_location', { p_lat: lat, p_lng: lng, p_radius: radius });
    return error ? { ok: false, error: error.message } : { ok: true };
  };
})(LoyaltySupabaseRepository.prototype);


// Global Singleton Instance
if (typeof window !== 'undefined' && !window.loyaltyDb) {
  window.loyaltyDb = new LoyaltySupabaseRepository();
}

// --- Send the current login with calls to this site's own /api/ (never to other hosts) ---
if (typeof window !== 'undefined' && window.fetch && !window.__loyaltyApiAuth) {
  window.__loyaltyApiAuth = true;
  const plainFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    try {
      const url = new URL(typeof input === 'string' ? input : input.url, window.location.href);
      if (url.origin === window.location.origin && url.pathname.startsWith('/api/') &&
          !/(github\.io|androidplatform\.net)$/.test(url.hostname)) {
        const headers = new Headers((init && init.headers) || (typeof input === 'string' ? undefined : input.headers));
        const customer = localStorage.getItem('loyalty_cust_token_v1');
        if (customer) headers.set('X-Customer-Token', customer);
        const db = window.loyaltyDb;
        if (db && db.client) {
          const { data } = await db.client.auth.getSession();
          if (data && data.session) headers.set('Authorization', 'Bearer ' + data.session.access_token);
        }
        init = Object.assign({}, init, { headers });
      }
    } catch (_) {}
    return plainFetch(input, init);
  };
}

// --- Universal Device Info & Unique Hardware ID Detector ---
window.detectDeviceInfo = async function() {
  let userDeviceName = '';
  let deviceId = '';
  let modelFallback = '';

  // 1. Android & iOS Native App Bridge
  try {
    const bridge = window.IosBridge || window.AndroidBridge;
    if (bridge) {
      if (typeof bridge.getUserDeviceName === 'function') {
        userDeviceName = bridge.getUserDeviceName();
      }
      if (typeof bridge.getDeviceId === 'function') {
        deviceId = bridge.getDeviceId();
      }
      if (typeof bridge.getDeviceName === 'function') {
        modelFallback = bridge.getDeviceName();
      }
    }
  } catch (e) {}

  // 2. Generate or retrieve persistent unique Device ID if not available from Android
  if (!deviceId) {
    try {
      deviceId = localStorage.getItem('golden_device_uuid');
      if (!deviceId) {
        deviceId = 'DEV_' + Math.random().toString(36).substring(2, 10).toUpperCase() + '_' + Date.now().toString(36).toUpperCase();
        localStorage.setItem('golden_device_uuid', deviceId);
      }
    } catch (e) {
      deviceId = 'DEV_' + Date.now();
    }
  }

  // 3. User device name resolution (priority to user custom name over brand)
  let finalDeviceName = userDeviceName && userDeviceName.trim().length > 0 ? userDeviceName.trim() : '';

  if (!finalDeviceName) {
    const ua = navigator.userAgent || '';
    if (/iPhone/i.test(ua)) {
      const match = ua.match(/OS (\d+[_\.]\d+)/);
      finalDeviceName = match ? `Apple iPhone (iOS ${match[1].replace('_', '.')})` : "Apple iPhone";
    } else if (/iPad/i.test(ua)) {
      finalDeviceName = "Apple iPad";
    } else if (modelFallback) {
      finalDeviceName = modelFallback;
    } else {
      finalDeviceName = "Mobile Device";
    }
  }

  return {
    deviceName: finalDeviceName,
    deviceId: deviceId
  };
};

window.detectDeviceName = async function() {
  const info = await window.detectDeviceInfo();
  return info.deviceName;
};

// --- Universal Password & PIN Hashing Utility (Web Crypto SHA-256 + Pure-JS Fallback) ---
window.LoyaltyCrypto = (function() {
  function sha256Fallback(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    var mathPow = Math.pow;
    var maxWord = mathPow(2, 32);
    var lengthProperty = 'length';
    var i, j;
    var result = '';
    var words = [];
    var asciiBitLength = ascii[lengthProperty] * 8;
    var hash = [];
    var k = [];
    var primeCounter = 0;
    var isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while ((ascii[lengthProperty] % 64) - 56) ascii += '\x00';
    for (i = 0; i < ascii[lengthProperty]; i++) {
      j = ascii.charCodeAt(i);
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words[lengthProperty]] = (asciiBitLength / maxWord) | 0;
    words[words[lengthProperty]] = asciiBitLength;
    for (j = 0; j < words[lengthProperty];) {
      var w = words.slice(j, (j += 16));
      var oldHash = hash;
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2];
        var a = hash[0], e = hash[4];
        var temp1 = hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) | 0);
        var temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (i = 0; i < 8; i++) {
      for (j = 3; j + 1; j--) {
        var b = (hash[i] >> (j * 8)) & 255;
        result += (b < 16 ? 0 : '') + b.toString(16);
      }
    }
    return result;
  }

  async function sha256Hex(plain) {
    const str = String(plain || '');
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      try {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      } catch (_) {}
    }
    const utf8 = unescape(encodeURIComponent(str));
    return sha256Fallback(utf8);
  }

  async function hashPassword(plain) {
    const s = String(plain || '');
    if (!s) return '';
    if (s.startsWith('sha256:')) return s;
    const hex = await sha256Hex(s);
    return 'sha256:' + hex;
  }

  async function verifyPassword(input, stored) {
    const plain = String(input || '');
    const target = String(stored || '');
    if (!plain || !target) return { ok: false, needsRehash: false };
    if (target.startsWith('sha256:')) {
      const hashed = await hashPassword(plain);
      return { ok: hashed === target, needsRehash: false };
    }
    // Backward compatibility for legacy unhashed records
    return { ok: plain === target, needsRehash: plain === target };
  }

  return { sha256Hex, hashPassword, verifyPassword };
})();

} // End of __LOYALTY_SUPABASE_CLIENT_LOADED__ guard
